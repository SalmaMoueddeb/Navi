"""
Searching a site by its URL instead of by operating its search box.

WHY. A search costs three actions — find the field, type, submit — and the
`step_log` timestamps from a fnac.com session put 13 to 34 seconds between the
plan request and the action, because that is how long the planner's model call
takes. The site re-renders inside that window, every `data-navi-ref` stamp goes
with it, and each of the three actions fails in its own way:

    type ref=7   -> ref_not_found
    click ref=11 -> no_effect
    click ref=9  -> timeout

`https://www.fnac.com/SearchResult/ResultList.aspx?Search=PC+gamer` is ONE
action. There is no field to find, no ref to go stale, and no window in which
the page can move underneath the agent.

THE PART THAT IS NOT ABOUT RELIABILITY. What goes into that query string is sent
to a real site under the user's own session. It has to be a value the user
actually said — the same provenance rule `agentGuards.checkAction` applies to
typing. So the model never composes the URL: it asks for the search template by
name, and `build_search_url` does the substitution here, with encoding, from
`parameters`. A model that built the string itself could put anything in it.

A TABLE FIRST, DISCOVERY SECOND. The table needs no network and no API key, so
the feature exists on a plane and on a deployment with no Firecrawl credit. See
`crawl_hints.py` for the discovery path used on a host that is not in it.
"""

from __future__ import annotations

import re
from typing import Any, Optional
from urllib.parse import quote, quote_plus, urlparse

# The hole every template carries, exactly once.
QUERY_HOLE = "{query}"

# Hosts stored bare and lower-case — `template_for` normalises the lookup.
#
# Verified by hand against the live sites. A wrong entry here is worse than a
# missing one: a missing entry falls back to operating the search box, a wrong
# one navigates the user somewhere they did not ask to go.
SEARCH_URL_TEMPLATES: dict[str, str] = {
    "fnac.com": "https://www.fnac.com/SearchResult/ResultList.aspx?Search={query}",
    "boulanger.com": "https://www.boulanger.com/resultats?tr={query}",
    "darty.com": "https://www.darty.com/nav/recherche?text={query}",
    "cdiscount.com": "https://www.cdiscount.com/search/10/{query}.html",
    "amazon.fr": "https://www.amazon.fr/s?k={query}",
    "leboncoin.fr": "https://www.leboncoin.fr/recherche?text={query}",
    "decathlon.fr": "https://www.decathlon.fr/search?Ntt={query}",
    "leroymerlin.fr": "https://www.leroymerlin.fr/recherche?query={query}",
    "fr.wikipedia.org": "https://fr.wikipedia.org/w/index.php?search={query}",
    "en.wikipedia.org": "https://en.wikipedia.org/w/index.php?search={query}",
    "service-public.fr": "https://www.service-public.fr/particuliers/recherche?keyword={query}",
    "mytek.tn": "https://www.mytek.tn/catalogsearch/result/?q={query}",
}

# Query-string names that mean "this is the search term". Ordered by how
# commonly they appear, because a URL may carry several parameters and the
# first match wins.
_SEARCH_PARAMS = ("q", "query", "search", "k", "text", "recherche", "keyword", "ntt", "tr")

# Path fragments that mark a search endpoint even without a query parameter.
_SEARCH_PATHS = re.compile(r"/(search|recherche|resultats|results|catalogsearch)", re.IGNORECASE)


def hostname_of(url: str) -> str:
    """Bare lower-case host, `www.` removed. '' when unreadable."""
    text = str(url or "").strip().rstrip(".")
    if not text:
        return ""
    try:
        parsed = urlparse(text if "://" in text else f"https://{text}")
    except ValueError:
        return ""
    host = (parsed.hostname or "").lower().rstrip(".")
    return host.removeprefix("www.")


def template_for(host: Any) -> Optional[str]:
    """
    This host's search template, or None.

    Accepts a bare host or a full URL — callers have both: Agent 5 supplies
    `target_site`, the snapshot supplies a page URL.
    """
    key = hostname_of(host)
    if not key:
        return None
    return SEARCH_URL_TEMPLATES.get(key)


def build_search_url(template: Any, query: Any) -> Optional[str]:
    """
    Put `query` into `template`, encoded for where it lands.

    ENCODING IS THE SECURITY PROPERTY, not a formatting detail. A raw
    `gamer&admin=1` in a query string adds a parameter to somebody else's site
    under the user's session; a raw `../../admin` in a path escapes it. Both are
    ordinary things for a person to say out loud.

    Returns None rather than a half-built URL: an empty query is a blank results
    page and a wasted step, and a template with no hole would send every user to
    the same place.
    """
    if not isinstance(template, str) or template.count(QUERY_HOLE) != 1:
        return None

    text = str(query or "").strip()
    if not text:
        return None

    head, tail = template.split(QUERY_HOLE, 1)
    # In a query string a space is `+`; in a path it is `%20` and `/` must not
    # survive. Which half of the template the hole sits in decides that.
    in_query = "?" in head
    encoded = quote_plus(text) if in_query else quote(text, safe="")
    return f"{head}{encoded}{tail}"


def search_url_for(host: Any, query: Any) -> Optional[str]:
    """The one call the planner path needs: host + term -> URL, or None."""
    return build_search_url(template_for(host), query)


def template_from_urls(urls: Any, host: Any) -> Optional[str]:
    """
    Read a search template out of a site map.

    Used for a host the table does not know — `crawl_hints` feeds it the URLs
    Firecrawl's `/map` returned. Pure, so it is exercised with fixed lists and
    never touches the network.

    ONLY SAME-HOST URLS. A site map routinely contains outbound links, and a
    template pointing off-site would carry the user away from the site they
    asked for — the one thing `navigate` is bounded against.
    """
    want = hostname_of(host)
    if not want or not isinstance(urls, (list, tuple)):
        return None

    for item in urls:
        if not isinstance(item, str) or not item.strip():
            continue
        try:
            parsed = urlparse(item.strip())
        except ValueError:
            continue
        if not parsed.scheme.startswith("http"):
            continue
        if hostname_of(item) != want:
            continue

        query = parsed.query or ""
        if query:
            for pair in query.split("&"):
                name, _, value = pair.partition("=")
                if not value or name.lower() not in _SEARCH_PARAMS:
                    continue
                # Rebuild with the hole where the term was, keeping the rest of
                # the query string as the site wrote it.
                rebuilt = []
                for other in query.split("&"):
                    other_name = other.partition("=")[0]
                    if other_name == name:
                        rebuilt.append(f"{name}={QUERY_HOLE}")
                    else:
                        rebuilt.append(other)
                base = item.split("?", 1)[0]
                return f"{base}?{'&'.join(rebuilt)}"

        # A path-shaped search with no parameter is possible, but appending a
        # term to it is a guess about the site's routing. Not worth a wrong
        # navigation — leave it to the search box.
        if _SEARCH_PATHS.search(parsed.path or ""):
            continue

    return None
