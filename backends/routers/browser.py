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
    # Whether, and how much — never what. See the module docstring.
    filled: bool = False
    valueLength: int = 0
    # <select> option index for the device no-progress fingerprint. Never text.
    selectedIndex: int = -1
    sensitive: bool = False
    disabled: bool = False
    inViewport: bool = True
    href: Optional[str] = None

    @field_validator("ref", mode="before")
    @classmethod
    def _ref(cls, value: Any) -> str:
        if value is None:
            return ""
        return str(value)

    @field_validator("tag", mode="before")
    @classmethod
    def _tag(cls, value: Any) -> str:
        if value is None or value == "":
            return "div"
        return str(value)

    @field_validator("label", mode="before")
    @classmethod
    def _label(cls, value: Any) -> str:
        if value is None:
            return ""
        return str(value)

    @field_validator("type", "role", "name", "href", mode="before")
    @classmethod
    def _optional_str(cls, value: Any) -> Optional[str]:
        if value is None or value == "":
            return None
        return str(value)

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

    status: str
    intent_type: str
    target_site: Optional[str] = None
    task_description: Optional[str] = None
    parameters: dict[str, str] = Field(default_factory=dict)
    confidence: float = 0.0
    message_for_user: Optional[str] = None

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
                clean[str(key)] = text
        return clean


class FieldBinding(BaseModel):
    """
    One authorised parameter, and the field on the page it belongs in.

    NO VALUE FIELD, BY CONSTRUCTION — the same guarantee `PageElement` gives on
    the snapshot side. The parameter's value is already in `task.parameters`;
    repeating it here would be a second copy to keep in sync and a second place
    for it to leak.
    """

    key: str = Field(max_length=80)
    ref: str = Field(max_length=20)
    label: str = Field(default="", max_length=120)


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
    user_input: Optional[str] = Field(default=None, max_length=500)
    # Which authorised parameter belongs in which field, worked out on the device
    # from the labels in the snapshot. Names and refs only — the values are
    # already in `task` and do not need sending twice.
    field_bindings: list[FieldBinding] = Field(default_factory=list, max_length=30)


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

    try:
        action = browser_planner.plan_next_action(
            task=payload.task.model_dump(),
            page=payload.page.model_dump(),
            history=payload.history[-MAX_HISTORY:],
            analysis=payload.analysis,
            user_input=payload.user_input,
            field_bindings=[binding.model_dump() for binding in payload.field_bindings],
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
