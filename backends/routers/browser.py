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
from pydantic import BaseModel, Field

import browser_planner
from auth import AuthenticatedUser, current_user

router = APIRouter(prefix="/api/v1", tags=["browser"])

# A page with more interactive elements than this is not a page the agent should
# be reasoning about element by element, and accepting an unbounded list is how a
# request becomes a denial of service.
MAX_ELEMENTS = 400
MAX_HISTORY = 40


class PageElement(BaseModel):
    ref: str
    tag: str
    type: Optional[str] = None
    role: Optional[str] = None
    name: Optional[str] = None
    label: str = ""
    # Whether, and how much — never what. See the module docstring.
    filled: bool = False
    valueLength: int = 0
    sensitive: bool = False
    disabled: bool = False
    inViewport: bool = True
    href: Optional[str] = None


class PageSnapshot(BaseModel):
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

    status: str
    intent_type: str
    target_site: Optional[str] = None
    task_description: Optional[str] = None
    parameters: dict[str, str] = Field(default_factory=dict)
    confidence: float = 0.0
    message_for_user: Optional[str] = None


class PlanRequest(BaseModel):
    task: TaskClassification
    page: PageSnapshot
    # What has already been tried, so the planner can tell "this did not work"
    # from "this has not been tried".
    history: list[dict[str, Any]] = Field(default_factory=list)
    # Agent 6's reading of this page, when the client asked for one.
    analysis: Optional[dict[str, Any]] = None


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
        )
    except browser_planner.PlanRefused as refused:
        # 200, not 4xx. The client asked a reasonable question and got a real
        # answer: this task will not be planned, and here is what to tell the
        # user. An error status would make a deliberate refusal look like a bug
        # and land in the retry path.
        return {
            "refused": True,
            "reason": refused.reason,
            "message": refused.message,
        }

    return {"refused": False, "action": action}
