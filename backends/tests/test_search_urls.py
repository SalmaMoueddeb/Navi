"""
Searching by URL instead of by typing — and the provenance rule that guards it.

WHY THIS EXISTS. On fnac.com a search costs three actions: find the box, type,
click submit. Each is separated by a 13-34 second planner round trip (the
`step_log` timestamps say so), and the site re-renders in that window, so every
`data-navi-ref` stamp dies between the plan and the act. The session log is the
consequence, three times over:

    type ref=7  -> ref_not_found
    click ref=11 -> no_effect
    click ref=9  -> timeout

`https://www.fnac.com/SearchResult/ResultList.aspx?Search=PC+gamer` is one
action. No box, no ref, no window in which anything can go stale.

THE RULE THAT MATTERS MOST HERE IS NOT CORRECTNESS, IT IS PROVENANCE. What ends
up in that URL is sent to a real website under the user's own session. It must
be a value the user actually said — the same rule `agentGuards.checkAction`
enforces for typing, for the same reason. A model that composes the URL itself
could put anything in the query string, so the model never composes it: it asks
for the template, and the substitution happens here.
"""

import os
import sys

BACKENDS_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BACKENDS_DIR)

import pytest  # noqa: E402

import search_urls  # noqa: E402


# --- the table --------------------------------------------------------------


def test_the_site_from_the_logs_is_covered():
    template = search_urls.template_for("fnac.com")
    assert template
    assert "{query}" in template


def test_www_and_case_do_not_matter():
    """A host arrives from a URL bar, a task, or Agent 5 — all shapes differ."""
    base = search_urls.template_for("fnac.com")
    for host in ("www.fnac.com", "WWW.Fnac.COM", "fnac.com.", "  fnac.com  "):
        assert search_urls.template_for(host) == base, host


def test_a_full_url_resolves_to_its_host():
    assert search_urls.template_for("https://www.fnac.com/somepage") == search_urls.template_for(
        "fnac.com"
    )


def test_an_unknown_host_yields_nothing_rather_than_a_guess():
    # Guessing `?q=` would navigate the user to a 404 on most sites.
    for host in ("unknown-shop.example", "", None, "   "):
        assert search_urls.template_for(host) is None, host


def test_every_template_in_the_table_is_well_formed():
    # A template missing its hole would send every user to the same page; one
    # with two holes would substitute twice and corrupt the query.
    for host, template in search_urls.SEARCH_URL_TEMPLATES.items():
        assert template.startswith("https://"), host
        assert template.count("{query}") == 1, host
        assert host == host.lower().strip(), f"{host} is not normalised"
        assert not host.startswith("www."), f"{host} should be stored bare"


# --- building the URL -------------------------------------------------------


def test_the_query_is_encoded_for_a_query_string():
    url = search_urls.build_search_url("https://x.test/s?q={query}", "PC gamer")
    assert url == "https://x.test/s?q=PC+gamer"


def test_accents_and_separators_survive_encoding():
    url = search_urls.build_search_url("https://x.test/s?q={query}", "café & thé")
    assert " " not in url
    assert "&" not in url.split("?q=", 1)[1].replace("%26", "")
    assert "caf%C3%A9" in url


def test_a_query_cannot_smuggle_extra_parameters():
    """
    THE INJECTION THIS CLOSES. `PC gamer&admin=1` unencoded would add a
    parameter to someone else's site under the user's session.
    """
    url = search_urls.build_search_url("https://x.test/s?q={query}", "gamer&admin=1")
    assert "&admin=1" not in url
    assert url.count("&") == 0


def test_a_query_cannot_escape_the_path():
    url = search_urls.build_search_url("https://x.test/search/{query}", "../../admin")
    assert "../" not in url


def test_substitution_happens_once_even_if_the_query_looks_like_a_hole():
    # A user searching for the literal text "{query}" must not recurse.
    url = search_urls.build_search_url("https://x.test/s?q={query}", "{query}")
    assert url == "https://x.test/s?q=%7Bquery%7D"


def test_an_empty_query_is_refused_rather_than_navigated():
    # Navigating to an empty search is a blank results page and a wasted step.
    for empty in ("", "   ", None):
        assert search_urls.build_search_url("https://x.test/s?q={query}", empty) is None, empty


def test_a_template_without_a_hole_is_refused():
    assert search_urls.build_search_url("https://x.test/s", "PC gamer") is None
    assert search_urls.build_search_url(None, "PC gamer") is None


# --- the one-call path the planner uses -------------------------------------


def test_search_url_for_goes_from_host_and_query_to_a_url():
    url = search_urls.search_url_for("www.fnac.com", "PC gamer")
    assert url
    assert url.startswith("https://")
    assert "PC+gamer" in url


def test_search_url_for_is_silent_on_an_unknown_host():
    assert search_urls.search_url_for("unknown-shop.example", "PC gamer") is None


def test_the_built_url_stays_on_the_host_it_was_asked_about():
    """
    The planner's same-site rule depends on this. A template that pointed
    elsewhere would carry the user off the site they asked for.
    """
    for host in search_urls.SEARCH_URL_TEMPLATES:
        url = search_urls.search_url_for(host, "test")
        assert url, host
        assert search_urls.hostname_of(url) == host, f"{host} -> {url}"


# --- discovering one from a site map ----------------------------------------


def test_a_search_url_in_a_site_map_becomes_a_template():
    """No network: these are the URLs Firecrawl's /map returns, as data."""
    found = search_urls.template_from_urls(
        [
            "https://www.mytek.tn/",
            "https://www.mytek.tn/informatique.html",
            "https://www.mytek.tn/catalogsearch/result/?q=ordinateur",
        ],
        host="mytek.tn",
    )
    assert found == "https://www.mytek.tn/catalogsearch/result/?q={query}"


def test_the_common_query_parameter_names_are_recognised():
    for param in ("q", "search", "Search", "k", "query", "recherche"):
        found = search_urls.template_from_urls(
            [f"https://x.test/find?{param}=shoes"], host="x.test"
        )
        assert found == f"https://x.test/find?{param}={{query}}", param


def test_a_map_with_no_search_url_yields_nothing():
    found = search_urls.template_from_urls(
        ["https://x.test/", "https://x.test/about", "https://x.test/contact"], host="x.test"
    )
    assert found is None


def test_a_search_url_on_another_host_is_ignored():
    # A map can contain outbound links; a template must never point off-site.
    found = search_urls.template_from_urls(
        ["https://tracker.example/s?q=x"], host="x.test"
    )
    assert found is None


def test_discovery_tolerates_junk():
    for junk in (None, "not a list", [None, 42, "", "://broken"]):
        assert search_urls.template_from_urls(junk, host="x.test") is None, junk


@pytest.mark.parametrize("host", ["", None])
def test_discovery_needs_a_host(host):
    assert search_urls.template_from_urls(["https://x.test/s?q=a"], host=host) is None
