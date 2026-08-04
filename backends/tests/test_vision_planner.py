"""
Vision improves the planner; it must never be able to break it.

WHY VISION. The text planner gets a flat list of refs and labels — no positions,
no z-order. tunisiebooking's open dropdown was invisible to it, so it groped for
a `type` with no text and the session died at step 0. `Agent8/last.py`, the
prototype that does actions well, runs with `use_vision=True`.

WHY MISTRAL, HAVING FIRST BUILT THIS ON GEMINI. The `GEMINI_API_KEY` here is an
`AQ.Ab…` AI Studio ephemeral Live-API token: it 401s and expires in ~30 minutes.
`mistral-small-latest` — already `AGENT8_MODEL` — accepts images and reads a page
correctly, so vision costs no second provider, SDK or key.

THE TRADE: Gemini would have been a separate rate limit. Staying on Mistral puts
vision back on the shared workspace budget, which is why the concurrency gate and
the once-per-step gating matter more, not less.

THE INVARIANT these assertions protect: an image changes what the planner SEES,
never what it may do. Every action still crosses `_sanitize` here and
`agentGuards` on the device.
"""

import base64
import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

os.environ.setdefault("SUPABASE_JWT_SECRET", "test-secret")
os.environ.setdefault("SUPABASE_URL", "https://example.supabase.co")
os.environ.setdefault("SUPABASE_ANON_KEY", "anon")
os.environ.setdefault("SUPABASE_SERVICE_ROLE_KEY", "service")

import browser_planner  # noqa: E402
import config  # noqa: E402
import vision_planner  # noqa: E402

SHOT = base64.b64encode(b"\xff\xd8\xff\xe0 pretend jpeg").decode()


def task():
    return {
        "status": "feasible",
        "intent_type": "specific_task",
        "target_site": "tunisiebooking.com",
        "task_description": "book_hotel",
        "parameters": {"query": "Tunis"},
        "confidence": 0.9,
    }


def page():
    return {
        "url": "https://tunisiebooking.com",
        "title": "TB",
        "elements": [{"ref": "7", "tag": "input", "label": "Où allez-vous ?"}],
    }


# --- additive by construction ----------------------------------------------


def test_no_screenshot_leaves_the_message_exactly_as_it_was():
    """
    THE compatibility guarantee. A client that never sends an image must produce
    the identical request it produced before vision existed — a plain string,
    not a one-element list.
    """
    assert vision_planner.build_content("le prompt", None) == "le prompt"
    assert vision_planner.build_content("le prompt", "") == "le prompt"


def test_a_screenshot_becomes_image_then_text():
    """
    Order matters: the picture says what the page looks like, the text says what
    may be touched. Only the text carries the refs.
    """
    content = vision_planner.build_content("le prompt", SHOT)

    assert isinstance(content, list) and len(content) == 2
    assert content[0]["type"] == "image_url"
    assert content[0]["image_url"].startswith("data:image/jpeg;base64,")
    assert content[1]["type"] == "text"
    assert "le prompt" in content[1]["text"]


def test_the_image_is_told_it_cannot_widen_what_is_actionable():
    """
    A model that can see a button is a model that will try to click it. The
    device would refuse an unknown ref anyway — saying so up front turns a
    blocked action into one that never gets proposed.
    """
    content = vision_planner.build_content("le prompt", SHOT)
    assert "refs" in content[1]["text"] and "actionnable" in content[1]["text"]


# --- a bad picture must never reach the model ------------------------------


def test_a_non_base64_screenshot_is_dropped():
    assert vision_planner.usable_screenshot("!!! not base64 !!!") is None
    assert vision_planner.build_content("p", "!!! not base64 !!!") == "p"


def test_an_oversized_screenshot_is_dropped_rather_than_truncated():
    """
    Half a JPEG is not a smaller JPEG — a model handed one describes a page that
    does not exist.
    """
    huge = "A" * (vision_planner.MAX_SCREENSHOT_CHARS + 1)
    assert vision_planner.usable_screenshot(huge) is None
    assert vision_planner.build_content("p", huge) == "p"


def test_a_dropped_screenshot_degrades_to_the_text_planner(monkeypatch):
    """The whole point: a bad image costs the picture, never the step."""
    monkeypatch.setattr(config, "MISTRAL_API_KEY", "", raising=False)

    action = browser_planner.plan_next_action(task(), page(), screenshot="!!!bad!!!")

    # Reached the text path, which reports its own missing configuration.
    assert action["type"] == "error"
    assert action["reason"] == "planner_unconfigured"


# --- the invariant ---------------------------------------------------------


def test_an_action_from_a_vision_call_still_crosses_sanitize(monkeypatch):
    """
    A model naming a ref that is not on the page must become an `ask`, exactly as
    the text planner's output would. Seeing the page buys it no extra trust.
    """
    class Reply:
        choices = [
            type("C", (), {"message": type("M", (), {
                "content": '{"type":"click","ref":"999","why":"vu sur l\'image"}'
            })()})()
        ]

    import mistral_client

    monkeypatch.setattr(config, "MISTRAL_API_KEY", "k", raising=False)
    monkeypatch.setattr(
        mistral_client,
        "make_client",
        lambda *_a, **_k: type(
            "Client", (), {"chat": type("Chat", (), {"complete": lambda self, **_kw: Reply()})()}
        )(),
    )

    action = browser_planner.plan_next_action(task(), page(), screenshot=SHOT)
    assert action["type"] == "ask", "an unknown ref must not become a click"


def test_the_image_reaches_the_model_when_one_is_sent(monkeypatch):
    seen = {}

    class Reply:
        choices = [
            type("C", (), {"message": type("M", (), {
                "content": '{"type":"click","ref":"7","why":"la liste est ouverte"}'
            })()})()
        ]

    class Chat:
        def complete(self, **kwargs):
            seen["messages"] = kwargs["messages"]
            return Reply()

    import mistral_client

    monkeypatch.setattr(config, "MISTRAL_API_KEY", "k", raising=False)
    monkeypatch.setattr(
        mistral_client, "make_client", lambda *_a, **_k: type("C", (), {"chat": Chat()})()
    )

    action = browser_planner.plan_next_action(task(), page(), screenshot=SHOT)

    assert action["type"] == "click" and action["ref"] == "7"
    user_message = seen["messages"][-1]["content"]
    assert isinstance(user_message, list), "the image was not attached"
    assert user_message[0]["type"] == "image_url"


# --- the image never leaks into a log --------------------------------------


def test_logs_carry_the_size_and_never_the_image():
    described = vision_planner.describe_for_log(SHOT)

    assert described["vision"] is True
    assert "screenshot_kb" in described
    assert SHOT not in str(described)


def test_no_screenshot_is_reported_as_absent():
    assert vision_planner.describe_for_log(None) == {"vision": False}


# --- live ------------------------------------------------------------------


@pytest.mark.skipif(not config.MISTRAL_API_KEY, reason="no Mistral key configured")
def test_the_planner_model_really_can_read_an_image():
    """
    The claim this whole feature rests on: `AGENT8_MODEL` accepts images. If this
    fails, vision is silently doing nothing and the planner is back to guessing
    from a flat list.
    """
    import io

    from PIL import Image, ImageDraw

    from mistral_client import make_client

    img = Image.new("RGB", (320, 130), "white")
    draw = ImageDraw.Draw(img)
    draw.rectangle([20, 20, 300, 110], fill="#0a7")
    draw.text((80, 60), "RECHERCHER", fill="white")
    buf = io.BytesIO()
    img.save(buf, format="JPEG")
    shot = base64.b64encode(buf.getvalue()).decode()

    client = make_client(config.get_agent_key("agent8"))
    reply = client.chat.complete(
        model=config.AGENT8_MODEL,
        messages=[{"role": "user", "content": vision_planner.build_content(
            "Quel mot est ecrit sur le bouton vert ? Reponds par ce seul mot.", shot
        )}],
        max_tokens=20,
    )

    assert "RECHERCH" in reply.choices[0].message.content.upper()
