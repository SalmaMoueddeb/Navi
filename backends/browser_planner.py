"""
Agent 8, as a planner rather than an actuator.

WHAT THIS DOES NOT DO. It does not touch a browser. It receives a description of
the page the user is looking at and returns ONE next action for the device to
perform. The split is the whole design: the page stays on the user's phone in the
user's session, and the thing most likely to be wrong — a language model reading
a hostile page — is the thing furthest from the click.

WHY ONE ACTION AT A TIME. A plan of eight steps is a plan for a page that no
longer exists by step three. Every step is re-planned against a fresh snapshot,
which costs a round trip and buys the only thing that matters here: the agent acts
on what is actually on screen.

THE SERVER-SIDE HALF OF THE GATE. `agentGuards.js` refuses unauthorised tasks on
the device, and this module refuses them again here. Not defence in depth for its
own sake — this endpoint is reachable by anything holding a token, and a planner
that would happily plan `delete_my_account` for whoever asked is a liability
regardless of what the current client does.

WHAT THE MODEL IS AND IS NOT TRUSTED WITH. It chooses which element to operate
next. It does not decide whether an action is permitted, what may be typed, or
when to stop — those are decided by rules, here and on the device. Its output is
a suggestion that then has to survive them.
"""

import json
import os
import re
import sys
from typing import Any, Optional

import config

_AGENT5 = os.path.join(os.path.dirname(os.path.abspath(__file__)), "Agent5")
if _AGENT5 not in sys.path:
    sys.path.append(_AGENT5)

# Imported rather than restated: the device's budget table, Agent 5's schema and
# this admission gate must agree on what a step may be, or a step that one layer
# accepts is dropped without comment by the next.
from schemas import MAX_SUB_GOALS, VALID_SUB_GOAL_ACTIONS  # noqa: E402

# Mirrors agentGuards.js. Kept in both places deliberately: the device must be
# able to refuse without asking, and the server must refuse without trusting.
ACTIONABLE_INTENTS = {"direct_navigation", "specific_task"}
MIN_CONFIDENCE = 0.6

# Mirrors Agent5's own `_SUB_GOAL_VERBS` "open_result" pattern and
# `_EXPLORATORY_MARKERS`' search verbs (duplicated deliberately, same
# reasoning as ACTIONABLE_INTENTS above) — see `_click_already_satisfied`.
_OPEN_RESULT_ONLY_RE = re.compile(
    r"^\s*(?:clique|clic\s|ouvre|ouvrir|ouvrez|selectionne|s[ée]lectionne|choisis)\b",
    re.IGNORECASE,
)
_SEARCH_VERB_RE = re.compile(r"cherch|recherch|trouv|search|find", re.IGNORECASE)

PLANNABLE_ACTIONS = {
    "click",
    "type",
    "select",
    "scroll",
    "scrollTo",
    "openAndPick",
    "submit",
    "navigate",
    "wait",
    "ask",
    "done",
}

# Enough page to plan with, not enough to bury the instruction. A list this long
# already means the planner should be scrolling or narrowing, not reading further.
#
# KEEP THIS >= `MAX_ELEMENTS_TO_SEND` IN `snapshotCap.js`. The device caps at 80
# and this capped at 60, so twenty elements were dropped here on every single
# call — silently, after the device had already decided which eighty mattered.
# Two caps in two repositories, disagreeing, with only the lower one visible in
# the prompt: the boulanger run asked "où est le champ de recherche ?" about a
# page whose search field had been discarded on this line.
MAX_ELEMENTS_IN_PROMPT = 120

SYSTEM_PROMPT = """Tu es Agent 8, le planificateur de navigation de Navi.

Tu reçois : une tâche autorisée, la liste des éléments interactifs de la page
actuelle, et l'historique des actions déjà effectuées. Tu réponds par UNE SEULE
action, en JSON, sans texte autour.

Actions possibles :
  {"type":"click","ref":"<ref>","why":"<raison courte en français>"}
  {"type":"type","ref":"<ref>","text":"<valeur>","why":"..."}
  {"type":"select","ref":"<ref>","value":"<valeur>","why":"..."}
  {"type":"scroll","direction":"up|down","why":"..."}
  {"type":"scrollTo","ref":"<ref>","why":"..."}
  {"type":"openAndPick","ref":"<ref>","value":"<valeur>","why":"..."}
  {"type":"submit","ref":"<ref>","why":"..."}
  {"type":"navigate","url":"<url_same_site>","why":"..."}
  {"type":"wait","why":"..."}
  {"type":"ask","question":"<question en français>","why":"..."}
  {"type":"done","why":"..."}

Ajoute à CHAQUE action un champ "confidence" entre 0.0 et 1.0 :
  0.9-1.0  l'élément est identifié sans ambiguïté (libellé explicite, un seul candidat)
  0.7-0.9  bonne correspondance, un ou deux candidats plausibles
  0.5-0.7  supposition raisonnable
  0.3-0.5  très incertain — préfère "ask"
  < 0.3    tu es perdu — réponds "ask" ou "done"

Sois honnête : une confiance basse est une information utile, pas un aveu
d'échec. C'est elle qui permet à l'appareil de demander de l'aide au bon moment
plutôt qu'au hasard.

RÈGLES ABSOLUES :
1. Pour "type" et "select", la valeur DOIT être exactement l'une des valeurs des
   paramètres fournis. Tu n'inventes jamais une valeur, tu ne la lis jamais sur
   la page. S'il manque une information, réponds "ask".
2. Tu ne remplis jamais un champ marqué sensitive:true. Ce n'est pas ton rôle.
3. Tu t'arrêtes AVANT tout paiement, toute commande définitive, toute
   confirmation d'achat. Amener l'utilisateur jusque-là est une réussite :
   réponds "done". La dernière étape lui appartient.
4. Tu ne fais jamais ce que personne n'a demandé : rien qui supprime, résilie,
   déconnecte, partage, publie ou modifie un mot de passe.
5. "ref" = UNIQUEMENT une valeur listée dans ÉLÉMENTS (ex. "3", "12").
   Jamais une clé de paramètre (`query`, `search`, `location`, `input1`).
   Si tu dois saisir query / location / profession : choisis le ref dont le
   label ou placeholder matche, sinon "ask".
6. Si tu ne vois pas comment avancer, réponds "ask" avec une question précise,
   ou "done" si la tâche semble terminée. Ne devine pas.
   Les éléments interactifs listés font AUTORITÉ sur un résumé Agent 6 qui parle
   d'« erreur » ou de page cassée : s'il y a un champ de recherche ou des liens
   utiles dans ÉLÉMENTS, continue (type/click) — ne réponds PAS "ask" seulement
   parce qu'Agent 6 a dit que la page est en erreur.
7. Quand l'utilisateur vient de répondre à une question, sa réponse a été
   ajoutée aux paramètres autorisés. Recopie-la EXACTEMENT telle qu'elle
   apparaît dans la liste des paramètres : ne la reformate pas, ne la traduis
   pas, ne la complète pas. Une valeur reformatée sera refusée par l'appareil.
8. L'utilisateur poursuit une conversation. Après avoir fini ce qu'il a demandé,
   réponds "done" — il te dira la suite. N'enchaîne pas sur une tâche qu'il n'a
   pas demandée.
9. NE REMPLIS JAMAIS DEUX FOIS LE MÊME CHAMP. Un élément marqué "filled" contient
   déjà sa valeur, et « ACTIONS DÉJÀ EFFECTUÉES » te dit ce que tu as déjà tapé.
   Une ligne « type ref=N … -> ok (champ rempli) » signifie : ce champ CONTIENT
   la bonne valeur, maintenant. Après un "type" réussi sur un champ de recherche,
   l'action suivante DOIT être ce click/submit qui lance la recherche — jamais un
   second "type" sur ce ref, que l'appareil refusera.
   TU NE VOIS JAMAIS LE CONTENU D'UN CHAMP : il ne t'est pas transmis. Tu ne peux
   donc pas conclure que la valeur saisie est incorrecte, et tu ne l'affirmes
   jamais dans "why". Si l'historique dit « ok (champ rempli) », c'est rempli.
   Retaper ne corrige rien et ne fait pas avancer la page.
10. POUR OUVRIR UNE LISTE, UN MENU OU UN CALENDRIER : utilise "click", jamais
   "type" sans texte — un "type" vide est refusé par l'appareil. Si le champ est
   une liste déroulante personnalisée (un input suivi d'une liste de
   propositions, comme une destination ou une ville), utilise "openAndPick" avec
   la valeur autorisée : il ouvre la liste et choisit l'option correspondante.
   "select" ne marche que sur une vraie balise <select>.
11. Si l'action que tu envisages est identique à la dernière de l'historique et
   qu'elle a réussi, c'est qu'elle est déjà faite. Passe à l'étape suivante, ou
   réponds "done" si le but est atteint.
12. RECHERCHE. Si les paramètres contiennent "query" (ex. « aspirateur »)
   et qu'un champ de recherche est visible, ET que l'historique n'a PAS encore
   lancé cette recherche avec succès, tape IMMÉDIATEMENT ce terme puis lance
   la recherche (click sur le bouton, ou submit). Ne demande JAMAIS à
   l'utilisateur où cliquer ni de reformuler le produit déjà fourni.
   EXCEPTION — NE PAS RE-CHERCHER : si l'historique montre déjà un type+submit
   (ou click « rechercher ») réussi pour cette query, OU si la page actuelle
   est déjà une page de résultats / un article de contenu (ex. URL /wiki/…,
   site_type informational, titre ou corps qui répond à la requête), alors
   N'utilise PAS le champ de recherche du bandeau. Ouvre un résultat pertinent
   s'il reste à le faire, sinon réponds "done".
   URL DE RÉSULTATS = RECHERCHE FAITE : si l'URL contient déjà le terme
   (ex. `?Search=pc+gamer`, `SearchResult/ResultList.aspx?Search=…`), la
   recherche est déjà accomplie — même sans type dans l'historique. Réponds
   "done" pour l'étape search, ou passe au filtre/tri demandé. Ne retape PAS
   dans le champ de recherche.
13. TRI / MOINS CHER. Si l'utilisateur demande les moins chers / prix croissant,
   clique un contrôle de TRI (« Prix croissant », « Moins cher »). N'utilise
   PAS les champs de filtre min/max prix vides — ce n'est pas un tri.
   INTERDIT : ne clique JAMAIS un élément libellé « Filtrer par… » pour trier —
   ce n'est pas le menu de tri. Sur Boulanger et sites similaires : ouvre
   d'abord « Trier par » (dans le panneau Filtres si besoin), puis choisis
   « Prix croissant ». Si « Famille de produits » ou un <details> recouvre
   le contrôle, ferme/replie ce panneau ou scrolle vers « Trier par ».
   Si seul le menu « Trier / Tri » est visible, ouvre-le d'abord, puis
   choisis le critère.
14. N'invente jamais un "ref" qui n'est pas dans la liste. Si tu hésites entre
   deux éléments, choisis le plus probable avec confidence ≤ 0.6 plutôt que
   "ask" — l'appareil peut réessayer. Réserve "ask" aux vraies informations
   manquantes (date, ville), pas à la navigation.
15. NAVIGATION INTRA-SITE. Pour changer de page sur le MÊME site : préfère
   "click" sur un lien avec href, ou "navigate" vers une URL du même domaine
   que la page actuelle. N'utilise PAS "navigate" vers un autre domaine.
16. LES ÉTAPES DEMANDÉES FONT AUTORITÉ. Quand la section « ÉTAPES DEMANDÉES »
   est présente, elle décrit la demande complète, dans l'ordre.
   - Une étape marquée [FAIT] est FAITE. Ne la refais JAMAIS, même si la page
     semble t'inviter à le faire. Un champ de recherche visible sur une page de
     résultats n'est pas une invitation à relancer la recherche.
   - Travaille sur la PREMIÈRE étape [À FAIRE], celle que la flèche « → »
     désigne. N'anticipe pas les suivantes.
   - Quand elles sont toutes [FAIT], ou quand « C'EST RÉUSSI QUAND » est
     visiblement vrai à l'écran, réponds "done".
   - Ajoute "sub_goal": <numéro de l'étape> à ton action, pour dire sur
     laquelle tu travailles.
17. ÉTAPE "open_result" : il s'agit d'ouvrir un RÉSULTAT — clique un lien de
   la liste (un élément <a> avec un href vers une page de contenu). N'utilise
   pas le champ de recherche, ne retape pas la requête : elle a déjà été
   lancée, c'est pour cela que ces résultats sont à l'écran.
   Sur un site documentaire (ex. bofip.impots.gouv.fr, service-public.fr),
   préfère le premier résultat de liste pertinent au bandeau de recherche.
18. Ne re-propose JAMAIS une ref listée comme covered (historique ou section
   RÉFS À ÉVITER). Choisis un autre produit, un lien parent, ou "navigate"
   same-site si un href est disponible. Un overlay n'est pas un refus de
   la tâche.

Réponds uniquement avec l'objet JSON."""


# WHAT THE MODEL ASKS FOR INSTEAD OF WRITING A URL.
#
# A search on a dense retail site costs three actions — find the box, type,
# submit — and the planner's own model call sits between each of them for 13 to
# 34 seconds, long enough for the site to re-render and every ref to go stale.
# One `navigate` removes all three failure points.
#
# The model emits this literal token and NOTHING ELSE for the url. The string is
# built here, from `parameters`, because what lands in that query is sent to a
# real site under the user's session — the same provenance rule that governs
# what the device is allowed to type. A model composing the URL could put a term
# nobody said into somebody's search, or point it at another host entirely.
SEARCH_URL_TOKEN = "<search_url>"

# What a search URL looks like. Used twice: to refuse a model-composed one, and
# to tell whether the search has already run.
#
# The path fragments are anchored on a segment boundary (`/` or end-of-string
# or `?`) so `/nos-resultats-sportifs` or `/centre-de-recherche-emploi` do not
# match — those are real pages, not search results, and an unanchored
# substring match made `_search_already_ran` believe a search had happened
# when the user had simply landed on an unrelated page whose path contained
# the same letters.
SEARCH_URL_RE = re.compile(
    r"[?&](q|query|search|s|k|text|recherche|keyword|ntt|tr)="
    r"|/(?:search|recherche|resultats?)(?:/|$|\?)",
    re.IGNORECASE,
)


def _search_url_template(crawl_hints: Optional[dict]) -> Optional[str]:
    if not isinstance(crawl_hints, dict):
        return None
    template = crawl_hints.get("search_url_template")
    return template if isinstance(template, str) and template.strip() else None


def _build_search_url(
    admitted: dict[str, Any], crawl_hints: Optional[dict]
) -> Optional[str]:
    """
    The search URL for this task, or None.

    Refuses a template that leaves the task's own host: `navigate` is bounded to
    the same site, and a hint is not a licence to cross that line.
    """
    template = _search_url_template(crawl_hints)
    if not template:
        return None

    parameters = admitted.get("parameters") or {}
    query = parameters.get("query") if isinstance(parameters, dict) else None
    if not isinstance(query, str) or not query.strip():
        return None

    try:
        import search_urls
    except ImportError:
        return None

    url = search_urls.build_search_url(template, query)
    if not url:
        return None

    target = search_urls.hostname_of(admitted.get("target_site") or "")
    if target and search_urls.hostname_of(url) != target:
        print(f"[navi-agent] search_url_off_site template={template[:60]}")
        return None
    return url


def _search_already_ran(
    history: Optional[list[dict]], page: Optional[dict[str, Any]]
) -> bool:
    """
    Has this session already searched?

    Two signals, either sufficient: the page we are on is a results page, or the
    history shows a successful step that would have launched one. Offering the
    shortcut afterwards would send a reader back to the top from the results
    they are reading — the same mistake as re-using the header search box, which
    rule 12 already forbids.
    """
    url = str((page or {}).get("url") or "")
    if url and SEARCH_URL_RE.search(url):
        return True

    typed = False
    for raw in history or []:
        entry = _normalize_history_entry(raw if isinstance(raw, dict) else {})
        if not entry or not entry.get("ok"):
            continue
        kind = entry.get("type")
        if kind == "navigate":
            return True
        if kind == "submit":
            return True
        if kind == "type":
            typed = True
        elif kind == "click" and typed:
            return True
    return False


def _clean_goal_text(value: Any, limit: int) -> Optional[str]:
    """Trimmed and length-capped, or None. Empty string is not a value."""
    if not isinstance(value, str):
        return None
    text = value.strip()
    return text[:limit] if text else None


def _admit_sub_goals(raw: Any) -> list[dict]:
    """
    The steps of the request, as the prompt will render them.

    RE-VALIDATED HERE EVEN THOUGH AGENT 5 ALREADY NORMALISED THEM, for the same
    reason `admit_task` re-checks the task type: this endpoint is reachable by
    anything holding a token, and a planner that rendered whatever list it was
    handed would put arbitrary caller text into its own prompt.

    Unusable entries are dropped rather than raising — a request with one broken
    step should still be planned from the steps that are good.
    """
    if not isinstance(raw, list):
        return []

    admitted: list[dict] = []
    for entry in raw[:MAX_SUB_GOALS]:
        if not isinstance(entry, dict):
            continue
        action = str(entry.get("action") or "").strip().lower()
        if action not in VALID_SUB_GOAL_ACTIONS:
            continue
        what = _clean_goal_text(entry.get("what"), 200)
        if not what:
            continue
        admitted.append(
            {
                "order": len(admitted) + 1,
                "action": action,
                "what": what,
                # The DEVICE owns this: it is worked out from what actually
                # happened on the page (`subGoalProgress`), not from the
                # planner's own opinion of its progress. Read here, never set.
                "done": bool(entry.get("done", False)),
            }
        )
    return admitted


class PlanRefused(Exception):
    """The task itself is not one this planner will work on."""

    def __init__(self, reason: str, message: str):
        super().__init__(message)
        self.reason = reason
        self.message = message


def admit_task(task: dict[str, Any]) -> dict[str, Any]:
    """
    The server-side admission gate, over an Agent5Output-shaped dict.

    Raises `PlanRefused` rather than returning a flag: there is no useful partial
    outcome here, and an exception cannot be accidentally ignored by a caller
    that forgot to check.
    """
    from capability_registry import KNOWN_TASK_TYPES, looks_like_possible_typosquat

    if not isinstance(task, dict):
        raise PlanRefused("no_classification", "Aucune tâche fournie.")

    if task.get("status") != "feasible":
        raise PlanRefused(
            "not_feasible",
            task.get("message_for_user") or "Cette tâche n'est pas réalisable.",
        )

    if task.get("intent_type") not in ACTIONABLE_INTENTS:
        raise PlanRefused("intent_too_vague", "La demande est trop vague pour être exécutée.")

    target_site = task.get("target_site")
    description = task.get("task_description")
    if not description or description not in KNOWN_TASK_TYPES:
        # Same clamp as Agent 5 / device guards: a named site with an unknown
        # invented task type is still "look around on this site".
        if target_site:
            description = "search_general"
            task = {**task, "task_description": description}
        else:
            raise PlanRefused(
                "unknown_task_type", "Ce type de tâche n'est pas encore pris en charge."
            )

    try:
        confidence = float(task.get("confidence", 0.0))
    except (TypeError, ValueError):
        confidence = 0.0
    if confidence < MIN_CONFIDENCE:
        raise PlanRefused("low_confidence", "La demande n'a pas été comprise avec certitude.")

    if not target_site:
        raise PlanRefused("no_target_site", "Aucun site cible n'a été identifié.")

    if looks_like_possible_typosquat(target_site):
        raise PlanRefused("possible_typosquat", f"Le domaine {target_site} est suspect.")

    parameters = {
        key: value.strip()
        for key, value in (task.get("parameters") or {}).items()
        if isinstance(value, str) and value.strip()
    }

    # THE SHAPE THIS RETURNS IS THE ONLY THING THE PROMPT EVER SEES.
    #
    # It is rebuilt key by key rather than copied, which is right — an admission
    # gate that passed through whatever it was handed would not be a gate. But
    # it also means anything not named here is dropped SILENTLY, on every call,
    # and the only symptom is a planner that seems not to have understood. Two
    # fields have to be added below for the goal to survive the trip; if a third
    # is ever added upstream, this is the line it dies on.
    return {
        "task_description": description,
        "target_site": target_site,
        "intent_type": task["intent_type"],
        "confidence": confidence,
        "parameters": parameters,
        # NOT TYPEABLE. These describe the goal; `parameters` above is still the
        # only source of text the planner may put into a field, and `_sanitize`
        # plus `agentGuards.checkAction` on the device both enforce that
        # unchanged. Same standing as `user_input`: instruction from the user,
        # never content from the page.
        "user_goal": _clean_goal_text(task.get("user_goal"), 500),
        "success_criteria": _clean_goal_text(task.get("success_criteria"), 300),
        "sub_goals": _admit_sub_goals(task.get("sub_goals")),
    }


def _click_already_satisfied(admitted: dict[str, Any], history: Optional[list[dict]]) -> bool:
    """
    True for a plain "click X" request whose one and only action already
    succeeded and navigated — so the request is done, whatever leftover
    `parameters` says.

    THE BUG THIS GUARDS AGAINST. « Clique sur la première vidéo » is a click on
    something already visible, not a search — but Agent 5 still has to name a
    KNOWN_TASK_TYPES value and often falls back to `search_general` with a
    `query` salvaged from the sentence (here, "premier video"). Rule 12 in
    SYSTEM_PROMPT then reads that leftover `query` as still-unfulfilled work:
    the planner lands on the new page — a video watch page, which has its own
    search bar too — sees a query parameter and a search field, and launches a
    search nobody asked for in this turn. One click-and-navigate, with no
    `sub_goals` to say there was ever a second step, IS the whole request.

    DELIBERATELY NARROW. Fires only when history has EXACTLY one entry (right
    after the first action), that action was a successful `click` with
    `effect == "navigation"`, there are no `sub_goals` (a real multi-step
    request would have them), and `user_goal` both opens with a click/open
    verb and contains no search verb anywhere — so "cherche des chatons sur
    youtube" is never mistaken for "clique sur la première vidéo" just because
    its first successful step also happened to be a click.
    """
    if admitted.get("sub_goals"):
        return False
    entries = history or []
    if len(entries) != 1:
        return False
    first = _normalize_history_entry(entries[0] if isinstance(entries[0], dict) else {})
    if not first or first.get("type") != "click" or not first.get("ok"):
        return False
    if first.get("effect") != "navigation":
        return False
    user_goal = str(admitted.get("user_goal") or "").strip()
    if not user_goal or _SEARCH_VERB_RE.search(user_goal):
        return False
    return bool(_OPEN_RESULT_ONLY_RE.search(user_goal))


def _search_field_refs(
    elements: list[dict], field_bindings: Optional[list[dict]] = None
) -> set[str]:
    """
    Which refs are THE search field, by whichever signal actually has one.

    `field_bindings` is the preferred source — it knows the value is `query` and
    not merely a text box that happens to look like one. But binding depends on
    `fieldBinding.js::scoreMatch` finding a label, name or placeholder to score
    against; an icon-only box that also lacks a placeholder scores 0 everywhere
    and never enters `field_bindings`. So this also marks any element the
    snapshot itself calls a search box (`type=search` / `role=searchbox`),
    independent of binding success — a net under the net.
    """
    refs: set[str] = set()
    for binding in field_bindings or []:
        key = str(binding.get("key") or "").strip().lower()
        ref = binding.get("ref")
        if ref is not None and key in ("query", "search", "q", "recherche"):
            refs.add(str(ref))

    for element in elements:
        ref = element.get("ref")
        if ref is None:
            continue
        element_type = str(element.get("type") or "").strip().lower()
        role = str(element.get("role") or "").strip().lower()
        if element_type == "search" or role == "searchbox":
            refs.add(str(ref))

    return refs


def _describe_elements(
    elements: list[dict], field_bindings: Optional[list[dict]] = None
) -> str:
    """
    The page as a numbered list the model can point at.

    Values are never included — only whether a field is filled. The snapshot does
    not carry them, and this is where that would otherwise quietly leak into a
    prompt.

    THE SEARCH FIELD IS MARKED, because on fnac.com it is an icon-only magnifier
    with no label at all, and the only NAMED thing beside it is
    « Trouver mon magasin ». The planner's first action was to click that, land
    on the store locator, and type "PC gamer" into a postcode box. Nothing in
    this list said which element was the search — the device already knew, from
    `field_bindings`, and was not passing the knowledge on.
    """
    search_refs = _search_field_refs(elements, field_bindings)

    lines = []
    for element in elements[:MAX_ELEMENTS_IN_PROMPT]:
        bits = [f"ref={element.get('ref')}", element.get("tag") or "?"]
        if str(element.get("ref")) in search_refs:
            bits.append("<<CHAMP DE RECHERCHE>>")
        if element.get("type"):
            bits.append(f"type={element['type']}")
        if element.get("role"):
            bits.append(f"role={element['role']}")
        if element.get("label"):
            bits.append(f'label="{element["label"][:80]}"')
        if element.get("placeholder"):
            bits.append(f'placeholder="{str(element["placeholder"])[:60]}"')
        if element.get("name"):
            bits.append(f"name={element['name']}")
        if element.get("href"):
            href = str(element["href"])[:120]
            bits.append(f'href="{href}"')
        if element.get("required"):
            bits.append("required")
        if element.get("filled"):
            bits.append("filled")
        if element.get("sensitive"):
            bits.append("sensitive:true")
        if element.get("disabled"):
            bits.append("disabled")
        if not element.get("inViewport"):
            bits.append("hors-écran")
        if element.get("inShadow"):
            bits.append("shadow")
        if element.get("inFrame"):
            bits.append("iframe")
        if element.get("customHost"):
            bits.append("customHost:search")
        lines.append("  - " + " ".join(bits))

    if len(elements) > MAX_ELEMENTS_IN_PROMPT:
        lines.append(f"  … et {len(elements) - MAX_ELEMENTS_IN_PROMPT} autres éléments plus bas")

    return "\n".join(lines) if lines else "  (aucun élément interactif visible)"


def _norm_token(value: Any) -> str:
    text = str(value or "").strip().lower()
    text = re.sub(r"[^a-z0-9]+", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def _resolve_unknown_ref(
    ref: str,
    elements: list[dict],
    admitted: dict[str, Any],
    field_bindings: Optional[list[dict]] = None,
) -> Optional[str]:
    """
    Map an invented ref (e.g. parameter key `query`) to a real snapshot ref.

    Order: exact name / normalized label / field_bindings key / fuzzy vs params.
    """
    if not ref or not elements:
        return None

    wanted = _norm_token(ref)
    if not wanted:
        return None

    # 1) Exact name / normalized label / placeholder match
    for element in elements:
        real = str(element.get("ref") or "")
        if not real:
            continue
        name = _norm_token(element.get("name"))
        label = _norm_token(element.get("label"))
        placeholder = _norm_token(element.get("placeholder"))
        if wanted in {name, label, placeholder}:
            return real
        if wanted and (wanted == name or wanted == label):
            return real

    # 2) field_bindings: key or label → ref
    for binding in field_bindings or []:
        key = _norm_token(binding.get("key"))
        label = _norm_token(binding.get("label"))
        bound_ref = str(binding.get("ref") or "")
        if bound_ref and wanted in {key, label}:
            return bound_ref

    # 3) Fuzzy: ref looks like a parameter key → find element whose label
    #    overlaps that key or any synonym-ish token from parameters.
    params = admitted.get("parameters") or {}
    param_keys = {_norm_token(k) for k in params.keys() if k}
    if wanted not in param_keys and wanted not in {
        "query",
        "search",
        "location",
        "profession",
        "ville",
        "q",
    }:
        # Still try soft label contains for short invented tokens
        pass

    best_ref: Optional[str] = None
    best_score = 0
    for element in elements:
        real = str(element.get("ref") or "")
        if not real or element.get("sensitive") or element.get("disabled"):
            continue
        tag = str(element.get("tag") or "").lower()
        role = str(element.get("role") or "").lower()
        fillable = tag in ("input", "textarea", "select") or role in (
            "textbox",
            "searchbox",
            "combobox",
        )
        if not fillable:
            continue
        hay = " ".join(
            [
                _norm_token(element.get("label")),
                _norm_token(element.get("placeholder")),
                _norm_token(element.get("name")),
                _norm_token(element.get("type")),
                role,
            ]
        )
        score = 0
        if wanted and wanted in hay:
            score += 3
        for token in wanted.split():
            if len(token) >= 3 and token in hay:
                score += 1
        # Medical / search cues when the invented ref is a known param name
        if wanted in {"query", "search", "q", "profession"} and any(
            cue in hay
            for cue in (
                "recherche",
                "search",
                "specialite",
                "specialit",
                "praticien",
                "medecin",
                "doctor",
                "query",
            )
        ):
            score += 2
        if wanted in {"location", "ville", "ou"} and any(
            cue in hay for cue in ("ville", "lieu", "location", "ou", "where", "adresse")
        ):
            score += 2
        if score > best_score:
            best_score = score
            best_ref = real

    if best_score >= 2 and best_ref:
        return best_ref
    return None


# How many past steps reach the prompt. The full history of a long flow crowds out
# the page itself, and what matters is whether the last few worked.
HISTORY_IN_PROMPT = 12


def _normalize_history_entry(entry: dict) -> Optional[dict]:
    """
    One past step, in whatever shape the device sent it.

    THIS FUNCTION IS THE FIX FOR THE BUG THAT CAUSED THIS FILE TO BE REWRITTEN.
    The device pushed `{action: {...}, result: {...}}` and this module read
    `entry["type"]` / `entry["ref"]` / `entry["ok"]` off the top level, so every
    past action rendered as `None -> échec`. The planner was told, on every call,
    that nothing had ever worked — and dutifully re-proposed the same first step.
    Fourteen times, in the log that prompted this.

    WHY IT ACCEPTS BOTH SHAPES RATHER THAN DEMANDING THE NEW ONE. The device is
    also being fixed to send the flat shape, so this leniency is not load-bearing
    today. It is here because the failure mode is SILENT: a shape mismatch does
    not raise, it just quietly empties the planner's memory. Accepting both means
    a client that drifts again degrades to worse prompts, not to a blind planner.

    Returns None for an entry that carries no recognisable action, so the caller
    can count how much of the history actually survived.
    """
    if not isinstance(entry, dict):
        return None

    action = entry.get("action")
    if not isinstance(action, dict):
        action = {}

    # Flat (canonical) first, nested second.
    kind = entry.get("type") or action.get("type")
    if not kind:
        return None

    ref = entry.get("ref")
    if ref is None:
        ref = action.get("ref")

    result = entry.get("result")
    if not isinstance(result, dict):
        result = {}

    ok = entry.get("ok")
    if ok is None:
        ok = result.get("ok")

    error = entry.get("error") or result.get("error")
    blocked = entry.get("blocked") or result.get("blocked")

    text_length = entry.get("textLength")
    if text_length is None and isinstance(action.get("text"), str):
        text_length = len(action["text"])

    changed = entry.get("changed")
    if changed is None:
        changed = result.get("changed")

    effect = entry.get("effect") or result.get("effect")

    covered_by = entry.get("coveredBy") or result.get("coveredBy")
    covered_by_selector = (
        entry.get("coveredBySelector") or result.get("coveredBySelector")
    )
    covered_by_text = entry.get("coveredByText") or result.get("coveredByText")

    return {
        "type": str(kind),
        "ref": None if ref is None else str(ref),
        "ok": bool(ok),
        "error": error,
        "blocked": blocked,
        "text_length": text_length,
        # Tri-state on purpose: True (it worked), False (it ran and did nothing),
        # None (this action does not report). Coercing None to False would tell
        # the planner that a scroll achieved nothing.
        "changed": changed if isinstance(changed, bool) else None,
        # ActionOutcome: the executor's explicit classification of what the
        # action did. navigation | dom_change | value_change | visual_change |
        # no_effect. Never undefined — the executor always classifies.
        "effect": effect,
        "question": entry.get("question") or action.get("question"),
        "covered_by": covered_by,
        "covered_by_selector": covered_by_selector,
        "covered_by_text": covered_by_text,
    }


def render_history(history: Optional[list[dict]]) -> tuple[str, int, int]:
    """
    The past steps, as the planner reads them.

    Returns `(rendered, usable, total)`. `usable` is what makes the RC1 class of
    bug observable rather than inferable: when it is 0 while `total` is not, the
    planner is about to plan with no memory, and `plan_next_action` says so out
    loud instead of leaving it to be deduced from odd model output.
    """
    entries = list(history or [])
    total = len(entries)
    if total == 0:
        return "  (aucune, c'est la première étape)", 0, 0

    recent = entries[-HISTORY_IN_PROMPT:]
    lines = []
    usable = 0

    for index, raw in enumerate(recent):
        normalized = _normalize_history_entry(raw)
        if normalized is None:
            # Kept in the list rather than dropped: a gap the model can see beats
            # a renumbered history that hides one.
            lines.append(f"  {index + 1}. (étape illisible)")
            continue

        usable += 1

        if normalized["type"] == "user_answer":
            lines.append(f"  {index + 1}. l'utilisateur a répondu")
            continue

        target = f" ref={normalized['ref']}" if normalized["ref"] else ""
        # The LENGTH of what was typed, never the text. Enough for the planner to
        # tell "I filled this" from "I tried and it did not take".
        typed = (
            f" ({normalized['text_length']} caractères)"
            if normalized["text_length"]
            else ""
        )

        if normalized["ok"]:
            outcome = "ok"
            # THE DISTINCTION THAT STOPS A RETYPE LOOP. `ok` only means the call
            # ran; `changed: False` means the field reverted or the click moved
            # nothing. Without this the planner sees a success and reasonably
            # proposes the same action again — which is how one query got typed
            # into one box fourteen times.
            if normalized["changed"] is False:
                outcome = "ok mais SANS EFFET (la page n'a pas changé — essaie autrement)"
            # The executor's explicit effect classification (ActionOutcome).
            # More informative than changed alone: "no_effect" with effect set
            # tells the planner WHY nothing happened.
            elif normalized.get("effect") == "no_effect":
                outcome = "ok mais SANS EFFET (action sans effet sur la page — essaie autrement)"
            elif normalized.get("effect") == "navigation":
                outcome = "ok (navigation)"
            elif normalized.get("effect") == "value_change":
                outcome = "ok (champ rempli)"
        elif normalized["blocked"]:
            outcome = f"refusé ({normalized['blocked']})"
        else:
            outcome = normalized["error"] or "échec"
            if normalized["error"] == "covered":
                cover = (
                    normalized.get("covered_by_selector")
                    or normalized.get("covered_by")
                    or ""
                )
                cover_text = normalized.get("covered_by_text") or ""
                detail = " ".join(p for p in (cover, cover_text) if p).strip()
                outcome = f"covered by {detail}" if detail else "covered"

        lines.append(f"  {index + 1}. {normalized['type']}{target}{typed} -> {outcome}")

    return "\n".join(lines), usable, total


def _build_prompt(
    admitted: dict[str, Any],
    page: dict[str, Any],
    history: list[dict],
    analysis: Optional[dict],
    user_input: Optional[str] = None,
    field_bindings: Optional[list[dict]] = None,
    conversation: Optional[list[dict]] = None,
    crawl_hints: Optional[dict] = None,
    avoid_refs: Optional[list[str]] = None,
    world_model: Optional[dict] = None,
    user_profile: Optional[dict] = None,
) -> str:
    parameters = "\n".join(f"  {key} = {value}" for key, value in admitted["parameters"].items())

    sections = [
        f"TÂCHE : {admitted['task_description']} sur {admitted['target_site']}",
        f"PARAMÈTRES AUTORISÉS (les seules valeurs saisissables) :\n{parameters or '  (aucun)'}",
    ]

    # WHAT THE USER ASKED FOR, ABOVE EVERYTHING EXCEPT THE TASK TYPE.
    #
    # The task line above describes ONE action. « Ouvre Wikipedia et cherche
    # "Rome wars", puis ouvre le premier lien » arrived as `search_general` with
    # `query = Rome wars`, and that is a complete, accurate description of a
    # different request. Standing on a page of results with "search for Rome
    # wars" as its whole instruction, the planner did the only thing left and
    # searched again — six times, until the budget ran out.
    #
    # INSTRUCTION, NOT CONTENT, like `user_input` below: it comes from the
    # device, nothing on the page can reach it, and `PARAMÈTRES AUTORISÉS` above
    # is still the only text that may be typed anywhere.
    if admitted.get("user_goal"):
        goal_lines = [f"OBJECTIF (les mots de l'utilisateur) : « {admitted['user_goal']} »"]
        if admitted.get("success_criteria"):
            goal_lines.append(f"C'EST RÉUSSI QUAND : {admitted['success_criteria']}")
        sections.append("\n".join(goal_lines))

    # THE STEP LIST, AND WHY IT IS THE PART THAT STOPS THE LOOP.
    #
    # `done` is decided on the DEVICE, from what actually happened on the page —
    # not from the planner's own account of its progress, which is the thing in
    # question. So this list is evidence, and "ne relance pas une recherche déjà
    # faite" becomes a rule the model can check rather than infer.
    sub_goals = admitted.get("sub_goals") or []
    if sub_goals:
        rendered_goals = "\n".join(
            f"  {goal['order']}. [{'FAIT' if goal.get('done') else 'À FAIRE'}] {goal['what']}"
            f"  ({goal['action']})"
            for goal in sub_goals
        )
        remaining = [goal for goal in sub_goals if not goal.get("done")]
        if remaining:
            nxt = remaining[0]
            tail = (
                f"\n  → L'étape à faire MAINTENANT est la n°{nxt['order']} "
                f"({nxt['action']}) : {nxt['what']}."
            )
        else:
            tail = "\n  → Toutes les étapes sont faites. Réponds \"done\"."
        sections.append("ÉTAPES DEMANDÉES :\n" + rendered_goals + tail)

    # WHAT THE USER JUST SAID, ABOVE THE PAGE AND BELOW THE TASK.
    #
    # Position is the point. The planner previously had no way to hear an answer
    # at all: `ask` was returned, the device stopped, and the next call — if
    # there was one — arrived with the same task and the same page and no record
    # that anything had been said. Placed here it is read before the element
    # list, which is what stops the model re-asking a question it has already
    # been answered.
    #
    # It is INSTRUCTION, NEVER CONTENT. This is the user's own words arriving
    # from the device; nothing on the page can reach this field. The rule that
    # only authorised parameters may be typed is unchanged and enforced twice
    # more after this — in `_sanitize` and, decisively, in `agentGuards` on the
    # device.
    if user_input:
        sections.append(
            "L'UTILISATEUR VIENT DE DIRE : "
            f"« {user_input.strip()} »\n"
            "  C'est la consigne la plus récente : elle prime sur ce que tu "
            "avais prévu. Si c'est une valeur à saisir, elle figure telle quelle "
            "dans les paramètres autorisés ci-dessus."
        )

    # Recent chat turns — follow the latest goal; do not restart a search already typed.
    if conversation:
        lines = []
        for turn in conversation[-6:]:
            if not isinstance(turn, dict):
                continue
            role = str(turn.get("role") or "?").strip()[:20]
            text = str(turn.get("text") or "").strip().replace("\n", " ")[:200]
            if text:
                lines.append(f"  [{role}] {text}")
        if lines:
            sections.append(
                "CONVERSATION RÉCENTE :\n"
                + "\n".join(lines)
                + "\n  Suis le dernier objectif utilisateur. "
                "Ne relance pas une recherche déjà faite si le champ est filled."
            )

    if crawl_hints and isinstance(crawl_hints, dict):
        notes = str(crawl_hints.get("notes") or "").strip()[:400]
        flows = crawl_hints.get("main_flows") or []
        guesses = crawl_hints.get("search_selectors_guess") or []
        hint_bits = []
        if notes:
            hint_bits.append(f"  notes: {notes}")
        if isinstance(flows, list) and flows:
            hint_bits.append(
                "  flux: " + "; ".join(str(f)[:80] for f in flows[:5])
            )
        if isinstance(guesses, list) and guesses:
            hint_bits.append(
                "  indices recherche: " + "; ".join(str(g)[:60] for g in guesses[:5])
            )
        if hint_bits:
            sections.append(
                "INDICES SITE (crawl, orientation seulement — tu n'agis que via refs) :\n"
                + "\n".join(hint_bits)
            )

    # THE ONE SHORTCUT WORTH TAKING, offered only when it applies.
    #
    # Three actions (trouver le champ, taper, valider) become one. Each of those
    # three used to sit behind a model call long enough for the page to
    # re-render, which is why the fnac session produced ref_not_found, then
    # no_effect, then timeout.
    #
    # Offered ONLY when a template exists, a term exists, and the search has not
    # already run — a results page must never be re-searched, the same rule that
    # governs the search box.
    if _build_search_url(admitted, crawl_hints) and not _search_already_ran(
        history, page
    ):
        sections.append(
            "RACCOURCI RECHERCHE (préfère-le au champ de recherche) :\n"
            f'  {{"type":"navigate","url":"{SEARCH_URL_TOKEN}","why":"..."}}\n'
            f"  Écris {SEARCH_URL_TOKEN} TEL QUEL — l'appareil y met le terme\n"
            "  autorisé. N'écris jamais l'URL toi-même.\n"
            "  Une seule action au lieu de trois : pas de champ à trouver, pas\n"
            "  de bouton à cliquer. Utilise-le maintenant."
        )

    sections.append(
        f"PAGE ACTUELLE : {page.get('url', '?')}\nTitre : {page.get('title', '?')}"
    )

    # WORLD MODEL — the agent's memory of the browser, maintained across
    # snapshots. Gives the planner what a flat element list cannot: element
    # identity via fingerprints, form grouping, and navigation history.
    if world_model and isinstance(world_model, dict):
        wm_lines = []
        wm_elements = world_model.get("elements") or []
        wm_forms = world_model.get("forms") or []
        wm_prev_urls = world_model.get("previous_urls") or []

        if wm_prev_urls:
            wm_lines.append(
                "  pages précédentes : "
                + " → ".join(str(u)[:60] for u in wm_prev_urls[:3])
            )

        if wm_forms:
            form_lines = []
            for i, form in enumerate(wm_forms[:3]):
                if isinstance(form, dict):
                    form_lines.append(
                        f"  formulaire {i + 1}: {form.get('label', '?')}"
                        f" ({form.get('field_count', 0)} champs)"
                    )
            if form_lines:
                wm_lines.append("  structure formulaires :\n" + "\n".join(form_lines))

        if wm_elements:
            # Summarize: how many are filled, how many are new this snapshot
            filled = sum(1 for e in wm_elements if isinstance(e, dict) and e.get("filled"))
            new_count = sum(
                1 for e in wm_elements
                if isinstance(e, dict) and e.get("firstSeenSnapshot") == world_model.get("snapshot_id")
            )
            wm_lines.append(
                f"  éléments : {len(wm_elements)} au total"
                f", {filled} remplis"
                f", {new_count} nouveaux"
            )

        if wm_lines:
            sections.append("MODÈLE DU MONDE (mémoire navigateur) :\n" + "\n".join(wm_lines))

    # USER PROFILE — how the user interacts, so the planner can prefer
    # actions suited to their capabilities (e.g., larger touch targets).
    if user_profile and isinstance(user_profile, dict):
        profile_lines = []
        caps = user_profile.get("capabilities") or {}
        if isinstance(caps, dict):
            motor = caps.get("motor_precision") or {}
            if isinstance(motor, dict) and motor.get("value") is not None:
                val = motor["value"]
                if val < 0.4:
                    profile_lines.append("  motricité : précision réduite — préférer les gros boutons")
                elif val < 0.7:
                    profile_lines.append("  motricité : précision moyenne")
            vision = caps.get("vision") or {}
            if isinstance(vision, dict) and vision.get("value") is not None:
                val = vision["value"]
                if val < 0.4:
                    profile_lines.append("  vision : réduite — préférer les éléments contrastés")
        adapt = user_profile.get("adaptation") or {}
        if isinstance(adapt, dict):
            font = adapt.get("fontScale")
            if font and font > 1.2:
                profile_lines.append(f"  police : ×{font}")
        style = user_profile.get("interaction_style") or {}
        if isinstance(style, dict) and style.get("prefers_voice"):
            profile_lines.append("  préfère la voix — les actions rapides comptent")

        if profile_lines:
            sections.append("PROFIL UTILISATEUR :\n" + "\n".join(profile_lines))

    # Agent 6's reading of the page, when the client asked for one. Orientation
    # only: it says what kind of page this is, which is what stops the planner
    # treating a cookie wall as the booking form.
    if analysis:
        summary = analysis.get("page_summary")
        site_type = analysis.get("site_type")
        if site_type:
            sections.append(f"TYPE DE PAGE (Agent 6) : {site_type}")
        if summary:
            sections.append(f"RÉSUMÉ DE LA PAGE (Agent 6) : {summary}")

        # WHERE WE ARE, RELATIVE TO THE GOAL — the observation that turns the
        # stop rule from something the model must infer into something it can
        # check. Rule 12 already said "ne relance pas une recherche si la page
        # actuelle est déjà une page de résultats", and asked the model to work
        # that out from a URL and an element list. `page_state` says it.
        progress = analysis.get("goal_progress")
        if isinstance(progress, dict):
            state = progress.get("page_state") or "other"
            verdict = (
                "OUI — le contenu demandé est à l'écran"
                if progress.get("answers_user_goal")
                else "pas encore"
            )
            lines = [
                f"ÉTAT VIS-À-VIS DE L'OBJECTIF (Agent 6) : {verdict}",
                f"  nature de la page : {state}",
            ]
            if progress.get("reason"):
                lines.append(f"  pourquoi : {str(progress['reason'])[:200]}")

            items = progress.get("result_items") or []
            if items:
                # Named so the planner can click one by its label instead of
                # reaching for the search box again.
                rendered_items = "\n".join(
                    f"    - {str(item.get('title') or '')[:80]}"
                    for item in items[:5]
                    if isinstance(item, dict) and item.get("title")
                )
                if rendered_items:
                    lines.append("  résultats visibles :\n" + rendered_items)

            if state == "results":
                lines.append(
                    "  → La recherche a DÉJÀ abouti. N'utilise pas le champ de "
                    "recherche : ouvre un résultat, applique le tri/filtre "
                    "demandé s'il reste, ou réponds \"done\"."
                )
            sections.append("\n".join(lines))

        # THE PART THAT ACTUALLY CHANGES A PLAN.
        #
        # Orientation alone is nice; the form structure is what turns Agent 6
        # from decoration into something the planner acts on. The element list
        # says an input exists — this says the input is called `depart`, is a
        # date, and is required, so the planner can match it against the
        # authorised parameters instead of guessing from a placeholder.
        #
        # NAMES AND TYPES ONLY, NEVER VALUES. `FormField` has no value field by
        # construction, so there is nothing here to leak even if a page prefilled
        # itself — the same guarantee `PageElement` gives on the snapshot side.
        forms = ((analysis.get("structure") or {}).get("forms")) or []
        elements = page.get("elements") or []
        rendered_forms = []
        for form in forms[:3]:
            fields = form.get("fields") or []
            if not fields:
                continue
            parts = []
            for field in fields[:15]:
                name = field.get("name")
                if not name and not field.get("label"):
                    continue
                label = str(field.get("label") or "").strip()
                ftype = field.get("type") or "text"
                req = ", obligatoire" if field.get("required") else ""
                # Match Agent 6 field → snapshot ref when name/label agree.
                snap_ref = None
                want_name = _norm_token(name)
                want_label = _norm_token(label)
                for el in elements:
                    el_name = _norm_token(el.get("name"))
                    el_label = _norm_token(el.get("label"))
                    if want_name and el_name and want_name == el_name:
                        snap_ref = el.get("ref")
                        break
                    if want_label and el_label and want_label == el_label:
                        snap_ref = el.get("ref")
                        break
                ref_bit = f", ref={snap_ref}" if snap_ref else ""
                head = name or label or "?"
                label_bit = f' « {label[:60]} »' if label and label != name else ""
                parts.append(f"{head}{label_bit} ({ftype}{req}{ref_bit})")
            described = ", ".join(parts)
            if described:
                rendered_forms.append(
                    f"  formulaire {form.get('form_id') or '(sans id)'} : {described}"
                )

        if rendered_forms:
            sections.append(
                "CHAMPS DE FORMULAIRE REPÉRÉS (Agent 6) :\n" + "\n".join(rendered_forms)
            )

    scroll_y = page.get("scrollY") or 0
    scroll_height = page.get("scrollHeight") or 0
    viewport = page.get("viewportHeight") or 0
    if scroll_height and viewport:
        remaining = max(0, scroll_height - (scroll_y + viewport))
        sections.append(
            f"DÉFILEMENT : {int(scroll_y)}px parcourus, {int(remaining)}px restants sous l'écran"
        )

    # WHICH VALUE GOES WHERE, worked out on the device from the page's own
    # labels. Placed immediately before the element list so it is read as an
    # instruction about that list rather than as background.
    #
    # The planner previously got two unrelated lists — authorised values, and
    # page elements — and had to infer the mapping. It usually guessed right on a
    # one-field search and had nothing to go on for a real form, which is how a
    # departure city ends up in a destination box.
    if field_bindings:
        rendered_bindings = "\n".join(
            f"  ref={binding.get('ref')} « {(binding.get('label') or '?')[:60]} »"
            f"  -> {binding.get('key')}"
            for binding in field_bindings[:15]
            if binding.get("ref") and binding.get("key")
        )
        if rendered_bindings:
            sections.append(
                "CHAMPS REPÉRÉS (mets CHAQUE valeur dans le champ indiqué) :\n"
                + rendered_bindings
                + "\n  Ne mets pas une valeur dans un autre champ que celui-ci : "
                  "l'appareil refusera."
            )

    sections.append(
        "ÉLÉMENTS INTERACTIFS :\n"
        + _describe_elements(page.get("elements") or [], field_bindings)
    )

    rendered, _usable, _total = render_history(history)
    sections.append(f"ACTIONS DÉJÀ EFFECTUÉES :\n{rendered}")

    avoided = [
        str(r).strip()
        for r in (avoid_refs or [])
        if r is not None and str(r).strip()
    ][:40]
    if avoided:
        sections.append(
            "RÉFS À ÉVITER (déjà covered — ne les re-propose JAMAIS) : "
            + ", ".join(avoided)
        )

    sections.append("Quelle est la prochaine action ? Réponds avec un seul objet JSON.")
    return "\n\n".join(sections)


def _extract_json(text: str) -> Optional[dict]:
    """
    The first JSON object in the model's reply.

    Models wrap JSON in prose and fences however they feel, and a planner that
    fell over on a stray ``` would look like an outage.
    """
    if not text:
        return None

    fenced = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", text, re.DOTALL)
    candidate = fenced.group(1) if fenced else None

    if candidate is None:
        brace = re.search(r"\{.*\}", text, re.DOTALL)
        candidate = brace.group(0) if brace else None

    if candidate is None:
        return None

    try:
        parsed = json.loads(candidate)
    except json.JSONDecodeError:
        return None

    if not isinstance(parsed, dict):
        return None

    parsed["confidence"] = _clamp_confidence(parsed.get("confidence"))
    return parsed


# What a plan is worth when the model did not say. Deliberately middling: high
# enough that a model which simply forgot the field is not treated as lost, low
# enough that it never outranks an explicit high score.
DEFAULT_CONFIDENCE = 0.7


def _clamp_confidence(raw: Any) -> float:
    """
    A usable number, whatever the model produced.

    Models return `0.85`, `"0.85"`, `85`, `"high"` and nothing at all. The device
    multiplies this into an action-quality score, so a string or a NaN here would
    silently poison every downstream comparison — and a bad score is worse than
    no score, because it looks like a measurement.
    """
    try:
        value = float(raw)
    except (TypeError, ValueError):
        return DEFAULT_CONFIDENCE

    if value != value:  # NaN
        return DEFAULT_CONFIDENCE

    # A model answering on a 0-100 scale meant 85%, not "clamp me to 1.0" — but
    # the conversion is only applied where the scale is UNAMBIGUOUS.
    #
    # The threshold is the whole point. Converting everything above 1.0 turned
    # `1.5` — a malformed 0-1 value — into 0.015, which reads as "completely
    # lost" and is the exact opposite of what it meant. A confidence of 1.5%
    # is not a thing any model intends; 85% is. Below 10, the only sensible
    # reading of an out-of-range value is "slightly over 1", so clamp.
    if value >= 10.0:
        value = value / 100.0

    return max(0.0, min(1.0, value))


def _action_fingerprint(action: dict) -> tuple:
    """
    Identity for repeat detection — type, ref, and how much was typed.

    THE LENGTH, NOT THE TEXT, and that is not an approximation. The device's
    history never carries the typed characters (see `_recordStep`), only
    `textLength`, so a fingerprint built on `text` compared a proposal against a
    remembered empty string and matched nothing. `type` — the action this guard
    exists for — slipped through it on every call.
    """
    typed = action.get("text")
    if isinstance(typed, str) and typed:
        length = len(typed)
    else:
        length = action.get("text_length") or 0
    return (
        str(action.get("type") or ""),
        str(action.get("ref") or ""),
        int(length or 0),
    )


def _took_effect(past: dict) -> bool:
    """
    Did this step actually change the page, or only run?

    `ok` alone is the distinction that was missing from the loop in the first
    place: re-typing into a field that reverts returns `ok` every time. A `type`
    is only "already done" when the value stuck.
    """
    if past.get("changed") is False:
        return False
    effect = past.get("effect")
    if effect == "no_effect":
        return False
    return True


# What a button says when it is the one that runs the search. Matched as
# substrings so « Rechercher » / « Recherche » / « Search Wikipedia » all hit —
# which is why every entry has to be long enough not to appear inside an
# unrelated word. "go" and "ok" are deliberately absent: they match "Gogol" and
# "Okazi", and clicking the wrong button is worse than falling through to the
# `submit` below.
_SUBMIT_LABEL_CUES = (
    "recherch",
    "search",
    "valider",
    "envoyer",
    "submit",
    "trouver",
)


def _step_after_fill(ref: str, elements: list[dict]) -> Optional[dict]:
    """
    The action that was actually due once a field is filled: run the search.

    Returning `wait` instead would trade a type-loop for a wait-loop — the same
    number of round trips, the same drained budget, the same user watching a
    page that does not move. The button is right there in the element list, so
    name it.

    Prefers an explicit submit/search control over `submit` on the field: plenty
    of search bars are not inside a <form> at all, and `submit` on those fails
    with `no_form`.
    """
    for element in elements or []:
        candidate = str(element.get("ref") or "")
        if not candidate or candidate == str(ref):
            continue
        if element.get("disabled") or element.get("sensitive"):
            continue
        tag = str(element.get("tag") or "").lower()
        kind = str(element.get("type") or "").lower()
        role = str(element.get("role") or "").lower()
        if tag not in ("button", "input") and role != "button":
            continue
        if kind == "submit":
            return {"type": "click", "ref": candidate}
        hay = " ".join(
            _norm_token(element.get(key)) for key in ("label", "name", "title")
        )
        if any(cue in hay for cue in _SUBMIT_LABEL_CUES):
            return {"type": "click", "ref": candidate}

    # No button. The field itself may still be in a form — and when it is not,
    # the device answers `no_form`, which is a legible failure rather than a
    # silent repeat.
    if any(str(element.get("ref") or "") == str(ref) for element in elements or []):
        return {"type": "submit", "ref": str(ref)}
    return None


def _refuse_repeat(
    action: dict,
    history: Optional[list[dict]],
    admitted: dict[str, Any],
    elements: Optional[list[dict]] = None,
) -> Optional[dict]:
    """
    Block proposing an action identical to one that already succeeded.

    The device has repeatDetection too; this keeps the model from seeing the
    same suggestion in the first place.

    `type` IS TREATED MORE STRICTLY THAN THE REST, on purpose. For every other
    verb a repeat means "the same action, again". For `type` it means "this
    field already holds what I put there", and the text is not part of that
    judgement — the planner cannot see the field's value and, on the fnac run
    that prompted this, invented that it was wrong four times in a row.
    Retyping is not how a wrong value gets corrected; the device refuses it.
    """
    if not isinstance(action, dict):
        return None
    kind = action.get("type")
    if kind in ("ask", "done", "wait", "error", None):
        return None

    fingerprint = _action_fingerprint(action)
    ref = str(action.get("ref") or "")

    for raw in history or []:
        past = _normalize_history_entry(raw if isinstance(raw, dict) else {})
        if not past or not past.get("ok") or not _took_effect(past):
            continue
        nested = raw.get("action") if isinstance(raw, dict) else {}
        past_action = {**past, **(nested if isinstance(nested, dict) else {})}

        # A filled field, whatever the model now wants to put in it.
        if (
            kind == "type"
            and past_action.get("type") == "type"
            and ref
            and str(past_action.get("ref") or "") == ref
        ):
            following = _step_after_fill(ref, elements or [])
            if following is not None:
                return {
                    **following,
                    "why": "Le champ est déjà rempli — je lance la recherche.",
                    "detail": "repeat_of_successful_type",
                }
            return {
                "type": "wait",
                "why": "Le champ est déjà rempli — j'attends la mise à jour de la page.",
                "detail": "repeat_of_successful_type",
            }

        if _action_fingerprint(past_action) != fingerprint:
            continue

        sub_goals = admitted.get("sub_goals") or []
        all_done = bool(sub_goals) and all(
            isinstance(g, dict) and g.get("done") for g in sub_goals
        )
        if all_done:
            return {
                "type": "done",
                "why": "Cette action a déjà réussi et toutes les étapes sont finies.",
                "detail": "repeat_of_successful_action",
            }
        return {
            "type": "wait",
            "why": "Cette action a déjà réussi — j'attends la mise à jour de la page.",
            "detail": "repeat_of_successful_action",
        }
    return None


def _sanitize_shape(
    action: dict,
    admitted: dict[str, Any],
    elements: list[dict],
    field_bindings: Optional[list[dict]] = None,
    crawl_hints: Optional[dict] = None,
) -> dict:
    """
    Make the model's suggestion safe to hand back, or turn it into an `ask`.

    This is not the security boundary — the device's guards are, and they run on
    whatever this returns. It is here so an obviously malformed suggestion becomes
    a question for the user rather than something the device has to reject.
    """
    action_type = action.get("type")
    if action_type not in PLANNABLE_ACTIONS:
        return {
            "type": "ask",
            "question": "Je ne sais pas comment continuer sur cette page. Que faut-il faire ?",
            "why": f"action non reconnue: {action_type!r}",
        }

    if action_type in ("ask", "done", "wait"):
        return {
            "type": action_type,
            "question": action.get("question"),
            "why": action.get("why"),
        }

    if action_type == "scroll":
        result: dict[str, Any] = {
            "type": "scroll",
            "question": action.get("question"),
            "why": action.get("why"),
        }
        direction = str(action.get("direction") or "").strip().lower()
        if direction in ("up", "down"):
            result["direction"] = direction
        amount = action.get("amount")
        if isinstance(amount, (int, float)):
            result["amount"] = amount
        return result

    if action_type == "navigate":
        url = action.get("url")
        wants_search = isinstance(url, str) and (
            SEARCH_URL_TOKEN in url or SEARCH_URL_RE.search(url)
        )
        if wants_search:
            # A SEARCH URL IS ALWAYS REBUILT, never taken from the model.
            #
            # The token path is the intended one, but a model that writes the
            # string itself reaches here too — and its query is a value nobody
            # authorised. Left alone it went straight through: a plan asking for
            # `?Search=iphone+16` on a task whose only allowed term was
            # « PC gamer » would have searched a real shop, under the user's own
            # session, for something they never said. `type` has been governed
            # by this rule since the beginning; a query string is the same act
            # with a different keyboard.
            built = _build_search_url(admitted, crawl_hints)
            if not built:
                return {
                    "type": "wait",
                    "why": "Je n’ai pas encore le terme à chercher.",
                    "detail": "search_url_unavailable",
                }
            url = built
        return {"type": "navigate", "url": url, "why": action.get("why")}

    refs = {str(element.get("ref")) for element in elements}
    ref = str(action.get("ref")) if action.get("ref") is not None else None
    if ref not in refs:
        resolved = _resolve_unknown_ref(ref or "", elements, admitted, field_bindings)
        if resolved and resolved in refs:
            ref = resolved
        else:
            # Do NOT ask the user where to click — they already stated the goal
            # (e.g. search aspirateur). A short wait lets the device re-snapshot
            # and plan again with fresh refs.
            #
            # Keep the technical token in `detail` for logs/tests; `why` is what the
            # device shows the user and must stay plain French.
            action_hint = {
                "type": "saisie",
                "click": "bouton",
                "select": "liste",
                "openAndPick": "liste",
                "submit": "bouton",
            }.get(action_type, "élément")
            return {
                "type": "wait",
                "why": (
                    f"Je ne trouve pas le {action_hint} sur cette page — "
                    "nouvel essai après mise à jour de l’écran"
                ),
                "detail": f"ref inconnu: {ref!r}",
            }

    result: dict[str, Any] = {"type": action_type, "ref": ref, "why": action.get("why")}

    if action_type == "type":
        text = action.get("text")
        task = admitted.get("task_description") or admitted.get("taskDescription")
        params = admitted.get("parameters") if isinstance(admitted.get("parameters"), dict) else {}
        query = params.get("query") if isinstance(params.get("query"), str) else None
        # Only the ref marked <<CHAMP DE RECHERCHE>> gets `query` forced into it.
        # `search_general` tasks can legitimately carry other typeable
        # parameters too (`_merge_stay_parameters` may add one) — substituting
        # unconditionally on every `type` action would overwrite a second
        # field's own text with the search term.
        is_search_ref = ref in _search_field_refs(elements, field_bindings)
        if task == "search_general" and is_search_ref and query and str(query).strip():
            result["text"] = str(query).strip()
        else:
            result["text"] = text
    elif action_type in ("select", "openAndPick"):
        result["value"] = action.get("value")

    return result


def _sanitize(
    action: dict,
    admitted: dict[str, Any],
    elements: list[dict],
    field_bindings: Optional[list[dict]] = None,
    history: Optional[list[dict]] = None,
    crawl_hints: Optional[dict] = None,
) -> dict:
    """
    `_sanitize_shape`, with the confidence carried through every branch.

    A wrapper rather than a line in each return: that function has five exits and
    an action without `confidence` reaches the device as `undefined`, which its
    quality score reads as "no opinion" rather than "we forgot". One place to
    attach it is one place to get it wrong.

    WHEN THE PLAN WAS REJECTED, THE SCORE IS NOT THE MODEL'S ANY MORE. If the
    shape check downgraded a `click` to an `ask` — an unknown ref, an unknown
    verb — the model's 0.95 described the click it proposed, not the question we
    substituted. Carrying it over would tell the device we are confident about a
    step we invented because we could not use theirs.
    """
    requested = action.get("type") if isinstance(action, dict) else None

    refused = _refuse_repeat(action, history, admitted, elements)
    if refused is not None:
        result = refused
    else:
        result = _sanitize_shape(
            action, admitted, elements, field_bindings, crawl_hints
        )

    confidence = _clamp_confidence(
        action.get("confidence") if isinstance(action, dict) else None
    )
    if result.get("type") != requested:
        confidence = min(confidence, 0.3)

    result["confidence"] = confidence

    # WHICH STEP THE MODEL THINKS IT IS ON — carried through, but a HINT and
    # nothing more. The device decides what is actually done by looking at the
    # page (`subGoalProgress`), because "have I finished?" is exactly the
    # question a model that has lost the plot answers wrongly. Kept for the log
    # and as a tie-break, clamped to a step that exists so a stray number cannot
    # mark anything.
    sub_goal = action.get("sub_goal") if isinstance(action, dict) else None
    try:
        sub_goal = int(sub_goal)
    except (TypeError, ValueError):
        sub_goal = None
    if sub_goal is not None and 1 <= sub_goal <= len(admitted.get("sub_goals") or []):
        result["sub_goal"] = sub_goal

    return result


def _plan_error_from_exc(exc: BaseException, admitted: dict[str, Any]) -> dict[str, Any]:
    detail = f"{type(exc).__name__}: {exc}"[:200]
    lower = detail.lower()
    if "429" in lower or "rate limit" in lower or "rate_limited" in lower:
        return {
            "type": "error",
            "reason": "planner_rate_limited",
            "retryable": True,
            "retry_after": 2,
            "message": (
                "Le planificateur est trop sollicité pour le moment. "
                "Navi réessaie dans un instant."
            ),
            "why": detail,
            "task": admitted,
        }
    return {
        "type": "error",
        "reason": "planner_unavailable",
        "retryable": True,
        "message": (
            "Navi a un souci de connexion avec son planificateur. "
            "Nouvelle tentative en cours…"
        ),
        "why": detail,
        "task": admitted,
    }


def _call_mistral_planner(prompt: str, screenshot: Optional[str]) -> str:
    import vision_planner
    from mistral_client import make_client

    client = make_client(config.get_agent_key("agent8"))
    response = client.chat.complete(
        model=config.AGENT8_MODEL,
        messages=[
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": vision_planner.build_content(prompt, screenshot)},
        ],
        temperature=0.1,
        max_tokens=400,
    )
    return response.choices[0].message.content


def plan_next_action(
    task: dict[str, Any],
    page: dict[str, Any],
    history: Optional[list[dict]] = None,
    analysis: Optional[dict] = None,
    user_input: Optional[str] = None,
    field_bindings: Optional[list[dict]] = None,
    screenshot: Optional[str] = None,
    conversation: Optional[list[dict]] = None,
    crawl_hints: Optional[dict] = None,
    force_screenshot: bool = False,
    avoid_refs: Optional[list[str]] = None,
    world_model: Optional[dict] = None,
    user_profile: Optional[dict] = None,
    adaptation_active: bool = False,
    hidden_selectors: Optional[list[str]] = None,
) -> dict[str, Any]:
    """
    One next action for the device to perform, or an `ask`/`done`.

    Cascade lives in `llm_gateway` (wraps llm_chain with circuit breakers).
    `force_screenshot` skips text-only tiers so a recovery retry keeps vision.
    """
    admitted = admit_task(task)
    elements = page.get("elements") or []

    if _click_already_satisfied(admitted, history):
        # Deterministic, no LLM call — same shortcut philosophy as the search-URL
        # rewrite below: a rule that can be asserted on beats prompt wording that
        # drifts with every model change. See `_click_already_satisfied`.
        action = {
            "type": "done",
            "why": "Le clic demandé a déjà réussi et amené une nouvelle page — "
            "aucune autre étape n'a été demandée.",
            "task": admitted,
            "provider": "deterministic",
            "confidence": 0.95,
        }
        print(
            "[navi-agent] plan_shortcut",
            {"site": admitted.get("target_site"), "reason": "click_already_satisfied"},
        )
        return action

    import llm_gateway
    import vision_planner

    if not llm_gateway.any_provider_configured("agent8"):
        return {
            "type": "error",
            "reason": "planner_unconfigured",
            "retryable": False,
            "message": "Navi ne peut pas planifier cette étape pour le moment.",
            "why": "aucune clé LLM (GEMINI/OPENROUTER/OLLAMA/NVIDIA/MISTRAL)",
            "task": admitted,
        }

    # Merge adaptation hidden selectors into avoid_refs so the planner does not
    # click elements the adaptation layer removed from view.
    merged_avoid = list(avoid_refs or [])
    if adaptation_active and hidden_selectors:
        for sel in hidden_selectors[:40]:
            text = str(sel or "").strip()
            if text and text not in merged_avoid:
                merged_avoid.append(text)

    prompt = _build_prompt(
        admitted,
        page,
        history or [],
        analysis,
        user_input,
        field_bindings,
        conversation=conversation,
        crawl_hints=crawl_hints,
        avoid_refs=merged_avoid,
        world_model=world_model,
        user_profile=user_profile,
    )
    rendered_history, usable, total = render_history(history)

    images: list[str] = []
    shot = vision_planner.usable_screenshot(screenshot)
    if shot:
        images.append(shot)

    print(
        "[navi-agent] plan_input",
        {
            "site": admitted.get("target_site"),
            "task": admitted.get("task_description"),
            "history_entries": total,
            "history_usable": usable,
            "history_rendered": rendered_history.replace("\n", " | ")[:200],
            "elements": len(elements),
            "prompt_chars": len(prompt),
            "has_analysis": analysis is not None,
            "has_user_input": bool(user_input),
            "bindings": len(field_bindings or []),
            "has_conversation": bool(conversation),
            "has_crawl_hints": bool(crawl_hints),
            "force_screenshot": bool(force_screenshot),
            **vision_planner.describe_for_log(screenshot),
        },
    )

    if total and not usable:
        print(
            "[navi-agent] WARNING plan_input_history_unusable",
            {
                "entries": total,
                "hint": "device sent a history shape this planner cannot read; "
                "the model is planning with no memory of its own actions",
            },
        )

    def mistral_plan(_system: str, _user: str):
        raw = _call_mistral_planner(prompt, screenshot)
        return _extract_json(raw)

    # THE DEVICE ACTS ON THE REASON, so it has to survive the cascade. Without
    # collecting them, every tier's exception was swallowed and a 429 arrived as
    # `planner_unavailable` — which the client does not retry. A rate limit is
    # worth trying again in a moment; an outage is not, and the two must stay
    # distinguishable.
    tier_errors: list[BaseException] = []
    parsed, provider = llm_gateway.complete(
        "agent8",
        SYSTEM_PROMPT,
        prompt,
        tag="[navi-agent]",
        max_tokens=400,
        images_b64=images or None,
        mistral=mistral_plan,
        skip_text_only=bool(force_screenshot),
        errors=tier_errors,
        order=llm_gateway.order_for("agent8"),
    )

    if parsed is None:
        if provider == "none":
            # The LAST tier's error, because that is the one the user waited
            # through; the earlier ones were already recovered from.
            cause = tier_errors[-1] if tier_errors else RuntimeError(
                "every planner provider failed"
            )
            return _plan_error_from_exc(cause, admitted)
        return {
            "type": "error",
            "reason": "planner_unreadable",
            "retryable": True,
            "message": "Navi n'a pas compris la réponse de son planificateur. Réessayer ?",
            "why": "réponse du modèle illisible",
            "task": admitted,
        }

    action = _sanitize(
        parsed, admitted, elements, field_bindings, history=history,
        crawl_hints=crawl_hints,
    )
    action["task"] = admitted
    action["provider"] = provider
    if force_screenshot:
        action["force_vision_retry"] = True
    print(
        "[navi-agent] plan_provider",
        {
            "provider": provider,
            "force_screenshot": bool(force_screenshot),
        },
    )
    print(
        "[navi-agent] plan",
        {
            "site": admitted.get("target_site"),
            "task": admitted.get("task_description"),
            "provider": provider,
            "type": action.get("type"),
            "ref": action.get("ref"),
            "why": (action.get("why") or "")[:120],
            "has_text": bool(action.get("text")),
            "has_value": bool(action.get("value")),
            "elements": len(elements),
            "force_vision_retry": bool(force_screenshot),
        },
    )
    return action
