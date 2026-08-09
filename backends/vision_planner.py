"""
Agent 8, with eyes — on Mistral.

WHY VISION AT ALL. `browser_planner` describes the page as a flat list of refs
and labels: no positions, no z-order, no way to see that a dropdown is open. The
tunisiebooking log is what that costs —

    plan  type ref=7  hasText:false
          "Declencher l'ouverture de la liste des destinations"

— the planner trying to open a listbox with a verb that does not exist, because
in a text list an open listbox is indistinguishable from a closed one.
`Agent8/last.py`, the prototype that does actions well, runs `browser_use` with
`use_vision=True`. This is that capability.

WHY MISTRAL AND NOT GEMINI, having first built it on Gemini. The `GEMINI_API_KEY`
in this project is an `AQ.Ab…` AI Studio EPHEMERAL TOKEN for the Live API — it
returns 401 to `generate_content` and expires in about half an hour. Meanwhile
`mistral-small-latest`, which is ALREADY `AGENT8_MODEL`, turns out to accept
images and reads a page correctly. So vision costs no second provider, no second
SDK and no second key: the same call that plans the step just gains a picture.

THE TRADE, STATED. Gemini would have been a separate rate limit, and that was the
one thing in this effort that raised the ceiling rather than managing it. Staying
on Mistral puts vision back on the shared workspace budget — which is why
`MISTRAL_MAX_CONCURRENCY` and the once-per-step gating below matter more, not
less. A working path on a valid key beats a better path on one that 401s.

WHAT IT IS NOT ALLOWED TO CHANGE. The action still comes back as the same JSON
and still crosses `_sanitize` here and `agentGuards` on the device. Vision widens
what the planner can SEE, never what it may do — a model that can read a page is
also one a hostile page can lie to, and the guards are what make that survivable.
"""

from typing import Any, Optional

import config

# Room for a downscaled JPEG of a phone viewport, and a firm ceiling: a picture
# larger than this costs more in latency and rate limit than the ambiguity it
# resolves.
MAX_SCREENSHOT_CHARS = 1_500_000


def vision_available() -> bool:
    """
    Can the planner see, right now?

    True when Gemini is configured (preferred for screenshots) or Mistral Agent 8
    has a key (fallback path).
    """
    try:
        import gemini_client

        if gemini_client.gemini_configured():
            return True
    except Exception:  # noqa: BLE001
        pass
    return bool(config.get_agent_key("agent8"))


def usable_screenshot(screenshot_b64: Optional[str]) -> Optional[str]:
    """
    The screenshot, if it is worth sending. None means "plan from text alone".

    Rejects rather than truncates: half a JPEG is not a smaller JPEG, and a
    model handed one describes a page that does not exist.
    """
    if not screenshot_b64:
        return None

    if len(screenshot_b64) > MAX_SCREENSHOT_CHARS:
        print(
            "[navi-agent] vision_skipped",
            {"reason": "screenshot_too_large", "chars": len(screenshot_b64)},
        )
        return None

    import base64

    try:
        base64.b64decode(screenshot_b64, validate=True)
    except Exception:  # noqa: BLE001
        print("[navi-agent] vision_skipped", {"reason": "screenshot_not_base64"})
        return None

    return screenshot_b64


def build_content(prompt: str, screenshot_b64: Optional[str]) -> Any:
    """
    The user message for the planner — a plain string, or image + text.

    Returning the string unchanged when there is no picture is what keeps the
    text path byte-for-byte what it was: vision is additive, and a client that
    never sends an image cannot be affected by any of this.

    IMAGE FIRST, THEN TEXT. The picture answers "what does this look like"; the
    text answers "what am I allowed to touch". Only the element list carries the
    refs an action must name, so the text is never optional — the image cannot
    replace it, only explain it.
    """
    usable = usable_screenshot(screenshot_b64)
    if not usable:
        return prompt

    return [
        {"type": "image_url", "image_url": f"data:image/jpeg;base64,{usable}"},
        {
            "type": "text",
            "text": (
                "L'IMAGE montre la page telle que l'utilisateur la voit en ce "
                "moment. Sers-t'en pour comprendre la disposition : ce qui est "
                "ouvert, ce qui recouvre quoi, où se trouvent les résultats. "
                "Mais tu ne peux agir QUE sur les refs listés ci-dessous — un "
                "élément visible sur l'image mais absent de la liste n'est pas "
                "actionnable.\n\n" + prompt
            ),
        },
    ]


def describe_for_log(screenshot_b64: Optional[str]) -> dict[str, Any]:
    """Screenshot facts for a log line — size only, never the image."""
    if not screenshot_b64:
        return {"vision": False}
    return {"vision": True, "screenshot_kb": len(screenshot_b64) // 1024}


__all__ = [
    "vision_available",
    "usable_screenshot",
    "build_content",
    "describe_for_log",
    "MAX_SCREENSHOT_CHARS",
]
