"""
Rewriting a page around the person reading it.

WHAT THIS IS FOR. The app adapts its OWN interface to the profile — bigger text,
bigger targets, more contrast, less motion. Every other page the user opens is
still built for somebody else. This produces the CSS that closes that gap, from
the same profile, so a site and the app around it feel like one thing.

THE MAP, NOT THE SUMMARY. Sending `parse_html`'s title + 1500 chars of text left
the model inventing generic selectors (`nav`, `aside`) and missing Didomi /
Tarteaucitron / sticky walls. The client now sends a ranked clutter map
(selector + areaPct + position + textSample). The model may ONLY choose among
those selectors — `sanitize_adaptation(..., offered=…)` refuses the rest.
"""

from __future__ import annotations

import re
from typing import Any, Optional

import config
import llm_chain

# Never hidden, whatever is asked. Hiding any of these empties the page or
# removes the content the user came for.
FORBIDDEN_HIDE = {
    "html", "body", "main", "article", "section", "div", "span",
    "h1", "h2", "h3", "h4", "h5", "h6", "p", "a", "img",
    "ul", "ol", "li", "table", "thead", "tbody", "tr", "td", "th",
    "form", "input", "textarea", "select", "button", "label",
    "video", "audio", "canvas", "*", ":root",
}

# Layout shells that ARE the page on Drupal / DSFR (BOFiP, etc.). The clutter
# map ranks them by area; the model then "hides clutter" and the screen goes
# beige. Refused even when present on the map.
STRUCTURAL_SHELL_RE = re.compile(
    r"(?:"
    r"dialog-off-canvas-main-canvas"
    r"|off-canvas-main"
    r"|layout-container"
    # Drupal BOFiP: the article column. Hiding it leaves header+search on cream.
    r"|main-container"
    r"|js-quickedit-main-content"
    r"|block-system-main"
    r"|region-content"
    r"|\.fr-container\b"
    r"|fr-grid-row"
    r"|#main-content\b"
    r"|#main\b"
    r"|\[role\s*=\s*[\"']?main[\"']?\]"
    r"|#page-wrapper\b"
    r"|#wrapper\b"
    r"|site-wrapper"
    r"|page-wrapper"
    r")",
    re.IGNORECASE,
)

# Static blocks covering this much of the viewport are the page, not furniture.
# Fixed/sticky overlays may still be offered (consent walls, promos).
LARGE_CONTENT_AREA_PCT = 28.0

MAX_SELECTOR_CHARS = 120
MAX_HIDE_SELECTORS = 40
MAX_CSS_CHARS = 8000

VALID_READING_LEVELS = {"simple", "intermediaire", "standard"}


def is_structural_shell_selector(selector: Any) -> bool:
    """True when hiding this would remove the page shell, not furniture."""
    if not isinstance(selector, str):
        return False
    return bool(STRUCTURAL_SHELL_RE.search(selector.strip()))


def is_large_static_content_block(block: Any) -> bool:
    """
    True for big, in-flow blocks — almost always the article column.

    On BOFiP the clutter map ranks `.main-container` near the top by area; the
    model then "hides non-essential chrome" and the user is left with header +
    search on a cream void. Overlays (fixed/sticky) are exempt: those are the
    banners this map exists to remove.
    """
    if not isinstance(block, dict):
        return False
    pos = str(block.get("position") or "static").strip().lower()
    if pos in ("fixed", "sticky"):
        return False
    try:
        area = float(block.get("areaPct"))
    except (TypeError, ValueError):
        return False
    return area >= LARGE_CONTENT_AREA_PCT


def is_safe_hide_selector(selector: Any) -> bool:
    """
    May this selector be hidden?

    Mirrors the extension's own check and exists a second time on purpose: the
    device must be able to refuse without asking, and the server must refuse
    without trusting.
    """
    if not isinstance(selector, str):
        return False
    text = selector.strip()
    if not text or len(text) > MAX_SELECTOR_CHARS:
        return False

    if re.search(r"[{}<>;]", text):
        return False
    if "@" in text:
        return False

    if text.lower() in FORBIDDEN_HIDE:
        return False

    if is_structural_shell_selector(text):
        return False

    return True


def _norm_attr_quotes(sel: str) -> str:
    """Normalize [attr='x'] → [attr="x"] so model/device stamps match."""
    return re.sub(
        r"\[([^=\]]+)='([^']*)'\]",
        r'[\1="\2"]',
        sel,
    )


def _selector_on_map(candidate: str, offered: set[str]) -> Optional[str]:
    """
    Map the model's pick onto an offered selector, or None if it is invented.

    Exact match first (after quote normalize — models often emit
    [data-navi-block='b1'] while the device stamps double quotes). Then: the
    model named a #id / .class that appears inside a longer offered selector
    (or the reverse). Bare tags like `nav` only pass when they themselves are
    on the map.

    Quote normalize is for matching only; when the candidate is a narrowed
    form of an offered base, return the model's original text.
    """
    raw = candidate.strip()
    text = _norm_attr_quotes(raw)
    if not text or not offered:
        return None

    offered_by_norm = {_norm_attr_quotes(s): s for s in offered}
    if text in offered_by_norm:
        return offered_by_norm[text]
    if text in offered:
        return text
    if raw in offered:
        return raw

    # NARROWED, NOT INVENTED — the case the logs were full of.
    if "[" in text and not re.search(r"[\s>+~,]", text):
        base = text.split("[", 1)[0].strip()
        if base and (base in offered or base in offered_by_norm):
            return raw

    # Prefer the offered selector (it is what the page actually exposed).
    for offered_sel in offered:
        offered_n = _norm_attr_quotes(offered_sel)
        if text == offered_n or text == offered_sel or raw == offered_sel:
            return offered_sel
        if text.startswith("#") and not re.search(r"[\[:]", text):
            if text in offered_sel or offered_sel == text:
                return offered_sel
        if text.startswith(".") and not re.search(r"[\[:]", text):
            if text in offered_sel or offered_sel.endswith(text) or offered_sel == text:
                return offered_sel
        if offered_sel.startswith("#") and not re.search(r"[\[:]", offered_sel):
            if offered_sel in text:
                return offered_sel
        if offered_sel.startswith(".") and not re.search(r"[\[:]", offered_sel):
            if offered_sel in text:
                return offered_sel

    return None


def _safe_hide_selectors(
    raw: Any,
    offered: Optional[set[str]] = None,
    protected: Optional[set[str]] = None,
) -> list[str]:
    """
    `is_safe_hide_selector` answers "would this be harmful".
    `offered` answers "does this correspond to anything on the page".
    `protected` answers "is this a reading root we must keep".
    """
    if not isinstance(raw, list):
        return []
    protected_norm = {
        _norm_attr_quotes(str(p).strip())
        for p in (protected or set())
        if str(p or "").strip()
    }
    seen: set[str] = set()
    out: list[str] = []
    for item in raw:
        if not is_safe_hide_selector(item):
            continue
        text = item.strip()
        if offered is not None:
            mapped = _selector_on_map(text, offered)
            if mapped is None:
                print(f"[page_adapter] refused selector not on the page: {text[:60]}")
                continue
            text = mapped
        text_n = _norm_attr_quotes(text)
        if text_n in protected_norm or text in (protected or set()):
            print(f"[page_adapter] refused hide of reading root: {text[:60]}")
            continue
        # Also refuse hides that are an ancestor-looking match of a protected id.
        blocked = False
        for prot in protected_norm:
            if prot and (prot in text_n or text_n in prot):
                # Only when both look like the same node family (#main-content).
                if prot.startswith("#") or text_n.startswith("#"):
                    blocked = True
                    break
        if blocked:
            print(f"[page_adapter] refused hide overlapping reading root: {text[:60]}")
            continue
        if text in seen:
            continue
        seen.add(text)
        out.append(text)
        if len(out) >= MAX_HIDE_SELECTORS:
            break
    return out


def _safe_css(raw: Any) -> str:
    """
    CSS from the model — empty by default; optional whitelist when enabled.

    WHAT WAS WRONG WITH FILTERING IT. Passing through after stripping only
    `@import` / `expression(` / `javascript:` still allowed `* { display: none }`
    and `body { font-size: 4rem }`. Presentation belongs on the device.

    `ADAPT_ALLOW_CSS_WHITELIST=1` re-opens a narrow set of properties for demos
    that need model colour/line-height hints. Default remains "".
    """
    if not _flag_adapt_css_whitelist():
        return ""
    return _whitelist_css(raw)


def _flag_adapt_css_whitelist() -> bool:
    raw = str(getattr(config, "ADAPT_ALLOW_CSS_WHITELIST", "0") or "0").strip().lower()
    return raw in ("1", "true", "yes", "on")


_CSS_PROP_ALLOW = {
    "font-size",
    "line-height",
    "letter-spacing",
    "color",
    "background-color",
    "padding",
    "padding-top",
    "padding-bottom",
    "padding-left",
    "padding-right",
}
_CSS_DECL_RE = re.compile(
    r"([a-zA-Z\-]+)\s*:\s*([^;}{]+)",
)
_FORBIDDEN_CSS_VALUE = re.compile(
    r"(expression\s*\(|javascript:|@import|url\s*\()",
    re.IGNORECASE,
)


def _whitelist_css(raw: Any) -> str:
    """Keep only allowlisted props; drop the rest (incl. display/position)."""
    if not isinstance(raw, str) or not raw.strip():
        return ""
    text = raw.strip()[:MAX_CSS_CHARS]
    # Whole-string reject only for injection vectors — not for disallowed props
    # mixed with safe ones (e.g. "line-height: 1.7; display: none").
    if _FORBIDDEN_CSS_VALUE.search(text):
        print("[page_adapter] cssOverrides rejected (forbidden pattern)")
        return ""
    kept: list[str] = []
    for match in _CSS_DECL_RE.finditer(text):
        prop = match.group(1).strip().lower()
        value = match.group(2).strip()
        if prop not in _CSS_PROP_ALLOW:
            continue
        if not value or len(value) > 80:
            continue
        if any(ch in value for ch in ("{", "}", ";", "<", ">")):
            continue
        if _FORBIDDEN_CSS_VALUE.search(value):
            continue
        kept.append(f"{prop}: {value}")
        if len(kept) >= 12:
            break
    if not kept:
        return ""
    # Scope to reading roots only — never a bare universal rule.
    body = "; ".join(kept)
    return f"main, article, [role='main'] {{ {body} !important; }}"[:MAX_CSS_CHARS]


MAX_SUMMARY_LINES = 7
MAX_OUTLINE_HEADINGS = 7


def _clamp_summary_lines(text: str) -> str:
    """Keep simplifiedSummary within 7 lines for digest display."""
    lines = [line.strip() for line in str(text or "").splitlines() if line.strip()]
    if len(lines) <= MAX_SUMMARY_LINES:
        return "\n".join(lines) if lines else ""
    return "\n".join(lines[:MAX_SUMMARY_LINES])


def build_page_outline(structure: dict[str, Any]) -> list[str]:
    """
    Major headings (h1–h3) for on-demand explain — no LLM, no body text.
    """
    if not isinstance(structure, dict):
        return []
    title = str(structure.get("title") or "").strip().lower()
    raw = structure.get("headings")
    if not isinstance(raw, list):
        return []
    seen: set[str] = set()
    out: list[str] = []
    for item in raw:
        text = str(item or "").strip()
        if len(text) < 3:
            continue
        key = text.lower()
        if key in seen:
            continue
        if title and key == title:
            continue
        seen.add(key)
        out.append(text[:200])
        if len(out) >= MAX_OUTLINE_HEADINGS:
            break
    return out


FOCUS_ROOT_FORBIDDEN = {"html", "body", "*", ":root", "div", "span"}

SITE_RULE_LIST_LIMITS = {
    "carouselTracks": 8,
    "carouselSlides": 8,
    "singleRotators": 5,
    "focusRoots": 4,
    "faintSelectors": 10,
    "readingColumns": 4,
}


def _safe_site_rule_selector(selector: Any, offered: Optional[set[str]] = None) -> Optional[str]:
    """Selector for siteRules — same injection safety as hides, map-constrained."""
    if not is_safe_hide_selector(selector):
        return None
    text = str(selector).strip()
    if offered is not None:
        if text not in offered:
            mapped = _selector_on_map(text, offered)
            if mapped is None:
                print(f"[page_adapter] refused siteRules selector not on the page: {text[:60]}")
                return None
            text = mapped
    return text


def _safe_site_rule_list(
    raw: Any,
    offered: Optional[set[str]],
    max_items: int,
) -> list[str]:
    if not isinstance(raw, list):
        return []
    seen: set[str] = set()
    out: list[str] = []
    for item in raw:
        text = _safe_site_rule_selector(item, offered)
        if not text or text in seen:
            continue
        seen.add(text)
        out.append(text)
        if len(out) >= max_items:
            break
    return out


def _safe_focus_roots(raw: Any, offered: Optional[set[str]]) -> list[str]:
    if not isinstance(raw, list):
        return []
    seen: set[str] = set()
    out: list[str] = []
    for item in raw:
        if not isinstance(item, str):
            continue
        text = item.strip()
        if not text or len(text) > MAX_SELECTOR_CHARS:
            continue
        bare = text.lower().split("[", 1)[0].strip()
        if bare in FOCUS_ROOT_FORBIDDEN:
            continue
        if re.search(r"[{}<>;]", text) or "@" in text:
            continue
        if offered is not None:
            if text not in offered:
                mapped = _selector_on_map(text, offered)
                if mapped is None:
                    continue
                text = mapped
        if text in seen:
            continue
        seen.add(text)
        out.append(text)
        if len(out) >= SITE_RULE_LIST_LIMITS["focusRoots"]:
            break
    return out


def _safe_reading_columns(raw: Any, offered: Optional[set[str]]) -> list[str]:
    return _safe_focus_roots(raw, offered)


def sanitize_site_rules(
    raw: Any,
    offered: Optional[set[str]] = None,
) -> dict[str, Any]:
    """Model siteRules reduced to selectors present on the feature map."""
    data = raw if isinstance(raw, dict) else {}
    if offered is not None and not offered:
        return {}

    rules: dict[str, Any] = {}
    for key in ("carouselTracks", "carouselSlides", "singleRotators", "faintSelectors"):
        picked = _safe_site_rule_list(
            data.get(key),
            offered,
            SITE_RULE_LIST_LIMITS[key],
        )
        if picked:
            rules[key] = picked

    focus = _safe_focus_roots(data.get("focusRoots"), offered)
    if focus:
        rules["focusRoots"] = focus

    reading_cols = _safe_reading_columns(data.get("readingColumns"), offered)
    if reading_cols:
        rules["readingColumns"] = reading_cols

    footer_raw = data.get("footerDark")
    if isinstance(footer_raw, str) and footer_raw.strip():
        footer = _safe_site_rule_selector(footer_raw.strip(), offered)
        if footer:
            rules["footerDark"] = footer

    return rules


def sanitize_adaptation(
    parsed: Any,
    offered: Optional[set[str]] = None,
    *,
    page_outline: Optional[list[str]] = None,
    offered_features: Optional[set[str]] = None,
    protected_roots: Optional[set[str]] = None,
) -> dict:
    """A model's proposal, reduced to what may safely be injected."""
    data = parsed if isinstance(parsed, dict) else {}

    level = str(data.get("readingLevel") or "standard").strip().lower()
    if level not in VALID_READING_LEVELS:
        level = "standard"

    layout_in = data.get("layout") if isinstance(data.get("layout"), dict) else {}
    try:
        columns = int(layout_in.get("columns", 1))
    except (TypeError, ValueError):
        columns = 1
    columns = 1 if columns not in (1, 2) else columns

    return {
        # ~7 spoken lines ≈ 900–1400 chars; keep headroom without essays.
        "simplifiedSummary": _clamp_summary_lines(
            str(data.get("simplifiedSummary") or "").strip()
        )[:1600],
        "readingLevel": level,
        "layout": {
            "columns": columns,
            "hideNonEssential": bool(layout_in.get("hideNonEssential")),
            "largeButtons": bool(layout_in.get("largeButtons")),
            "increasedSpacing": bool(layout_in.get("increasedSpacing")),
        },
        "cssOverrides": _safe_css(data.get("cssOverrides")),
        "elementsToHideSelectors": _safe_hide_selectors(
            data.get("elementsToHideSelectors"),
            offered,
            protected=protected_roots,
        ),
        "pageOutline": list(page_outline or []),
        "siteRules": sanitize_site_rules(
            data.get("siteRules"),
            offered_features,
        ),
    }


SYSTEM_PROMPT = """Tu adaptes une page web pour une personne dont on connaît les
difficultés mesurées. Tu réponds UNIQUEMENT avec un objet JSON valide.

Tu reçois : une CARTE DE BLOCS de la page (sélecteurs stables + taille +
position + extrait), un résumé texte, et le PROFIL D'ACCESSIBILITÉ.

Ton travail :
1. simplifiedSummary — résumé du contenu principal, langue adaptée au profil.
   LONGEUR : environ 7 lignes (5 à 8 phrases courtes). Ni un titre d'une ligne,
   ni un long paragraphe. Une idée par phrase ; sauts de ligne entre les phrases
   si possible (\\n). reading_comfort bas => encore plus court et simple.
   FIDÉLITÉ : reformule sans inventer de règle, de chiffre, ni d'obligation
   légale ou fiscale absente du texte. En cas de doute, reste plus proche du
   document. Sur un texte juridique / fiscal (ex. BOFiP), dis clairement que
   c'est une reformulation d'aide à la lecture, pas un conseil.
2. readingLevel — "simple", "intermediaire" ou "standard".
3. layout — INDICES seulement (colonnes, masquage, gros boutons, espacement).
   La présentation réelle (taille, police, contraste, linearisation) est décidée
   sur l'appareil à partir des capacités mesurées — ne compte pas sur layout
   pour imposer le rendu.
4. elementsToHideSelectors — UNIQUEMENT des sélecteurs présents dans la CARTE
   fournie. N'invente aucun sélecteur. Les bandeaux de consentement déjà traités
   côté client (Didomi, etc.) n'ont pas besoin d'être re-proposés.
5. siteRules — règles de page structurées, UNIQUEMENT à partir de la CARTE DES
   FONCTIONNALITÉS (feature_map) :
   - carouselTracks / carouselSlides : carrousels animés (role carousel)
   - singleRotators : bannière hero à une seule image qui change
   - footerDark : pied de page sombre (role footer)
   - faintSelectors : adresses ou texte gris (role address)
   - focusRoots / readingColumns : colonnes de lecture (role readingRoot)
   Ne propose siteRules que si le profil indique reduceMotion, hesitation_rate
   élevé, ou reading_comfort bas. Sinon renvoie siteRules: {}.

RÈGLES ABSOLUES :
- Ne masque JAMAIS body, main, h1, ni le contenu principal (isLandmark / main).
- Ne masque JAMAIS les coques de page : .layout-container,
  .dialog-off-canvas-main-canvas, .fr-container, .fr-grid-row, #main-content.
  Ce sont des structures Drupal/DSFR — les masquer vide l'écran.
- Préfère masquer les blocs fixed/sticky à fort areaPct et les modales.
- Un gros areaPct sur un bloc static n'est PAS une raison de le masquer : c'est
  souvent le contenu lui-même.
- Dans le doute, propose MOINS. Une page un peu chargée reste utilisable ;
  une page vide ne l'est pas."""


def _render_profile(profile: dict[str, Any]) -> str:
    labels = {
        "reading_comfort": "confort de lecture",
        "visual_zoom_reliance": "recours au zoom",
        "motor_precision": "précision motrice",
        "tremor_index": "tremblement",
        "touch_accuracy": "précision tactile",
        "mistap_rate": "taux de clics manqués",
        "zoom_rate": "fréquence de zoom",
        "hesitation_rate": "hésitation au défilement",
        "reaction_time_ms": "temps de réaction (ms)",
    }

    caps = profile.get("capabilities") or []
    lines: list[str] = []
    for row in caps if isinstance(caps, list) else []:
        if not isinstance(row, dict):
            continue
        name = row.get("name")
        value = row.get("value")
        if name not in labels or not isinstance(value, (int, float)):
            continue
        lines.append(f"  {labels[name]} : {float(value):.2f}")

    adaptation = profile.get("adaptation") or {}
    if isinstance(adaptation, dict) and adaptation:
        applied = []
        if adaptation.get("fontScale"):
            applied.append(f"texte ×{adaptation['fontScale']}")
        if adaptation.get("minTouchTarget"):
            applied.append(f"cibles {adaptation['minTouchTarget']}px")
        if adaptation.get("contrast") == "high":
            applied.append("contraste élevé")
        if adaptation.get("reduceMotion"):
            applied.append("animations réduites")
        if applied:
            lines.append("  déjà appliqué dans l'app : " + ", ".join(applied))

    return "\n".join(lines) or "  (aucune mesure — adapte prudemment)"


def _render_clutter_map(blocks: list[dict[str, Any]]) -> str:
    lines: list[str] = []
    for block in blocks[:40]:
        if not isinstance(block, dict):
            continue
        sel = str(block.get("selector") or "").strip()
        if not sel:
            continue
        # Structural shells stay off the hide menu; listing them invited BOFiP
        # blanking when areaPct was huge. Same for large in-flow content blocks.
        if is_structural_shell_selector(sel) or not is_safe_hide_selector(sel):
            continue
        if is_large_static_content_block(block):
            continue
        area = block.get("areaPct")
        pos = block.get("position") or "static"
        role = block.get("role") or block.get("tag") or "?"
        sample = str(block.get("textSample") or "")[:100].replace("\n", " ")
        landmark = " landmark" if block.get("isLandmark") else ""
        lines.append(
            f"  - {sel} | {pos} | {area}% | {role}{landmark} | « {sample} »"
        )
    return "\n".join(lines) or "  (carte vide — masque peu ou rien)"


def _render_feature_map(blocks: list[dict[str, Any]]) -> str:
    lines: list[str] = []
    for block in blocks[:40]:
        if not isinstance(block, dict):
            continue
        sel = str(block.get("selector") or "").strip()
        if not sel:
            continue
        role = str(block.get("role") or "?")
        area = block.get("areaPct")
        sample = str(block.get("textSample") or "")[:100].replace("\n", " ")
        lines.append(f"  - {sel} | {role} | {area}% | « {sample} »")
    return "\n".join(lines) or "  (carte vide — pas de siteRules)"


def build_prompt(
    url: str,
    structure: dict[str, Any],
    profile: dict[str, Any],
    clutter_map: Optional[list[dict[str, Any]]] = None,
    feature_map: Optional[list[dict[str, Any]]] = None,
) -> str:
    headings = (structure.get("headings") or [])[:10]
    text = str(structure.get("main_content_text") or "")[:1500]
    blocks = clutter_map if isinstance(clutter_map, list) else []
    features = feature_map if isinstance(feature_map, list) else []

    return f"""PAGE : {url}

PROFIL D'ACCESSIBILITÉ (mesures réelles) :
{_render_profile(profile)}

CARTE DES BLOCS (choisis UNIQUEMENT parmi ces sélecteurs pour masquer) :
{_render_clutter_map(blocks)}

CARTE DES FONCTIONNALITÉS (choisis UNIQUEMENT parmi ces sélecteurs pour siteRules) :
{_render_feature_map(features)}

STRUCTURE (résumé) :
  titres : {headings}
  formulaires : {len(structure.get('forms') or [])}
  éléments interactifs : {len(structure.get('interactive_elements') or [])}

TEXTE PRINCIPAL (tronqué) :
\"\"\"
{text}
\"\"\"

Réponds avec l'objet JSON décrit."""


def adapt_page(
    url: str,
    structure: dict[str, Any],
    profile: dict[str, Any],
    clutter_map: Optional[list[dict[str, Any]]] = None,
    feature_map: Optional[list[dict[str, Any]]] = None,
) -> dict:
    """
    Structure + optional clutter map + profile -> a safe adaptation.
    """
    # When the client sent a clutter_map (even empty), constrain hides to that
    # set. An empty list must NOT become offered=None — that reopened invented
    # bare tags (nav/aside) after a map timeout, the failure the map exists to stop.
    # Only omit the map (None) for legacy callers → harmfulness check alone.
    if isinstance(clutter_map, list):
        blocks = clutter_map
        # Do not offer structural shells to the model — largest-area ranking
        # otherwise invites blanking Drupal/DSFR pages (BOFiP beige screen).
        offered = {
            str(b.get("selector") or "").strip()
            for b in blocks
            if isinstance(b, dict)
            and str(b.get("selector") or "").strip()
            and is_safe_hide_selector(str(b.get("selector") or "").strip())
            and not is_large_static_content_block(b)
        }
    else:
        blocks = []
        offered = None

    if isinstance(feature_map, list):
        feature_blocks = feature_map
        offered_features = {
            str(b.get("selector") or "").strip()
            for b in feature_blocks
            if isinstance(b, dict) and str(b.get("selector") or "").strip()
        }
        protected_roots = {
            str(b.get("selector") or "").strip()
            for b in feature_blocks
            if isinstance(b, dict)
            and str(b.get("role") or "").lower() in ("readingroot", "main", "article")
            and str(b.get("selector") or "").strip()
        }
    else:
        offered_features = None
        protected_roots = set()
        feature_blocks = []

    system = SYSTEM_PROMPT
    user = build_prompt(
        url, structure, profile, clutter_map=blocks, feature_map=feature_blocks
    )

    # The cascade lives in `llm_chain` — see its docstring for why three copies
    # of it was a bug and not just duplication.
    parsed, _provider = llm_chain.complete_json(
        system,
        user,
        agent="agent6",
        tag="[page_adapter]",
        max_tokens=2000,
        # NOT the planner's order. Adapting happens once per press, not once per
        # step, so a slower tier that reads the clutter map properly beats a fast
        # one that picks the wrong blocks — a bad choice here hides content.
        order=llm_chain.ADAPTATION_ORDER,
    )

    # `parsed is None` — every provider down — is a page left alone, not an
    # error. `sanitize_adaptation` turns it into an empty-but-valid adaptation,
    # and the device still applies its deterministic clutter pass on top.
    outline = build_page_outline(structure)
    result = sanitize_adaptation(
        parsed,
        offered=offered,
        page_outline=outline,
        offered_features=offered_features,
        protected_roots=protected_roots,
    )
    return result
