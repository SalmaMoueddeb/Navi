"""
Output contract for Agent 5.

This is the fixed shape every caller (Agent 6, the chatbot delivery layer,
your own tests) can rely on. Keeping it a dataclass with a validate() step
means a malformed LLM response gets caught here instead of silently
propagating downstream.
"""

from dataclasses import dataclass, field, asdict
from typing import Optional, Dict, List

VALID_STATUS = {"feasible", "needs_clarification", "infeasible"}
VALID_INTENT = {"direct_navigation", "specific_task", "vague_task", "unclear"}

# What a step of a request may be. Closed set, because the planner prompt and
# the device's budget table both key off it — an invented verb would be silently
# unpriced and unplannable. Mirrors `SUB_GOAL_ACTIONS` in
# `apps/mobile/services/calculations/estimateStepBudget.js`.
VALID_SUB_GOAL_ACTIONS = {
    "navigate",
    "search",
    "filter",
    "sort",
    "open_result",
    "fill",
    "read",
    "fill_form",
    "click_filter",
    "select_option",
    "scroll",
    "confirm",
}

# A request longer than this is not a request, it is a session. The device
# clamps to the same ceiling.
MAX_SUB_GOALS = 8


def _clean_text(value, limit: int) -> Optional[str]:
    """Trimmed, length-capped, or None. Empty string is not a value."""
    if not isinstance(value, str):
        return None
    text = value.strip()
    return text[:limit] if text else None


def normalize_sub_goals(raw) -> List[dict]:
    """
    A model's `sub_goals` turned into something every consumer can rely on.

    WHAT IT GUARANTEES, because three places downstream assume all of it: a
    list of dicts, each with an int `order` starting at 1 and ascending, an
    `action` from `VALID_SUB_GOAL_ACTIONS`, a non-empty string `what`, and a
    bool `done`.

    WHY `order` IS REASSIGNED RATHER THAN TRUSTED. It is what the planner
    prompt numbers its `[FAIT]` / `[À FAIRE]` list by and what the device
    matches progress against. A model that emits 1, 2, 2 or skips 3 would give
    two steps the same identity — so the surviving entries are renumbered from
    their own order, and the model's numbering is used only for sorting.
    """
    if not isinstance(raw, list):
        return []

    cleaned: List[dict] = []
    for index, entry in enumerate(raw):
        if not isinstance(entry, dict):
            continue
        action = str(entry.get("action") or "").strip().lower()
        if action not in VALID_SUB_GOAL_ACTIONS:
            continue
        what = _clean_text(entry.get("what"), 200)
        if not what:
            continue
        try:
            stated_order = int(entry.get("order", index + 1))
        except (TypeError, ValueError):
            stated_order = index + 1
        cleaned.append(
            {
                "_sort": (stated_order, index),
                "action": action,
                "what": what,
                "description": _clean_text(entry.get("description"), 200) or what,
                "done": bool(entry.get("done", False)),
                "done_by": entry.get("done_by") if entry.get("done") else None,
                "evidence": _clean_text(entry.get("evidence"), 300),
            }
        )

    cleaned.sort(key=lambda item: item["_sort"])
    return [
        {
            "order": position + 1,
            "action": item["action"],
            "what": item["what"],
            "description": item.get("description") or item["what"],
            "done": item["done"],
            "done_by": item.get("done_by") if item["done"] else None,
            "evidence": item.get("evidence"),
        }
        for position, item in enumerate(cleaned[:MAX_SUB_GOALS])
    ]


@dataclass
class Agent5Output:
    status: str
    intent_type: str
    target_site: Optional[str] = None
    task_description: Optional[str] = None
    parameters: Dict[str, str] = field(default_factory=dict)
    confidence: float = 0.0
    message_for_user: Optional[str] = None
    proposed_options: List[str] = field(default_factory=list)

    # --- what the user actually asked for -------------------------------------
    #
    # WHY THESE EXIST. `task_description` + `parameters` describes ONE piece of
    # work. « Ouvre Wikipedia et cherche "Rome wars", puis ouvre le premier
    # lien » became `search_general` with `query = "Rome wars"`, and the second
    # goal was discarded here, before the browser agent ever started. The
    # planner then saw a results page with "search for Rome wars" as its only
    # instruction and did the only thing left: searched again.
    #
    # ALL THREE ARE OPTIONAL. Every existing caller, `from_dict` payload and
    # stored classification predates them, and a missing field must mean "we
    # were not told", never "there are no steps".
    #
    # `user_goal` is the user's own sentence, and it is INSTRUCTION, not page
    # content: it arrives from the device, and nothing a website says can reach
    # it. The rule that only `parameters` may be typed is unchanged.
    user_goal: Optional[str] = None
    success_criteria: Optional[str] = None
    # [{"order": 1, "action": "search", "what": "Rome wars", "done": False}, …]
    sub_goals: List[dict] = field(default_factory=list)

    def validate(self) -> None:
        if self.status not in VALID_STATUS:
            raise ValueError(f"invalid status: {self.status}")
        if self.intent_type not in VALID_INTENT:
            raise ValueError(f"invalid intent_type: {self.intent_type}")
        if not (0.0 <= self.confidence <= 1.0):
            raise ValueError(f"confidence out of range: {self.confidence}")
        if self.status in ("needs_clarification", "infeasible") and not self.message_for_user:
            raise ValueError(f"status={self.status} requires a message_for_user")

    def __post_init__(self) -> None:
        """
        Normalise `sub_goals` on every construction path, including direct ones.

        DROPS BAD ENTRIES RATHER THAN RAISING, unlike `validate`. The other
        fields are the contract — a bad `status` means we do not understand the
        response at all. `sub_goals` is an enrichment: a model that returns four
        good steps and one malformed one should give the user four steps, not an
        error. Raising here would turn a partial win into a total failure of the
        request.
        """
        self.sub_goals = normalize_sub_goals(self.sub_goals)
        self.user_goal = _clean_text(self.user_goal, 500)
        self.success_criteria = _clean_text(self.success_criteria, 300)

    def to_dict(self) -> dict:
        return asdict(self)

    @staticmethod
    def from_dict(data: dict) -> "Agent5Output":
        out = Agent5Output(
            status=data.get("status", "infeasible"),
            intent_type=data.get("intent_type", "unclear"),
            target_site=data.get("target_site"),
            task_description=data.get("task_description"),
            parameters=data.get("parameters") or {},
            confidence=float(data.get("confidence", 0.0)),
            message_for_user=data.get("message_for_user"),
            proposed_options=data.get("proposed_options") or [],
            user_goal=data.get("user_goal"),
            success_criteria=data.get("success_criteria"),
            sub_goals=data.get("sub_goals") or [],
        )
        out.validate()
        return out
