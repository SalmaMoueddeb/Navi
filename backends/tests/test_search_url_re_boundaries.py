"""
`SEARCH_URL_RE` must not fire on a page whose path merely contains the same
letters as a results page.

THE FALSE POSITIVE. `/nos-resultats-sportifs` and `/centre-de-recherche-emploi`
are ordinary pages on ordinary sites — a sports results page, a job-search
landing page — with no query string and nothing to do with a search the agent
ran. An unanchored substring match on `/recherche` and `/resultat` read both as
"the search already happened", which fed `_search_already_ran` a false
positive and could stop the planner from ever offering the search-URL shortcut
on that site.
"""

import os
import sys

BACKENDS_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BACKENDS_DIR)

import browser_planner  # noqa: E402


def test_a_results_shaped_page_still_matches():
    assert browser_planner.SEARCH_URL_RE.search("https://example.com/resultats")
    assert browser_planner.SEARCH_URL_RE.search("https://example.com/resultat/42")
    assert browser_planner.SEARCH_URL_RE.search("https://example.com/search")
    assert browser_planner.SEARCH_URL_RE.search("https://example.com/search?q=x")
    assert browser_planner.SEARCH_URL_RE.search("https://example.com/recherche/produit")


def test_a_query_string_still_matches_regardless_of_path():
    assert browser_planner.SEARCH_URL_RE.search("https://example.com/x?q=pc+gamer")
    assert browser_planner.SEARCH_URL_RE.search("https://example.com/x?query=pc")
    assert browser_planner.SEARCH_URL_RE.search("https://example.com/x?recherche=pc")


def test_an_unrelated_page_that_merely_contains_the_letters_does_not_match():
    assert not browser_planner.SEARCH_URL_RE.search(
        "https://example.com/nos-resultats-sportifs"
    )
    assert not browser_planner.SEARCH_URL_RE.search(
        "https://example.com/centre-de-recherche-emploi"
    )


def test_search_already_ran_is_not_fooled_by_the_false_positive():
    # Isolate the URL-shape signal: empty history so the second (history-based)
    # signal in `_search_already_ran` cannot also return True.
    page = {"url": "https://example.com/nos-resultats-sportifs"}
    assert browser_planner._search_already_ran([], page) is False


def test_search_already_ran_still_true_on_a_real_results_page():
    page = {"url": "https://example.com/resultats?q=pc+gamer"}
    assert browser_planner._search_already_ran([], page) is True
