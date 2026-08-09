"""
What a page adaptation may and may not do to a page.

WHY THE SANITISER GETS THE TESTS AND THE PROMPT DOES NOT. The model proposes CSS
and a list of things to hide. Most of the time it proposes something sensible;
the failure that matters is not "the adaptation was mediocre", it is "the page
went blank" — and a blank page is indistinguishable from a crash for the user
this feature exists for, who cannot easily tell which and cannot easily recover.

So the model is untrusted by construction: `sanitize_adaptation` is the contract,
and these are its terms. It runs on the server as well as in the extension
because this endpoint is reachable by anything holding a token — the device
being careful is not evidence that the caller was.
"""

import os
import sys

BACKENDS_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKENDS_DIR not in sys.path:
    sys.path.insert(0, BACKENDS_DIR)

os.environ.setdefault("SUPABASE_JWT_SECRET", "test-secret")
os.environ.setdefault("SUPABASE_URL", "https://example.supabase.co")
os.environ.setdefault("SUPABASE_ANON_KEY", "anon")
os.environ.setdefault("SUPABASE_SERVICE_ROLE_KEY", "service")

import page_adapter  # noqa: E402


# --- the page must survive ---------------------------------------------------


def test_the_page_can_never_be_emptied():
    """THE failure that matters. Everything else is a bad adaptation; this is a
    broken app."""
    for selector in ["body", "html", "main", "h1", "p", "a", "*", ":root", " BODY "]:
        assert page_adapter.is_safe_hide_selector(selector) is False, selector


def test_a_bare_tag_hides_every_one_of_them():
    # `div` is not "the sidebar", it is every container on the page.
    for selector in ["div", "span", "section", "li", "img", "form", "input"]:
        assert page_adapter.is_safe_hide_selector(selector) is False, selector


def test_the_selectors_the_feature_exists_for_are_allowed():
    # Removing the furniture is the whole point — it must still be possible.
    for selector in [
        "nav",
        "aside",
        "footer",
        ".cookie-banner",
        "#newsletter-popup",
        "iframe:not([src*=video])",
        "[aria-label='Publicité']",
    ]:
        assert page_adapter.is_safe_hide_selector(selector) is True, selector


def test_a_selector_is_not_a_place_to_write_rules():
    # `}` closes the block we put the selector in; everything after is arbitrary
    # CSS of the model's choosing.
    for selector in [
        "nav} body { display: none } .x",
        "nav; body{display:none}",
        "<script>alert(1)</script>",
        "@media print",
    ]:
        assert page_adapter.is_safe_hide_selector(selector) is False, selector


def test_absurd_input_is_refused_rather_than_truncated():
    assert page_adapter.is_safe_hide_selector("x" * 400) is False
    for bad in [None, 42, [], {}, "", "   "]:
        assert page_adapter.is_safe_hide_selector(bad) is False, repr(bad)


# --- the CSS -----------------------------------------------------------------


def test_NO_MODEL_CSS_REACHES_THE_PAGE_WHATEVER_IT_PROPOSES():
    """
    The filter used to strip `@import`, `expression(` and `javascript:` and pass
    the rest. That covers fetching and executing; it does not cover the thing
    that actually breaks a page, which is a SELECTOR. `* { display: none }` was
    "safe CSS" by that standard.

    Presentation is decided on the device from measured capabilities
    (`presentationFor`). A model guessing CSS for a page it saw only a summary of
    cannot do better, and its mistakes have no ceiling.
    """
    for css in [
        "@import url('https://evil.example/x.css');",
        "body { width: expression(alert(1)); }",
        "a { background: url(javascript:alert(1)); }",
        "* { display: none !important; }",           # empties the page
        "body { font-size: 4rem; }",                 # unusable, and not a hack
        "p { line-height: 1.7; }",                   # even the reasonable one
    ]:
        out = page_adapter.sanitize_adaptation({"cssOverrides": css})
        assert out["cssOverrides"] == "", css


def test_whitelist_css_stays_empty_when_flag_off(monkeypatch):
    monkeypatch.setattr(page_adapter.config, "ADAPT_ALLOW_CSS_WHITELIST", "0")
    out = page_adapter.sanitize_adaptation(
        {"cssOverrides": "main { line-height: 1.7; color: #111; }"}
    )
    assert out["cssOverrides"] == ""


def test_whitelist_css_scopes_safe_props_when_flag_on(monkeypatch):
    monkeypatch.setattr(page_adapter.config, "ADAPT_ALLOW_CSS_WHITELIST", "1")
    out = page_adapter.sanitize_adaptation(
        {"cssOverrides": "line-height: 1.7; color: #222; display: none;"}
    )
    assert "line-height" in out["cssOverrides"]
    assert "color" in out["cssOverrides"]
    assert "display" not in out["cssOverrides"]
    assert out["cssOverrides"].startswith("main, article")


def test_the_field_still_exists_so_the_client_contract_does_not_move():
    # `mergePageHides` on the device reads `cssOverrides`; an absent key would be
    # a contract change for no gain over an empty string.
    out = page_adapter.sanitize_adaptation({})
    assert "cssOverrides" in out
    assert out["cssOverrides"] == ""


def test_dropping_css_does_not_drop_the_rest_of_the_answer():
    # The adaptation still has to do its job: the hides and the summary are what
    # the feature is actually made of.
    out = page_adapter.sanitize_adaptation(
        {
            "cssOverrides": "p { line-height: 1.7 }",
            "simplifiedSummary": "Facture EDF à payer avant le 31 août.",
            "elementsToHideSelectors": ["nav", "aside"],
            "readingLevel": "simple",
        }
    )
    assert out["cssOverrides"] == ""
    assert out["simplifiedSummary"].startswith("Facture EDF")
    assert out["elementsToHideSelectors"] == ["nav", "aside"]
    assert out["readingLevel"] == "simple"


# --- the shape the client relies on -----------------------------------------


def test_a_refused_selector_does_not_take_the_good_ones_with_it():
    parsed = {
        "elementsToHideSelectors": ["nav", "body", "aside", "div", "footer"],
    }
    kept = page_adapter.sanitize_adaptation(parsed)["elementsToHideSelectors"]
    assert kept == ["nav", "aside", "footer"]


def test_bofip_structural_shells_are_never_hidden():
    """THE BEIGE SCREEN. Model hid Drupal/DSFR wrappers ranked largest on the map."""
    shells = [
        ".dialog-off-canvas-main-canvas",
        ".layout-container",
        ".main-container",
        "div.main-container",
        ".js-quickedit-main-content",
        "div.fr-container",
        "section.fr-container",
        "div.fr-grid-row",
        "#main-content",
    ]
    for sel in shells:
        assert page_adapter.is_structural_shell_selector(sel), sel
        assert not page_adapter.is_safe_hide_selector(sel), sel

    offered = set(shells) | {"#didomi-host", ".cookie-banner"}
    out = page_adapter.sanitize_adaptation(
        {"elementsToHideSelectors": shells + ["#didomi-host"]},
        offered=offered,
    )
    assert out["elementsToHideSelectors"] == ["#didomi-host"]


def test_large_static_content_blocks_are_not_offered():
    assert page_adapter.is_large_static_content_block(
        {"selector": ".main-container", "areaPct": 55, "position": "static"}
    )
    assert not page_adapter.is_large_static_content_block(
        {"selector": "#didomi-host", "areaPct": 80, "position": "fixed"}
    )
    assert not page_adapter.is_large_static_content_block(
        {"selector": ".side-promo", "areaPct": 12, "position": "static"}
    )

def test_reading_root_from_feature_map_cannot_be_hidden():
    out = page_adapter.sanitize_adaptation(
        {"elementsToHideSelectors": ["#main-content", "nav"]},
        offered={"#main-content", "nav"},
        protected_roots={"#main-content"},
    )
    # #main-content is also a structural shell; either way it must not survive.
    assert "#main-content" not in out["elementsToHideSelectors"]
    assert out["elementsToHideSelectors"] == ["nav"]


def test_duplicates_collapse_and_the_list_is_bounded():
    parsed = {"elementsToHideSelectors": ["nav"] * 10 + [f".ad-{i}" for i in range(100)]}
    kept = page_adapter.sanitize_adaptation(parsed)["elementsToHideSelectors"]
    assert kept.count("nav") == 1
    assert len(kept) <= page_adapter.MAX_HIDE_SELECTORS


def test_an_invented_reading_level_is_clamped():
    for said in ["expert", "", None, 42, "SIMPLE"]:
        out = page_adapter.sanitize_adaptation({"readingLevel": said})
        assert out["readingLevel"] in page_adapter.VALID_READING_LEVELS


def test_a_nonsense_column_count_becomes_one():
    for columns in [0, 7, -1, "three", None]:
        out = page_adapter.sanitize_adaptation({"layout": {"columns": columns}})
        assert out["layout"]["columns"] in (1, 2)


def test_no_model_answer_still_yields_a_usable_object():
    """Every provider out of quota is a page left alone, not an error. The
    client renders whatever comes back, so the shape must never vary."""
    for parsed in [None, {}, "nope", 42, []]:
        out = page_adapter.sanitize_adaptation(parsed)
        assert out["cssOverrides"] == ""
        assert out["elementsToHideSelectors"] == []
        assert out["layout"]["columns"] == 1
        assert out["pageOutline"] == []
        assert set(out) == {
            "simplifiedSummary",
            "readingLevel",
            "layout",
            "cssOverrides",
            "elementsToHideSelectors",
            "pageOutline",
            "siteRules",
        }


def test_build_page_outline_dedupes_and_caps_at_seven():
    structure = {
        "title": "BOFiP — impôts",
        "headings": [
            "Mise à jour des impôts",
            "Déclaration en ligne",
            "Calendrier",
            "FAQ",
            "Mise à jour des impôts",
            "BOFiP — impôts",
            "Section A",
            "Section B",
            "Section C",
            "Section D",
        ],
    }
    outline = page_adapter.build_page_outline(structure)
    assert len(outline) == 7
    assert outline[0] == "Mise à jour des impôts"
    assert "BOFiP — impôts" not in outline
    assert outline.count("Mise à jour des impôts") == 1


def test_sanitize_adaptation_carries_page_outline():
    headings = ["Titre principal", "Sous-partie"]
    out = page_adapter.sanitize_adaptation({}, page_outline=headings)
    assert out["pageOutline"] == headings


# --- the profile that goes in ------------------------------------------------


def test_the_prompt_carries_measurements_not_a_category():
    """The n8n version this is ported from takes one of four labels. Navi has
    nine measurements, and adapting for the person rather than for the bucket
    they were sorted into is the reason to bring it in-house."""
    profile = {
        "capabilities": [
            {"name": "reading_comfort", "value": 0.31},
            {"name": "visual_zoom_reliance", "value": 0.82},
            {"name": "motor_precision", "value": 0.44},
        ],
        "adaptation": {"fontScale": 1.45, "contrast": "high", "reduceMotion": True},
    }
    prompt = page_adapter.build_prompt(
        "https://example.com", {"headings": ["Titre"], "main_content_text": "Texte"}, profile
    )

    assert "0.31" in prompt and "confort de lecture" in prompt
    assert "recours au zoom" in prompt
    # What the app has already done to itself, so the page matches rather than
    # doubling the adjustment.
    assert "texte ×1.45" in prompt
    assert "contraste élevé" in prompt


def test_an_empty_profile_does_not_produce_a_broken_prompt():
    prompt = page_adapter.build_prompt("https://example.com", {}, {})
    assert "aucune mesure" in prompt
    assert "adapte prudemment" in prompt


def test_prompt_carries_the_clutter_map_selectors():
    prompt = page_adapter.build_prompt(
        "https://example.com",
        {"headings": ["Titre"], "main_content_text": "Texte"},
        {},
        clutter_map=[
            {
                "selector": "#didomi-host",
                "areaPct": 38,
                "position": "fixed",
                "role": "dialog",
                "textSample": "Nous utilisons des cookies",
            }
        ],
    )
    assert "#didomi-host" in prompt
    assert "38%" in prompt
    assert "CARTE DES BLOCS" in prompt


def test_selector_absent_from_the_map_is_refused():
    """B3 — a hallucinated selector is silent today; with a map it must be refused."""
    offered = {"#didomi-host", ".cookie-banner"}
    out = page_adapter.sanitize_adaptation(
        {
            "elementsToHideSelectors": [
                "#didomi-host",
                "nav",
                ".invented-sidebar-xyz",
                "aside",
            ]
        },
        offered=offered,
    )
    assert out["elementsToHideSelectors"] == ["#didomi-host"]


def test_model_id_maps_onto_offered_selector():
    """Model may name #id while the map exposed a longer form — still accept."""
    offered = {"div#didomi-host", ".cookie-banner"}
    out = page_adapter.sanitize_adaptation(
        {"elementsToHideSelectors": ["#didomi-host", "nav"]},
        offered=offered,
    )
    assert out["elementsToHideSelectors"] == ["div#didomi-host"]


def test_without_a_map_safe_selectors_still_pass():
    # Backward compatible: no map → only the harmfulness check applies.
    out = page_adapter.sanitize_adaptation(
        {"elementsToHideSelectors": ["nav", "aside", "body"]}
    )
    assert out["elementsToHideSelectors"] == ["nav", "aside"]


def test_empty_offered_map_refuses_all_model_hides():
    """Map timeout / empty clutter list must fail closed — not reopen bare tags."""
    out = page_adapter.sanitize_adaptation(
        {"elementsToHideSelectors": ["nav", "aside", "footer", ".cookie-banner"]},
        offered=set(),
    )
    assert out["elementsToHideSelectors"] == []


def test_simplified_summary_clamped_to_seven_lines():
    long = "\n".join(f"Ligne {i} du résumé." for i in range(1, 12))
    out = page_adapter.sanitize_adaptation({"simplifiedSummary": long})
    lines = [ln for ln in out["simplifiedSummary"].splitlines() if ln.strip()]
    assert len(lines) == 7
    assert lines[0].startswith("Ligne 1")


def test_adapt_page_empty_clutter_map_list_fail_closes(monkeypatch):
    """Client sent clutter_map=[] — offered is empty set, invented hides dropped."""
    invented = {"elementsToHideSelectors": ["nav", "aside", ".cookie-banner"]}

    monkeypatch.setattr(
        page_adapter.llm_chain,
        "complete_json",
        lambda *a, **k: (invented, "test"),
    )

    out = page_adapter.adapt_page(
        "https://example.com",
        {"headings": [], "main_content_text": "x"},
        {},
        clutter_map=[],
    )
    assert out["elementsToHideSelectors"] == []

    out2 = page_adapter.adapt_page(
        "https://example.com",
        {"headings": [], "main_content_text": "x"},
        {},
        clutter_map=[
            {"selector": ".cookie-banner", "areaPct": 20, "position": "fixed"}
        ],
    )
    assert out2["elementsToHideSelectors"] == [".cookie-banner"]


# --- narrowed selectors: the case the logs were full of ----------------------
#
# A real run on boulanger.com produced nine of these:
#
#   [page_adapter] refused selector not on the page:
#     div:nth-of-type(3)[aria-label*='newsletter']
#   ...
#   [page_adapter] done {'hides': 4, ...}
#
# We offered `div:nth-of-type(3)`, the model could see it was ambiguous, and it
# added an attribute filter to pick the right one. Refusing that left the run
# with four hides — the known vendors and NONE of the model's choices. It was
# being more careful than we allowed.


OFFERED = {'div:nth-of-type(3)', '#didomi-host', '[data-navi-block="b7"]'}


def test_a_narrowed_selector_is_accepted():
    for candidate in [
        "div:nth-of-type(3)[aria-label*='newsletter']",
        "div:nth-of-type(3)[style*='absolute']",
    ]:
        assert page_adapter._selector_on_map(candidate, OFFERED) == candidate, candidate


def test_the_narrowed_form_is_kept_not_the_ambiguous_base():
    """Returning the base would hide EVERY element the ambiguous selector
    matched — more than the model asked for, on a page it could see and we
    cannot."""
    narrowed = "div:nth-of-type(3)[aria-label*='newsletter']"
    assert page_adapter._selector_on_map(narrowed, OFFERED) == narrowed


def test_a_combinator_escapes_the_subset_and_is_refused():
    """Narrowing is safe because it can only match a SUBSET of what we offered.
    A descendant or sibling combinator leaves that subset and could reach
    anything on the page — including the content."""
    for candidate in [
        "div:nth-of-type(3) .inner",
        "div:nth-of-type(3) ~ aside",
        "div:nth-of-type(3) > p",
        "div:nth-of-type(3), body",
    ]:
        assert page_adapter._selector_on_map(candidate, OFFERED) is None, candidate


def test_narrowing_an_unoffered_base_is_still_invented():
    assert (
        page_adapter._selector_on_map("div:nth-of-type(9)[aria-label*='x']", OFFERED)
        is None
    )


def test_a_stamped_selector_matches_exactly():
    """The map stamps ambiguous blocks with `data-navi-block`, which removes the
    ambiguity that made the model decorate in the first place."""
    assert (
        page_adapter._selector_on_map('[data-navi-block="b7"]', OFFERED)
        == '[data-navi-block="b7"]'
    )


def test_single_quoted_data_navi_block_maps_to_device_stamp():
    """Mistral/Kimi often rewrite " as ' — still accept and return device form."""
    assert (
        page_adapter._selector_on_map("[data-navi-block='b7']", OFFERED)
        == '[data-navi-block="b7"]'
    )


FEATURE_OFFERED = {
    "#FnacFooter",
    ".hero-slider",
    ".hero-slide",
    "main",
    "address.store-line",
}


def test_site_rules_refuse_selectors_not_on_feature_map():
    raw = {
        "siteRules": {
            "carouselTracks": [".invented-carousel", ".hero-slider"],
            "footerDark": "#FnacFooter",
            "focusRoots": ["body"],
        }
    }
    out = page_adapter.sanitize_adaptation(
        raw, offered=set(), offered_features=FEATURE_OFFERED
    )
    rules = out["siteRules"]
    assert rules.get("carouselTracks") == [".hero-slider"]
    assert rules.get("footerDark") == "#FnacFooter"
    assert "focusRoots" not in rules


def test_site_rules_empty_when_feature_map_empty():
    raw = {
        "siteRules": {
            "carouselTracks": [".hero-slider"],
            "faintSelectors": ["address.store-line"],
        }
    }
    out = page_adapter.sanitize_adaptation(
        raw, offered=set(), offered_features=set()
    )
    assert out["siteRules"] == {}


def test_site_rules_accepts_fnac_like_carousel_and_address():
    raw = {
        "siteRules": {
            "carouselTracks": [".hero-slider"],
            "carouselSlides": [".hero-slide"],
            "faintSelectors": ["address.store-line"],
            "focusRoots": ["main"],
            "readingColumns": ["main"],
        }
    }
    out = page_adapter.sanitize_adaptation(
        raw, offered=set(), offered_features=FEATURE_OFFERED
    )
    rules = out["siteRules"]
    assert rules["carouselTracks"] == [".hero-slider"]
    assert rules["carouselSlides"] == [".hero-slide"]
    assert rules["faintSelectors"] == ["address.store-line"]
    assert rules["focusRoots"] == ["main"]
    assert rules["readingColumns"] == ["main"]
