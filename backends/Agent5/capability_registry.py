"""
Small, deliberately simple feasibility gate.

This is NOT meant to know whether Agent 8 can actually automate a task on a
given site -- that's determined later, downstream. This module only answers
the narrower question Agent 5 needs: "is this even worth attempting?"

Extend KNOWN_TASK_TYPES with your team's real supported task categories as
you build them out.
"""

import re
import socket
import os
import unicodedata
import urllib.parse

try:
    import requests
except ImportError:  # pragma: no cover - handled gracefully at call time
    requests = None

KNOWN_TASK_TYPES = {
    "buy_train_ticket",
    "buy_plane_ticket",
    "buy_backpack",
    "buy_product",
    "book_hotel",
    "order_food",
    "search_general",
    # Directories and appointment sites. The list above is entirely retail,
    # travel and food, so asking a medical directory like med.tn to find a
    # dentist produced `search_professional` — a reasonable answer that no guard
    # recognised, and the task was refused as unsupported. Anything the model
    # can plausibly name has to exist here or it cannot be acted on.
    "search_professional",
    "book_appointment",
    # Taught explicitly by Agent 5's own SYSTEM_PROMPT ("is site-x.com
    # trustworthy?" -> check_brand_reviews, status feasible) and refused by every
    # guard, because it was never added here. The prompt and this list are one
    # vocabulary; RESULT_PARAMETERS_SCHEMA now derives the model's enum from it
    # so they cannot drift again.
    "check_brand_reviews",
}

# MIRRORED IN apps/mobile/services/calculations/agentGuards.js. Duplicated on
# purpose — the device must be able to refuse a task without asking a server
# what is allowed — so the two lists have to be changed together.

# Illustrative only -- a real registry would be much larger, or backed by an
# actual lookup service. Maps a name someone might say to the site's domain.
KNOWN_SITE_ALIASES = {
    "sncf": "sncf-connect.com",
    "amazon": "amazon.com",
    "decathlon": "decathlon.com",
    "boulanger": "boulanger.com",
    # Product-relevant FR/TN shops already exercised in mobile/agent flows.
    # Keep short tokens (≥4) so fuzzy correction does not over-match.
    "mytek": "mytek.tn",
}

# ---------------------------------------------------------------------------
# Task categories -- lightweight grounding used to make proposed_options
# context-aware instead of generic. Each category maps to:
#   - a few trigger keywords (cheap local detection, same "best-effort hint"
#     philosophy as the rest of this module -- not full NLU)
#   - a canonical task_description name (kept consistent with KNOWN_TASK_TYPES
#     where one already exists, so downstream matching stays reliable)
#   - 2-3 concrete, category-appropriate proposed_options, instead of the same
#     generic "a well-known store / a specialty store" for every request.
# Extend this table as the team identifies more real task categories -- same
# spirit as KNOWN_TASK_TYPES/KNOWN_SITE_ALIASES above.
# ---------------------------------------------------------------------------
# BILINGUAL KEYWORDS, FRENCH OPTIONS.
#
# These lists were English-only, so `detect_task_category("je veux un sac à
# dos")` returned None and every French request fell through to GENERIC_OPTIONS
# -- meaning the "context-aware options" the SYSTEM_PROMPT describes at length
# effectively never fired for the users this product is built for.
#
# Keywords are matched against text lowercased AND stripped of accents (see
# agent5._normalize), so every French keyword here is written WITHOUT accents:
# an accented keyword would only match users who typed the accent. The options
# are what the user reads, so those keep their accents.
TASK_CATEGORIES = {
    "backpack_or_bag": {
        "keywords": [
            "backpack", "bag", "rucksack", "suitcase", "luggage",
            "sac a dos", "sac", "sacoche", "valise", "bagage", "cartable",
        ],
        "task_description": "buy_backpack",
        "options": ["Decathlon (sport et plein air)", "Amazon (le plus grand choix)", "une marque précise que vous avez en tête"],
    },
    "hotel": {
        "keywords": [
            "hotel", "accommodation", "place to stay", "room for the night",
            "hebergement", "chambre", "logement", "ou dormir", "nuit d'hotel",
            "gite", "auberge",
        ],
        "task_description": "book_hotel",
        "options": ["Booking.com", "une chaîne d'hôtels précise", "plutôt une location de type Airbnb"],
    },
    "flight": {
        "keywords": [
            "flight", "plane ticket", "airline", "fly to", "fly from",
            "vol", "avion", "billet d'avion", "compagnie aerienne", "voler",
            "aeroport",
        ],
        "task_description": "buy_plane_ticket",
        "options": ["une compagnie aérienne précise", "un comparateur de vols", "le moins cher, peu importe la compagnie"],
    },
    "train": {
        "keywords": [
            "train", "rail", "sncf", "tgv", "billet de train", "gare",
            "ferroviaire",
        ],
        "task_description": "buy_train_ticket",
        "options": ["SNCF Connect", "un opérateur régional", "le moins cher, peu importe l'opérateur"],
    },
    "food": {
        "keywords": [
            "food", "restaurant", "meal", "dinner", "lunch", "takeaway", "takeout",
            "manger", "repas", "diner", "dejeuner", "livraison", "a emporter",
            "commander a manger", "pizza", "sushi",
        ],
        "task_description": "order_food",
        "options": ["une application de livraison", "un restaurant précis que vous avez en tête", "à emporter plutôt qu'en livraison"],
    },
    "electronics": {
        "keywords": [
            "aspirateur", "electromenager", "television", "televiseur", "ordinateur",
            "ordi", "smartphone", "machine a laver", "frigo", "refrigerateur",
            "boulanger", "high tech", "hifi", "casque audio", "console",
            "electronics", "appliance", "vacuum",
        ],
        "task_description": "buy_product",
        "options": [
            "Boulanger",
            "Amazon (le plus grand choix)",
            "une marque précise que vous avez en tête",
        ],
    },
}

# Fallback used only when the request is a generic purchase/booking with no
# recognizable category -- kept intentionally short and non-committal, but
# this should be the exception, not the default, once a category matches.
GENERIC_OPTIONS = [
    "une grande enseigne généraliste",
    "une boutique spécialisée",
    "dites-moi une marque précise",
]


def _normalize(text: str) -> str:
    """
    Lowercase and strip accents, for keyword matching only.

    Mirrors `agent5._normalize`. Kept here as well rather than imported, because
    `capability_registry` is deliberately importable on its own — `browser_planner`
    puts Agent5/ on sys.path just to read KNOWN_TASK_TYPES from it, and pulling in
    agent5.py for a four-line helper would drag the whole agent along with it.
    """
    decomposed = unicodedata.normalize("NFD", text or "")
    stripped = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    return stripped.lower()


def detect_task_category(text: str):
    """Cheap keyword match against TASK_CATEGORIES. Returns the category key,
    or None if nothing matched -- callers should fall back to GENERIC_OPTIONS
    in that case rather than guessing further.

    Accent-insensitive: "sac à dos" and "sac a dos" are the same request, and
    the keyword lists are written unaccented so both reach the same category."""
    lower = _normalize(text)
    for category, info in TASK_CATEGORIES.items():
        if any(kw in lower for kw in info["keywords"]):
            return category
    return None


def suggest_options_for_category(category):
    """2-3 concrete, category-appropriate options, or the generic fallback
    if the category is unknown/None. Deliberately short (see SYSTEM_PROMPT /
    DESIGN.md: this is a nudge toward a decision, not a comparison table)."""
    if category and category in TASK_CATEGORIES:
        return list(TASK_CATEGORIES[category]["options"])
    return list(GENERIC_OPTIONS)


def task_description_for_category(category):
    if category and category in TASK_CATEGORIES:
        return TASK_CATEGORIES[category]["task_description"]
    return None


def find_known_site_alias(text: str):
    """Word-boundary match against KNOWN_SITE_ALIASES so short alias names
    (e.g. "sncf") don't accidentally match as a substring of an unrelated
    word. Returns the earliest match in the text (not dict order), so if a
    message happens to mention two aliases, the one the user actually wrote
    first wins."""
    lower = text.lower()
    best_domain, best_pos = None, None
    for name, domain in KNOWN_SITE_ALIASES.items():
        match = re.search(rf"\b{re.escape(name)}\b", lower)
        if match and (best_pos is None or match.start() < best_pos):
            best_domain, best_pos = domain, match.start()
    return best_domain


def looks_like_domain(text: str) -> bool:
    text = text.strip()
    return "." in text and " " not in text and len(text) < 100


def site_exists(domain: str, timeout: float = 2.0) -> bool:
    """
    Best-effort DNS check. Requires real internet access in the environment
    this runs in (it will not resolve anything from a sandboxed/offline box).

    Returns False on any failure -- treat False as "could not confirm" rather
    than "definitely fake" if you're not confident the environment has
    reliable network access.
    """
    cleaned = domain.replace("https://", "").replace("http://", "").split("/")[0]
    try:
        socket.setdefaulttimeout(timeout)
        socket.gethostbyname(cleaned)
        return True
    except Exception:
        return False


def looks_like_possible_typosquat(domain: str) -> bool:
    """Best-effort heuristic, not a security scanner: flags a domain that
    contains a known brand name but isn't the real registered domain for it
    (e.g. "amazon-secure-login123.com"). A domain can pass DNS resolution
    and still be untrustworthy -- scammers register real, resolvable
    domains -- so this is a soft "look closer" signal fed alongside
    site_exists, not a replacement for it."""
    cleaned = domain.lower().replace("https://", "").replace("http://", "").split("/")[0]
    if cleaned.startswith("www."):
        cleaned = cleaned[4:]
    for name, real_domain in KNOWN_SITE_ALIASES.items():
        if cleaned == real_domain or cleaned.endswith("." + real_domain):
            return False
        if name in cleaned and cleaned != real_domain:
            return True
    return False


def _strip_accents(text: str) -> str:
    decomposed = unicodedata.normalize("NFD", text or "")
    return "".join(c for c in decomposed if unicodedata.category(c) != "Mn")


def _normalize_host(raw: str) -> str:
    cleaned = str(raw or "").strip().lower()
    cleaned = cleaned.replace("https://", "").replace("http://", "")
    cleaned = cleaned.split("/")[0].split("?")[0].split("#")[0]
    if cleaned.startswith("www."):
        cleaned = cleaned[4:]
    return cleaned


def _hostname_label(host: str) -> str:
    host = _normalize_host(host)
    if not host:
        return ""
    return host.split(".")[0]


def _levenshtein(a: str, b: str) -> int:
    """Edit distance with early bail-out when |len| already exceeds 2."""
    if a == b:
        return 0
    if not a:
        return len(b)
    if not b:
        return len(a)
    if abs(len(a) - len(b)) > 2:
        return 99
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(
                min(
                    cur[j - 1] + 1,
                    prev[j] + 1,
                    prev[j - 1] + (0 if ca == cb else 1),
                )
            )
        prev = cur
    return prev[-1]


def suggest_site_correction(raw: str):
    """
    Suggest a canonical known site when the user mistyped / mis-said a brand.

    Returns None when no correction is needed or none is safe.
    Returns a dict:
      {
        "original": str,          # what we corrected from (label or host)
        "corrected": str|None,    # unique canonical domain
        "ambiguous": bool,
        "candidates": [domain, ...]
      }

    Never invents domains outside KNOWN_SITE_ALIASES. Never returns a
    typosquat host as the correction target. Phishing lookalikes like
    amazon-secure-login.com produce None so admit/refuse still blocks them.
    """
    if raw is None:
        return None
    raw_s = str(raw).strip()
    if not raw_s:
        return None

    host = _normalize_host(raw_s)
    if not host:
        return None

    norm_host = _strip_accents(host)
    label = _strip_accents(_hostname_label(host))
    bare = _strip_accents(raw_s.lower().strip())

    # Exact alias name or exact canonical domain — nothing to fix.
    for name, domain in KNOWN_SITE_ALIASES.items():
        n = _strip_accents(name)
        d_label = _strip_accents(_hostname_label(domain))
        if norm_host == domain or bare == n or label == n or label == d_label:
            return None

    scored: list[tuple[int, str]] = []
    for name, domain in KNOWN_SITE_ALIASES.items():
        n = _strip_accents(name)
        if len(n) < 4:
            continue
        max_dist = 1 if len(n) <= 5 else 2
        d_label = _strip_accents(_hostname_label(domain))
        dist = min(
            _levenshtein(label, n),
            _levenshtein(label, d_label),
            _levenshtein(bare, n),
            _levenshtein(norm_host, domain),
        )
        if 0 < dist <= max_dist:
            scored.append((dist, domain))

    if not scored:
        return None

    scored.sort(key=lambda item: (item[0], item[1]))
    best_dist = scored[0][0]
    domains: list[str] = []
    seen = set()
    for dist, domain in scored:
        if dist != best_dist:
            break
        if domain in seen:
            continue
        # Never propose a typosquat as the destination.
        if looks_like_possible_typosquat(domain):
            continue
        seen.add(domain)
        domains.append(domain)

    if not domains:
        return None

    original = label if "." not in norm_host else host
    if len(domains) > 1:
        return {
            "original": original,
            "corrected": None,
            "ambiguous": True,
            "candidates": domains,
        }

    return {
        "original": original,
        "corrected": domains[0],
        "ambiguous": False,
        "candidates": domains,
    }


def check_feasibility(intent_type: str, target_site, task_description) -> dict:
    """
    Returns a small context dict. This is fed into the LLM prompt as extra
    grounding, and is also what the offline stub agent acts on directly.
    """
    result = {
        "site_checked": None,
        "site_exists": None,
        "task_recognized": None,
        "possible_typosquat": None,
    }
    if target_site:
        result["site_checked"] = target_site
        result["site_exists"] = site_exists(target_site)
        result["possible_typosquat"] = looks_like_possible_typosquat(target_site)
    if task_description:
        result["task_recognized"] = task_description in KNOWN_TASK_TYPES
    return result


# ---------------------------------------------------------------------------
# Live search fallback -- widens site resolution beyond KNOWN_SITE_ALIASES
# without having to hardcode every brand by hand. The static dict stays as
# the fast, free, zero-latency first path for the handful of sites you know
# you'll see often; this fallback only fires when that dict misses, and only
# if a provider is actually configured (SEARCH_API_KEY unset => no-op, never
# raises). Pluggable so the team can point it at whichever provider they
# already have a contract with -- no code change needed, just .env.
#
# .env variables used:
#   SEARCH_API_PROVIDER = "serper" | "bing" | "google_cse"   (default: unset -> disabled)
#   SEARCH_API_KEY       = provider API key
#   SEARCH_ENGINE_ID      = only needed for google_cse (the "cx" param)
# ---------------------------------------------------------------------------

SEARCH_API_PROVIDER = os.environ.get("SEARCH_API_PROVIDER", "").strip().lower()
SEARCH_API_KEY = os.environ.get("SEARCH_API_KEY", "").strip()
SEARCH_ENGINE_ID = os.environ.get("SEARCH_ENGINE_ID", "").strip()
SEARCH_API_TIMEOUT_SECONDS = 5


def search_api_configured() -> bool:
    if not SEARCH_API_PROVIDER or not SEARCH_API_KEY or requests is None:
        return False
    if SEARCH_API_PROVIDER == "google_cse" and not SEARCH_ENGINE_ID:
        return False
    return SEARCH_API_PROVIDER in ("serper", "bing", "google_cse")


def search_web(query: str, num_results: int = 5):
    """
    Dispatches to whichever provider is configured. Returns a list of
    {"title": str, "link": str, "snippet": str} dicts, or [] on any failure
    (missing/invalid key, network error, timeout, unrecognized provider,
    non-2xx response) -- callers should treat [] as "couldn't search right
    now", never crash the agent over a flaky search API.
    """
    if not search_api_configured():
        return []
    try:
        if SEARCH_API_PROVIDER == "serper":
            resp = requests.post(
                "https://google.serper.dev/search",
                headers={"X-API-KEY": SEARCH_API_KEY, "Content-Type": "application/json"},
                json={"q": query, "num": num_results},
                timeout=SEARCH_API_TIMEOUT_SECONDS,
            )
            resp.raise_for_status()
            data = resp.json()
            return [
                {"title": r.get("title", ""), "link": r.get("link", ""), "snippet": r.get("snippet", "")}
                for r in data.get("organic", [])[:num_results]
            ]

        if SEARCH_API_PROVIDER == "bing":
            resp = requests.get(
                "https://api.bing.microsoft.com/v7.0/search",
                headers={"Ocp-Apim-Subscription-Key": SEARCH_API_KEY},
                params={"q": query, "count": num_results},
                timeout=SEARCH_API_TIMEOUT_SECONDS,
            )
            resp.raise_for_status()
            data = resp.json()
            return [
                {"title": r.get("name", ""), "link": r.get("url", ""), "snippet": r.get("snippet", "")}
                for r in data.get("webPages", {}).get("value", [])[:num_results]
            ]

        if SEARCH_API_PROVIDER == "google_cse":
            resp = requests.get(
                "https://www.googleapis.com/customsearch/v1",
                params={"key": SEARCH_API_KEY, "cx": SEARCH_ENGINE_ID, "q": query, "num": num_results},
                timeout=SEARCH_API_TIMEOUT_SECONDS,
            )
            resp.raise_for_status()
            data = resp.json()
            return [
                {"title": r.get("title", ""), "link": r.get("link", ""), "snippet": r.get("snippet", "")}
                for r in data.get("items", [])[:num_results]
            ]
    except Exception:
        # Network hiccup, bad key, rate limit, malformed response... any of
        # these should degrade to "no results", not take the agent down.
        return []
    return []


def _domain_from_url(url: str):
    try:
        netloc = urllib.parse.urlparse(url).netloc
        return netloc[4:] if netloc.startswith("www.") else netloc
    except Exception:
        return None


def resolve_site_via_search(query_text: str):
    """
    Widened resolution: asks the configured search API for the likely
    official site for query_text, instead of only ever knowing what's in
    KNOWN_SITE_ALIASES. Returns (domain, raw_results) -- domain is None if
    search is unavailable/unconfigured or returned nothing usable.

    This deliberately stops at "here's a plausible domain" -- it does not
    try to rank/compare multiple candidate sites for a task (that remains
    Agent 6's job per DESIGN.md). It only widens what Agent 5's feasibility
    gate can resolve on its own instead of being capped by a hardcoded dict.
    """
    results = search_web(f"{query_text} official website")
    for r in results:
        domain = _domain_from_url(r.get("link", ""))
        if domain and looks_like_domain(domain):
            return domain, results
    return None, results


def resolve_site_alias(text: str):
    """
    Combined resolution used by agent5.py: fast static dict first (free,
    zero-latency, curated), falling back to a live search only when that
    misses and a provider is configured. Returns a dict so callers/logs can
    tell which path produced the answer -- useful for exactly the kind of
    manual review DESIGN.md recommends for feasibility-gate cases.
    """
    static_hit = find_known_site_alias(text)
    if static_hit:
        return {"domain": static_hit, "source": "static_alias", "search_results": []}

    if search_api_configured():
        domain, results = resolve_site_via_search(text)
        if domain:
            return {"domain": domain, "source": "search_api", "search_results": results}

    return {"domain": None, "source": None, "search_results": []}


def search_recommendations(query_text: str, kind: str = "site"):
    """
    Wider-purpose search helper used when Agent 5 needs to actively propose
    a real candidate site to the user -- not just resolve a named alias.

    kind="site": find the likely official/best-fit site for a need (e.g.
      "buy a hiking backpack", "book a train Paris to Lyon").
    kind="reviews": find real feedback/reputation info about a brand or
      site the user asked about (e.g. "is site-x.com reliable?").

    Returns a de-duplicated list of {"domain", "title", "snippet"} dicts,
    ordered as returned by the search API (best-effort relevance -- this
    does not re-rank), or [] if no provider is configured or nothing
    usable came back. Never raises.
    """
    if kind == "reviews":
        query = f"{query_text} avis reviews reputation"
    else:
        query = f"{query_text} official website"

    results = search_web(query, num_results=5)
    candidates = []
    seen = set()
    for r in results:
        domain = _domain_from_url(r.get("link", ""))
        if domain and domain not in seen and looks_like_domain(domain):
            seen.add(domain)
            candidates.append({"domain": domain, "title": r.get("title", ""), "snippet": r.get("snippet", "")})
    return candidates
