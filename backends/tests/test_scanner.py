"""Scanner sanitiser + PDF page budget."""

import os
import sys

BACKENDS_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKENDS_DIR not in sys.path:
    sys.path.insert(0, BACKENDS_DIR)

os.environ.setdefault("SUPABASE_JWT_SECRET", "test-secret")
os.environ.setdefault("SUPABASE_URL", "https://example.supabase.co")
os.environ.setdefault("SUPABASE_ANON_KEY", "anon")
os.environ.setdefault("SUPABASE_SERVICE_ROLE_KEY", "service")

import scanner  # noqa: E402


def test_unreadable_shape():
    out = scanner.sanitize_scan_result({"readable": False, "summary": "flou"})
    assert out["readable"] is False
    assert out["blocks"] == []
    assert "flou" in out["summary"]


def test_readable_true_with_no_content_becomes_unreadable():
    out = scanner.sanitize_scan_result(
        {"readable": True, "title": "", "blocks": [], "summary": "", "simplified": ""}
    )
    assert out["readable"] is False
    assert out["summary"]


def test_readable_string_false_is_honoured():
    out = scanner.sanitize_scan_result(
        {
            "readable": "false",
            "summary": "flou",
            "blocks": [{"kind": "paragraph", "text": "ne devrait pas compter"}],
        }
    )
    # Explicit false wins even if blocks slipped through the model.
    assert out["readable"] is False


def test_extract_json_tolerates_fences_and_trailing_commas():
    fenced = 'Voici:\n```json\n{"readable": true, "title": "A",}\n```'
    parsed = scanner._extract_json(fenced)
    assert parsed is not None
    assert parsed["title"] == "A"
    assert parsed["readable"] is True

    assert scanner._extract_json("pas de json ici") is None


def test_blocks_and_facts_are_clipped():
    out = scanner.sanitize_scan_result(
        {
            "readable": True,
            "title": "Facture",
            "blocks": [
                {"kind": "heading", "text": "Total"},
                {"kind": "bogus", "text": "ok"},
                {"kind": "paragraph", "text": ""},
            ],
            "key_facts": [{"label": "Date", "value": "31 août 2026"}],
        }
    )
    assert out["title"] == "Facture"
    assert len(out["blocks"]) == 2
    assert out["blocks"][1]["kind"] == "paragraph"
    assert out["key_facts"][0]["label"] == "Date"


def test_page_to_capped_in_read_signature():
    # Contract: DEFAULT_PAGES is 5 — callers must not request more in one shot.
    assert scanner.DEFAULT_PAGES == 5


def test_pdf_read_calls_vision_at_most_five_times(monkeypatch):
    """A 40-page PDF in one request still only rasterises / reads 5 pages."""
    calls = []

    def fake_pages(_data, page_from=1, page_to=5):
        # Pretend the PDF has many pages but the rasteriser respects the range.
        start = max(1, page_from)
        end = min(40, page_to)
        return [(i, "AAAA") for i in range(start, end + 1)]

    def fake_vision(_b64, mime="image/jpeg"):
        calls.append(1)
        return {
            "readable": True,
            "title": "Doc",
            "blocks": [{"kind": "paragraph", "text": "x"}],
            "summary": "s",
            "simplified": "s",
            "key_facts": [],
            "language": "fr",
        }

    monkeypatch.setattr(scanner, "pdf_pages_to_jpeg_b64", fake_pages)
    monkeypatch.setattr(scanner, "_complete_vision", fake_vision)

    import base64

    # Must clear the 64-byte floor in read_pdf_b64 (rasteriser is mocked).
    payload = base64.b64encode(b"%PDF-1.4 " + (b"x" * 80)).decode("ascii")
    out = scanner.read_pdf_b64(payload, page_from=1, page_to=40)
    assert len(calls) <= scanner.DEFAULT_PAGES
    assert len(out["pages_read"]) <= scanner.DEFAULT_PAGES
    assert out["readable"] is True


# --- geometry: adapting a document section by section needs coordinates -------
#
# A VLM places boxes approximately. A wrong box is worse than none: it puts the
# highlight over the wrong region, and the reader who most needs this taps the
# wrong block. So an out-of-range box is REFUSED, not clamped — a clamped box
# looks authoritative and is not.


def test_a_valid_box_survives():
    out = scanner.sanitize_scan_result(
        {"blocks": [{"kind": "field", "text": "Montant : 84,20 €",
                     "bbox": [0.1, 0.62, 0.4, 0.05]}]}
    )
    assert out["blocks"][0]["bbox"] == [0.1, 0.62, 0.4, 0.05]


def test_A_WRONG_BOX_IS_DROPPED_NOT_CLAMPED():
    for bad in (
        [0.1, 0.2, 0.3, 1.4],      # taller than the page
        [-0.1, 0.2, 0.3, 0.4],     # off the left edge
        [0.9, 0.2, 0.5, 0.4],      # runs past the right edge
        [0.1, 0.2, 0.0, 0.4],      # zero width: points at nothing
        [0.1, 0.2, 0.3],           # wrong arity
        "0.1,0.2,0.3,0.4",         # a string
        [True, 0.2, 0.3, 0.4],     # bools are not coordinates
        None,
    ):
        out = scanner.sanitize_scan_result(
            {"blocks": [{"kind": "paragraph", "text": "Texte", "bbox": bad}]}
        )
        assert "bbox" not in out["blocks"][0], bad


def test_a_document_with_no_geometry_is_still_readable():
    """Geometry is an enhancement. Losing it must not lose the document."""
    out = scanner.sanitize_scan_result(
        {
            "blocks": [{"kind": "paragraph", "text": "Le texte du courrier."}],
            "summary": "Un courrier.",
            "readable": True,
        }
    )
    assert out["readable"] is True
    assert out["blocks"][0]["text"] == "Le texte du courrier."
    assert "bbox" not in out["blocks"][0]


def test_blocks_come_back_in_reading_order():
    """
    A VLM lists blocks in the order it attended to them. On a two-column letter
    or an invoice with a side panel that is not the order a person reads, and
    the read-aloud follows this order.
    """
    out = scanner.sanitize_scan_result(
        {
            "blocks": [
                {"kind": "paragraph", "text": "Milieu", "bbox": [0.1, 0.5, 0.8, 0.1]},
                {"kind": "heading", "text": "Titre", "bbox": [0.1, 0.05, 0.8, 0.1]},
                {"kind": "paragraph", "text": "Bas", "bbox": [0.1, 0.9, 0.8, 0.05]},
            ]
        }
    )
    assert [b["text"] for b in out["blocks"]] == ["Titre", "Milieu", "Bas"]


def test_an_unboxed_block_keeps_its_place_instead_of_jumping_to_the_top():
    # "We do not know where this is" is not "this is at the top".
    out = scanner.sanitize_scan_result(
        {
            "blocks": [
                {"kind": "heading", "text": "Titre", "bbox": [0.1, 0.05, 0.8, 0.1]},
                {"kind": "paragraph", "text": "Sans position"},
                {"kind": "paragraph", "text": "Bas", "bbox": [0.1, 0.9, 0.8, 0.05]},
            ]
        }
    )
    assert [b["text"] for b in out["blocks"]] == ["Titre", "Sans position", "Bas"]


def test_order_is_untouched_when_no_block_has_a_box():
    out = scanner.sanitize_scan_result(
        {
            "blocks": [
                {"kind": "paragraph", "text": "Un"},
                {"kind": "paragraph", "text": "Deux"},
                {"kind": "paragraph", "text": "Trois"},
            ]
        }
    )
    assert [b["text"] for b in out["blocks"]] == ["Un", "Deux", "Trois"]
