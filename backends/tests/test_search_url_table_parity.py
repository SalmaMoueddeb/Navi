"""
Two tables, one truth: `backends/search_urls.py` and
`apps/mobile/services/calculations/shoppingHeuristics.js` each keep their own
copy of "which sites have a known search URL template", because the Python
side plans the `<search_url>` navigate action and the JS side scores results
pages and sort controls on-device — neither can import the other's language.

Decision made with the user: keep both files rather than merge them into one
(a merge would need a codegen step or a runtime bridge neither side wants).
Instead, this test fails the moment they diverge — a host added, removed, or
re-templated on one side and not the other stops being a silent drift and
becomes a red test the next person has to explain.

THE PARSE. `pytest` cannot `require()` the JS module, and Metro cannot import
the Python one, so this reads the JS file as text and regex-extracts the
object literal — the same technique used to keep `readerExtract`'s injected
scripts honest elsewhere in this suite. It is intentionally naive: a table
that looks like `'host': 'template',` is all `SEARCH_URL_TEMPLATES` has ever
needed to be.
"""

import os
import re
import sys

BACKENDS_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKENDS_DIR not in sys.path:
    sys.path.insert(0, BACKENDS_DIR)

REPO_ROOT = os.path.dirname(BACKENDS_DIR)
CALCULATIONS_DIR = os.path.join(REPO_ROOT, "apps", "mobile", "services", "calculations")
JS_PATH = os.path.join(CALCULATIONS_DIR, "shoppingHeuristics.js")
SITE_SWITCH_PATH = os.path.join(CALCULATIONS_DIR, "siteSwitchIntent.js")

import search_urls  # noqa: E402

_TABLE_BLOCK_RE = re.compile(
    r"const\s+SEARCH_URL_TEMPLATES\s*=\s*\{(.*?)\};", re.DOTALL
)
_ENTRY_RE = re.compile(r"'([^']+)'\s*:\s*'([^']+)'")
_ALIAS_BLOCK_RE = re.compile(r"const\s+SITE_ALIASES\s*=\s*\{(.*?)\};", re.DOTALL)
_ALIAS_ENTRY_RE = re.compile(r"(\w+)\s*:\s*'([^']+)'")


def _js_templates() -> dict[str, str]:
    with open(JS_PATH, "r", encoding="utf-8") as fh:
        source = fh.read()
    block = _TABLE_BLOCK_RE.search(source)
    assert block, "SEARCH_URL_TEMPLATES not found in shoppingHeuristics.js — did it move or get renamed?"
    return dict(_ENTRY_RE.findall(block.group(1)))


def _js_site_aliases() -> dict[str, str]:
    with open(SITE_SWITCH_PATH, "r", encoding="utf-8") as fh:
        source = fh.read()
    block = _ALIAS_BLOCK_RE.search(source)
    assert block, "SITE_ALIASES not found in siteSwitchIntent.js — did it move or get renamed?"
    return dict(_ALIAS_ENTRY_RE.findall(block.group(1)))


def test_the_js_table_was_actually_found_and_is_not_empty():
    """A regex that silently matched nothing would make every other test in
    this file vacuously pass."""
    templates = _js_templates()
    assert len(templates) >= 10, templates


def test_the_two_tables_have_the_same_hosts():
    py_hosts = set(search_urls.SEARCH_URL_TEMPLATES.keys())
    js_hosts = set(_js_templates().keys())
    assert py_hosts == js_hosts, (
        f"only in Python: {py_hosts - js_hosts} / only in JS: {js_hosts - py_hosts}"
    )


def test_every_shared_host_has_the_same_template_string():
    py = search_urls.SEARCH_URL_TEMPLATES
    js = _js_templates()
    mismatched = {
        host: (py[host], js[host])
        for host in py
        if host in js and py[host] != js[host]
    }
    assert not mismatched, mismatched


def test_every_template_carries_exactly_one_query_hole():
    for host, template in search_urls.SEARCH_URL_TEMPLATES.items():
        assert template.count("{query}") == 1, host
    for host, template in _js_templates().items():
        assert template.count("{query}") == 1, host


# --- point 8: every bare-brand alias must point at a host both tables know --


def test_every_site_alias_targets_a_known_host():
    """
    `siteSwitchIntent.js::SITE_ALIASES` (point 8 — recognising « va sur Amazon »
    with no TLD) must only ever point at a host this project actually has a
    search template for. An alias to an unknown host would happily detect the
    switch and then have nothing to search once there.
    """
    py_hosts = set(search_urls.SEARCH_URL_TEMPLATES.keys())
    aliases = _js_site_aliases()
    assert aliases, "SITE_ALIASES parsed empty — regex or file likely stale"
    unknown = {brand: host for brand, host in aliases.items() if host not in py_hosts}
    assert not unknown, unknown
