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

    def validate(self) -> None:
        if self.status not in VALID_STATUS:
            raise ValueError(f"invalid status: {self.status}")
        if self.intent_type not in VALID_INTENT:
            raise ValueError(f"invalid intent_type: {self.intent_type}")
        if not (0.0 <= self.confidence <= 1.0):
            raise ValueError(f"confidence out of range: {self.confidence}")
        if self.status in ("needs_clarification", "infeasible") and not self.message_for_user:
            raise ValueError(f"status={self.status} requires a message_for_user")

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
        )
        out.validate()
        return out
