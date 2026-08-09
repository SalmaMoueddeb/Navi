import os
import json
from dotenv import load_dotenv
from models import ProfileHandoff
from schemas import TaskBundle

load_dotenv()

MISTRAL_API_KEY = os.getenv("MISTRAL_API_KEY")


def _make_mistral_client(api_key):
    """
    Mistral client via the shared helper (backends/mistral_client.py), the one
    place that knows where the SDK keeps `Mistral`.

    `backends/` is on sys.path when the FastAPI app loads this module, but not
    when Agent4/main.py is run directly — hence the explicit insert.
    """
    import sys
    from pathlib import Path

    backends_dir = str(Path(__file__).resolve().parent.parent)
    if backends_dir not in sys.path:
        sys.path.insert(0, backends_dir)

    from mistral_client import make_client

    return make_client(api_key)


def generate_tasks_for_profile(handoff: ProfileHandoff) -> TaskBundle:
    # AGENT4_API_KEY when set, else the shared key. Resolved lazily rather than
    # at import, so a key added to the environment after this module loaded is
    # still picked up — this agent runs on a background task, long after startup.
    import sys
    from pathlib import Path

    backends_dir = str(Path(__file__).resolve().parent.parent)
    if backends_dir not in sys.path:
        sys.path.insert(0, backends_dir)
    from mistral_client import agent_key

    api_key = agent_key("agent4")
    if not api_key:
        raise ValueError("MISTRAL_API_KEY environment variable is missing. Please add it to your .env file.")

    client = _make_mistral_client(api_key)

    prompt = """
You are the UI Adaptation Agent for the Navi accessibility system.

You receive a `ProfileHandoff` payload containing:
- The current profile state (field values, confidences, locks).
- A summary of recent normalized signals (multimodal evidence) that contributed to the profile.
- Platform hints indicating which platforms the evidence came from.

Your job is to convert this handoff into a TaskBundle containing concrete UI adaptation tasks for PC (web) and mobile.

Return ONLY valid JSON. No markdown. No explanations outside the JSON.

Do not infer medical or disability labels.
Do not generate diagnostic language.
Do not override explicit user choices.
Do not modify locked fields.
Do not create high-stakes changes without requires_confirmation = true.
If the evidence is insufficient, return an empty tasks array.

--- INPUTS ---
profile_handoff:
""" + handoff.model_dump_json(indent=2) + """


--- WCAG REFERENCE GUIDELINES ---
- Minimum touch target: 24x24px (WCAG 2.2), recommended 44x44px for mobile
- Normal contrast AA: 4.5:1 minimum
- High contrast AAA: 7.0:1
- Recommended line height: 1.5x for body text
- Focus ring: minimum 2px, recommended 3px

--- DECISION RULES ---
- Generate a task only if the field is unlocked in the handoff.
- Prefer the smallest effective change that addresses the user's needs.
- Merge overlapping tasks into one task.
- Use `platform_hints` to decide which targets to apply the task to. If missing, assume ["web", "mobile_ios", "mobile_android"].
- Never override explicit user choices in the core_profile.

--- FIELD TO TASK MAPPING ---
- font_scale → font_size_px, font_scale_factor, line_height_factor, letter_spacing_px
- contrast → contrast_ratio_min, background_color_hex, foreground_color_hex, accent_color_hex
- touch_target → touch_target_min_px, button_padding_px, spacing_unit_px, border_radius_px, icon_size_px
- input_modality → input_modality
- voice_support → input_modality

--- METRIC CONSTRAINTS ---
- touch_target_min_px: 24 to 72
- font_size_px: 16 to 24
- line_height_factor: 1.4 to 1.8
- contrast_ratio_min: 4.5 or 7.0
- focus_ring_width_px: 2 or 3
- hex colors must be valid 6-digit hex codes
- button_padding_px must be a CSS padding string (e.g. "12px 20px")
- Use null for metrics that do not need to change

--- OUTPUT FORMAT ---
Return exactly this JSON structure:

{
  "profile_version": "2.0",
  "generated_at": "2026-07-27T10:00:00Z",
  "evidence_sources": [
    "communication_agent",
    "eye_tracking",
    "calibration_game",
    "passive",
    "explicit"
  ],
  "tasks": [
    {
      "action": "Short imperative instruction",
      "rationale": "Plain-language explanation of why this change helps this user.",
      "requires_confirmation": false,
      "field_name": "the profile field name this task relates to",
      "new_value": {},
      "targets": ["web", "mobile_ios", "mobile_android"],
      "signal_sources": ["communication_agent", "eye_tracking", "calibration_game", "explicit"],
      "metrics_pc": {
        "touch_target_min_px": null,
        "font_size_px": null,
        "font_scale_factor": null,
        "line_height_factor": null,
        "letter_spacing_px": null,
        "contrast_ratio_min": null,
        "background_color_hex": null,
        "foreground_color_hex": null,
        "accent_color_hex": null,
        "icon_size_px": null,
        "spacing_unit_px": null,
        "button_padding_px": null,
        "border_radius_px": null,
        "animation_duration_ms": null,
        "focus_ring_width_px": null,
        "input_modality": null,
        "platform": "web"
      },
      "metrics_mobile": {
        "touch_target_min_px": null,
        "font_size_px": null,
        "font_scale_factor": null,
        "line_height_factor": null,
        "letter_spacing_px": null,
        "contrast_ratio_min": null,
        "background_color_hex": null,
        "foreground_color_hex": null,
        "accent_color_hex": null,
        "icon_size_px": null,
        "spacing_unit_px": null,
        "button_padding_px": null,
        "border_radius_px": null,
        "animation_duration_ms": null,
        "focus_ring_width_px": null,
        "input_modality": null,
        "platform": "mobile"
      },
      "platform_adjustment_note": "Mention how metrics were adjusted to match PC vs Mobile sizes here."
    }
  ]
}

--- SAFETY RULES ---
- If a field is locked, do not create a task for it.
- If the user explicitly chose a setting, do not override it.
- If a task would change a high-stakes action, set requires_confirmation = true.
- If no task is justified, return an empty tasks array.
"""

    response = client.chat.complete(
        model="mistral-large-latest",
        messages=[
            {"role": "system", "content": "You are a UI adaptation generation agent that outputs strictly valid JSON. Never explain. Only output the JSON object."},
            {"role": "user", "content": prompt}
        ],
        response_format={"type": "json_object"}
    )
    
    raw_response = response.choices[0].message.content
    try:
        data = json.loads(raw_response)
        return TaskBundle.model_validate(data)
    except Exception as e:
        raise RuntimeError(f"Failed to parse LLM output: {e}\nRaw Output: {raw_response}")
