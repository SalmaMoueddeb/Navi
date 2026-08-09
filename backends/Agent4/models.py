"""
models.py — Core Pydantic models for the Navi profiling agent.

Schema version: 2.0
All domain models live here. API-layer schemas (request/response) stay in schemas.py.
"""

from enum import Enum
from typing import Dict, Any, List, Optional
from datetime import datetime
from pydantic import BaseModel, Field, computed_field


# ---------------------------------------------------------------------------
# Enums
# ---------------------------------------------------------------------------

class SourceType(str, Enum):
    """How a profile value was established."""
    EXPLICIT = "explicit"
    FEEDBACK_KEEP = "feedback_keep"
    FEEDBACK_UNDO = "feedback_undo"
    PASSIVE = "passive"
    CALIBRATION_GAME = "calibration_game"
    EYE_TRACKING = "eye_tracking"
    COMMUNICATION_AGENT = "communication_agent"


class PlatformScope(str, Enum):
    """Which platform a signal applies to."""
    WEB = "web"
    MOBILE_IOS = "mobile_ios"
    MOBILE_ANDROID = "mobile_android"
    ALL = "all"


# ---------------------------------------------------------------------------
# Source weight caps (requirement #5)
# ---------------------------------------------------------------------------

SOURCE_WEIGHT_CAPS: Dict[SourceType, float] = {
    SourceType.EXPLICIT: 1.0,
    SourceType.FEEDBACK_KEEP: 1.0,
    SourceType.FEEDBACK_UNDO: 1.0,
    SourceType.CALIBRATION_GAME: 0.7,
    SourceType.PASSIVE: 0.05,
    SourceType.EYE_TRACKING: 0.05,
    SourceType.COMMUNICATION_AGENT: 0.05,
}


# ---------------------------------------------------------------------------
# Canonical normalized signal (requirement #2)
# ---------------------------------------------------------------------------

class NormalizedSignal(BaseModel):
    """Canonical contract for all incoming evidence after parsing."""
    source: SourceType
    signal_type: str = Field(..., description="Category, e.g. 'motor_precision', 'reading_effort'")
    field_name: str = Field(..., description="Target profile field, e.g. 'touch_target', 'font_scale'")
    value: Any = Field(..., description="Suggested value for the profile field")
    confidence: float = Field(..., ge=0.0, le=1.0, description="Pre-weighted confidence")
    timestamp: datetime
    platform_scope: PlatformScope = Field(default=PlatformScope.ALL)
    evidence: Dict[str, Any] = Field(default_factory=dict, description="Non-PII evidence summary")
    metadata: Dict[str, Any] = Field(default_factory=dict, description="Optional extra context")


# ---------------------------------------------------------------------------
# Profile field (requirement #4)
# ---------------------------------------------------------------------------

class ProfileField(BaseModel):
    """A single profile field with confidence tracking and user-agency controls."""
    value: Any = Field(..., description="The calculated or selected value for this field.")
    confidence: float = Field(..., ge=0.0, le=1.0, description="Confidence score from 0.0 to 1.0.")
    source: SourceType = Field(..., description="The dominant source type that established this value.")
    locked: bool = Field(default=False, description="If true, the field cannot be automatically updated by passive signals.")
    last_updated_at: datetime = Field(default_factory=datetime.utcnow)
    cooldown_until: Optional[datetime] = Field(default=None, description="If set, passive updates are ignored until this time.")
    recovery_stage: int = Field(default=0, description="0=normal, 1=needs first confirmation, 2=needs second confirmation")

    @computed_field
    @property
    def inactivity_days(self) -> int:
        """Days since last update. Computed, not stored."""
        last_naive = self.last_updated_at.replace(tzinfo=None)
        return (datetime.utcnow() - last_naive).days


# Supported profile field names (requirement #4)
SUPPORTED_PROFILE_FIELDS = [
    "font_scale",
    "font_family",
    "contrast",
    "touch_target",
    "pacing",
    "navigation_density",
    "input_modality",
    "voice_support",
    "reading_effort",
    "visual_load",
    "gaze_confidence",
    "gesture_precision",
    "text_density_preference",
    "line_height_preference",
]


# ---------------------------------------------------------------------------
# User context
# ---------------------------------------------------------------------------

class UserContext(BaseModel):
    user_id: str
    device_type: str
    os_version: str


# ---------------------------------------------------------------------------
# Current profile
# ---------------------------------------------------------------------------

class CurrentProfile(BaseModel):
    profile_version: str = Field(default="2.0")
    generated_at: datetime = Field(default_factory=datetime.utcnow)
    user_context: UserContext
    profile: Dict[str, ProfileField] = Field(default_factory=dict, description="Map of field names to profile fields.")


# ---------------------------------------------------------------------------
# Profile handoff (requirement #7)
# ---------------------------------------------------------------------------

class ProfileHandoff(BaseModel):
    """Full output structure for downstream consumers (LLM, UI adaptation agent)."""
    profile_version: str
    generated_at: datetime
    user_context: UserContext
    profile: Dict[str, ProfileField]
    confidence_by_field: Dict[str, float] = Field(default_factory=dict)
    source_by_field: Dict[str, str] = Field(default_factory=dict)
    locks: Dict[str, bool] = Field(default_factory=dict)
    cooldowns: Dict[str, Optional[datetime]] = Field(default_factory=dict)
    recovery_states: Dict[str, int] = Field(default_factory=dict)
    platform_hints: Dict[str, List[str]] = Field(default_factory=dict)
    summary_signals: List[Dict[str, Any]] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# Sync event (legacy compat — maps to NormalizedSignal internally)
# ---------------------------------------------------------------------------

class SyncEvent(BaseModel):
    """Legacy event format from the original sync protocol."""
    field_name: str
    value: Any
    source: SourceType
    timestamp: datetime = Field(default_factory=datetime.utcnow)


# ---------------------------------------------------------------------------
# Validation schema
# ---------------------------------------------------------------------------

class FieldValidation(BaseModel):
    allowed_types: List[str]
    min_value: Optional[float] = None
    max_value: Optional[float] = None
    allowed_values: Optional[List[Any]] = None
    high_stakes: bool = False


class ValidationSchema(BaseModel):
    version: str
    fields: Dict[str, FieldValidation]
