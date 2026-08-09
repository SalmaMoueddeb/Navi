"""
The planning endpoint for the on-device browser agent.

ONE STEP PER CALL. The device sends what it can currently see and gets back one
action. It is chattier than returning a whole plan, and that is the point: a plan
made against a page is stale as soon as the page moves, and the failure mode of a
stale plan is not inaction, it is operating the wrong element.

WHAT THIS ENDPOINT NEVER RECEIVES. Field values. The snapshot the device sends
reports that a field is filled and how many characters are in it, never the
characters. Combined with `pageRedaction.js` on the analysis path, nothing the
user types reaches this server.

WHY IT REFUSES TASKS THE CLIENT ALREADY REFUSED. `agentGuards.js` will not start
a session without an admissible Agent 5 classification. This route re-checks the
same thing, because it is reachable by anything holding a valid token and a
planner that plans whatever it is asked to plan is a liability independent of what
today's client does.
"""

from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator

import browser_planner
from auth import AuthenticatedUser, current_user

router = APIRouter(prefix="/api/v1", tags=["browser"])

# A page with more interactive elements than this is not a page the agent should
# be reasoning about element by element, and accepting an unbounded list is how a
# request becomes a denial of service.
MAX_ELEMENTS = 400
MAX_HISTORY = 40


def _as_bool(value: Any, default: bool = False) -> bool:
    if value is None or value == "":
        return default
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return bool(value)
    text = str(value).strip().lower()
    if text in ("1", "true", "yes", "oui", "on"):
        return True
    if text in ("0", "false", "no", "non", "off"):
        return False
    return default


def _clip(value: Any, max_len: int, default: str = "") -> str:
    if value is None:
        return default
    text = str(value)
    return text if len(text) <= max_len else text[:max_len]


class PageElement(BaseModel):
    """
    Tolerant on purpose. A single null `label` from the WebView used to 422 the
    whole /browser/plan call and abort the session at step 0 with a useless
    "[object Object]" on the phone.
    """

    model_config = {"extra": "ignore"}

    ref: str
    tag: str = "div"
    type: Optional[str] = None
    role: Optional[str] = None
    name: Optional[str] = None
    label: str = ""
    placeholder: Optional[str] = None
    # Whether, and how much — never what. See the module docstring.
    filled: bool = False
    valueLength: int = 0
    # <select> option index for the device no-progress fingerprint. Never text.
    selectedIndex: int = -1
    required: bool = False
    sensitive: bool = False
    disabled: bool = False
    inViewport: bool = True
    inShadow: bool = False
    inFrame: bool = False
    # Closed-shadow search widget host (e.g. bl-search) — type via click-then-input.
    customHost: bool = False
    href: Optional[str] = None
    # Stable identity across re-stamps (Phase 3). Optional for older clients.
    fingerprint: Optional[str] = None

    @field_validator("ref", mode="before")
    @classmethod
    def _ref(cls, value: Any) -> str:
        return _clip(value, 80, "")

    @field_validator("tag", mode="before")
    @classmethod
    def _tag(cls, value: Any) -> str:
        if value is None or value == "":
            return "div"
        return _clip(value, 40, "div")

    @field_validator("label", mode="before")
    @classmethod
    def _label(cls, value: Any) -> str:
        return _clip(value, 300, "")

    @field_validator(
        "type", "role", "name", "href", "placeholder", "fingerprint", mode="before"
    )
    @classmethod
    def _optional_str(cls, value: Any) -> Optional[str]:
        if value is None or value == "":
            return None
        return _clip(value, 300, "") or None

    @field_validator("valueLength", mode="before")
    @classmethod
    def _value_length(cls, value: Any) -> int:
        if value is None or value == "":
            return 0
        try:
            return int(value)
        except (TypeError, ValueError):
            return 0

    @field_validator("selectedIndex", mode="before")
    @classmethod
    def _selected_index(cls, value: Any) -> int:
        if value is None or value == "":
            return -1
        try:
            return int(value)
        except (TypeError, ValueError):
            return -1

    @field_validator(
        "filled",
        "sensitive",
        "disabled",
        "required",
        "inShadow",
        "inFrame",
        "customHost",
        mode="before",
    )
    @classmethod
    def _bools_false(cls, value: Any) -> bool:
        return _as_bool(value, False)

    @field_validator("inViewport", mode="before")
    @classmethod
    def _bool_viewport(cls, value: Any) -> bool:
        return _as_bool(value, True)


class PageSnapshot(BaseModel):
    model_config = {"extra": "ignore"}

    url: str = ""
    title: str = ""
    scrollY: float = 0
    scrollHeight: float = 0
    viewportHeight: float = 0
    elements: list[PageElement] = Field(default_factory=list)


class TaskClassification(BaseModel):
    """
    Agent 5's output, as the client received it.

    Every field is the client's word for now, which is why the route re-derives
    admission from it rather than trusting that the client checked.
    """

    model_config = {"extra": "ignore"}

    status: str = "feasible"
    intent_type: str = "specific_task"
    target_site: Optional[str] = None
    task_description: Optional[str] = None
    parameters: dict[str, str] = Field(default_factory=dict)
    confidence: float = 0.0
    message_for_user: Optional[str] = None

    @field_validator("status", mode="before")
    @classmethod
    def _status(cls, value: Any) -> str:
        text = _clip(value, 40, "feasible").strip() or "feasible"
        return text

    @field_validator("intent_type", mode="before")
    @classmethod
    def _intent_type(cls, value: Any) -> str:
        text = _clip(value, 40, "specific_task").strip() or "specific_task"
        return text

    @field_validator("target_site", "task_description", "message_for_user", mode="before")
    @classmethod
    def _optional_task_str(cls, value: Any) -> Optional[str]:
        if value is None or value == "":
            return None
        return _clip(value, 300, "") or None

    @field_validator("confidence", mode="before")
    @classmethod
    def _confidence(cls, value: Any) -> float:
        if value is None or value == "":
            return 0.0
        try:
            return float(value)
        except (TypeError, ValueError):
            return 0.0

    @field_validator("parameters", mode="before")
    @classmethod
    def _string_parameters(cls, value: Any) -> dict[str, str]:
        # Drop nulls / non-strings so profession/location from Agent 5 never 422
        # the planner when one slot is missing.
        if not isinstance(value, dict):
            return {}
        clean: dict[str, str] = {}
        for key, raw in value.items():
            if raw is None:
                continue
            if isinstance(raw, str):
                text = raw.strip()
            else:
                text = str(raw).strip()
            if text:
                clean[_clip(key, 80, "param") or "param"] = _clip(text, 500, "")
        return clean


class FieldBinding(BaseModel):
    """
    One authorised parameter, and the field on the page it belongs in.

    NO VALUE FIELD, BY CONSTRUCTION — the same guarantee `PageElement` gives on
    the snapshot side. The parameter's value is already in `task.parameters`;
    repeating it here would be a second copy to keep in sync and a second place
    for it to leak.
    """

    key: str = ""
    ref: str = ""
    label: str = ""

    @field_validator("key", mode="before")
    @classmethod
    def _key(cls, value: Any) -> str:
        return _clip(value, 80, "")

    @field_validator("ref", mode="before")
    @classmethod
    def _ref(cls, value: Any) -> str:
        # Was max_length=20 — real WebView refs occasionally exceed that and
        # 422'd the whole plan at step 0.
        return _clip(value, 80, "")

    @field_validator("label", mode="before")
    @classmethod
    def _label(cls, value: Any) -> str:
        return _clip(value, 200, "")


class PlanRequest(BaseModel):
    task: TaskClassification
    page: PageSnapshot
    # What has already been tried, so the planner can tell "this did not work"
    # from "this has not been tried".
    history: list[dict[str, Any]] = Field(default_factory=list)
    # Agent 6's reading of this page, when the client asked for one.
    analysis: Optional[dict[str, Any]] = None
    # What the user said since the last step: an answer to a question the agent
    # asked, or a new instruction about the page it is already on.
    #
    # BOUNDED HERE BECAUSE IT IS FREE TEXT. Everything else in this request is
    # structure the device derived; this is the one field a person typed. The
    # cap is well past any real instruction and well short of anything that
    # could crowd the page out of the prompt.
    user_input: Optional[str] = None
    # Which authorised parameter belongs in which field, worked out on the device
    # from the labels in the snapshot. Names and refs only — the values are
    # already in `task` and do not need sending twice.
    field_bindings: list[FieldBinding] = Field(default_factory=list, max_length=30)
    # A base64 JPEG of the visible page, when the device judged the text snapshot
    # was not enough. Optional by construction: a client that never sends one
    # gets exactly today's behaviour.
    #
    # NOT SENT EVERY STEP. A picture per step would cost more than the rate limit
    # it is meant to relieve — the device sends it when the element list is
    # ambiguous or an action repeated. See `NaviBrowserAgent`.
    screenshot: Optional[str] = None
    # Last chat turns (role + text) — session awareness for the planner.
    conversation: list[dict[str, Any]] = Field(default_factory=list, max_length=8)
    # Optional crawl orientation (device or server-filled).
    crawl_hints: Optional[dict[str, Any]] = None
    # True when this plan is the first on a freshly opened target_site.
    force_crawl_hints: bool = False
    # Recovery: skip Groq/Ollama/NVIDIA so a blind text plan is not retried —
    # Gemini (if up) or Mistral with screenshot answers instead.
    force_screenshot: bool = False
    # Refs that already failed with `covered` on this URL — planner must not
    # re-propose them.
    avoid_refs: list[str] = Field(default_factory=list, max_length=40)
    # Compact browser world model (fingerprints, forms, nav history). Optional.
    world_model: Optional[dict[str, Any]] = None
    # Compact user profile for capability-aware planning. Optional.
    user_profile: Optional[dict[str, Any]] = None
    # True when page adaptation CSS is currently applied on the device.
    adaptation_active: bool = False
    # Selectors currently hidden by adaptation — planner should not rely on them.
    hidden_selectors: list[str] = Field(default_factory=list, max_length=80)

    @field_validator("user_input", mode="before")
    @classmethod
    def _user_input(cls, value: Any) -> Optional[str]:
        if value is None or value == "":
            return None
        return _clip(value, 500, "") or None

    @field_validator("avoid_refs", mode="before")
    @classmethod
    def _avoid_refs(cls, value: Any) -> list[str]:
        if not value:
            return []
        if not isinstance(value, list):
            return []
        out: list[str] = []
        for item in value[:40]:
            text = str(item or "").strip()[:80]
            if text:
                out.append(text)
        return out

    @field_validator("screenshot", mode="before")
    @classmethod
    def _screenshot(cls, value: Any) -> Optional[str]:
        if value is None or value == "":
            return None
        # Drop oversized screenshots rather than 422 the whole plan — the
        # text snapshot is still enough to attempt a step.
        text = str(value)
        if len(text) > 1_500_000:
            print("[navi-agent] plan_screenshot_dropped", {"chars": len(text)})
            return None
        return text

    @field_validator("field_bindings", mode="before")
    @classmethod
    def _bindings(cls, value: Any) -> list:
        if not isinstance(value, list):
            return []
        return value[:30]

    @field_validator("conversation", mode="before")
    @classmethod
    def _conversation(cls, value: Any) -> list:
        if not isinstance(value, list):
            return []
        clean = []
        for turn in value[:8]:
            if not isinstance(turn, dict):
                continue
            role = _clip(turn.get("role"), 20, "user")
            text = _clip(turn.get("text"), 200, "")
            if text:
                clean.append({"role": role, "text": text})
        return clean


@router.post("/browser/plan")
async def plan_step(
    payload: PlanRequest,
    user: AuthenticatedUser = Depends(current_user),
) -> dict[str, Any]:
    if len(payload.page.elements) > MAX_ELEMENTS:
        raise HTTPException(
            status_code=413,
            detail=f"Page snapshot exceeds {MAX_ELEMENTS} interactive elements",
        )

    crawl_hints = payload.crawl_hints
    if crawl_hints is None:
        try:
            import crawl_hints as crawl_mod

            crawl_hints = crawl_mod.get_crawl_hints(
                payload.page.url or "",
                title=payload.page.title or "",
                element_count=len(payload.page.elements),
                force_new_site=bool(payload.force_crawl_hints),
            )
        except Exception as exc:  # noqa: BLE001
            print(f"[navi-agent] crawl_hints_skip {type(exc).__name__}: {exc}")
            crawl_hints = None

    try:
        action = browser_planner.plan_next_action(
            task=payload.task.model_dump(),
            page=payload.page.model_dump(),
            history=payload.history[-MAX_HISTORY:],
            analysis=payload.analysis,
            user_input=payload.user_input,
            field_bindings=[binding.model_dump() for binding in payload.field_bindings],
            screenshot=payload.screenshot,
            conversation=payload.conversation,
            crawl_hints=crawl_hints,
            force_screenshot=bool(payload.force_screenshot),
            avoid_refs=list(payload.avoid_refs or []),
            world_model=payload.world_model,
            user_profile=payload.user_profile,
            adaptation_active=bool(payload.adaptation_active),
            hidden_selectors=list(payload.hidden_selectors or []),
        )
    except browser_planner.PlanRefused as refused:
        # 200, not 4xx. The client asked a reasonable question and got a real
        # answer: this task will not be planned, and here is what to tell the
        # user. An error status would make a deliberate refusal look like a bug
        # and land in the retry path.
        print(
            "[navi-agent] plan_refused",
            {
                "reason": refused.reason,
                "site": payload.task.target_site,
                "task": payload.task.task_description,
            },
        )
        return {
            "refused": True,
            "reason": refused.reason,
            "message": refused.message,
        }

    return {"refused": False, "action": action}
