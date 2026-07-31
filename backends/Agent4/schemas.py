"""
schemas.py — API-layer schemas for FastAPI endpoints.

Core domain models live in models.py. This file contains
request/response schemas and re-exports for backward compatibility.
"""

from typing import Dict, Any, List, Optional
from datetime import datetime
from pydantic import BaseModel, Field

# Re-export core models so existing imports still work
from models import (
    SourceType,
    PlatformScope,
    ProfileField,
    UserContext,
    CurrentProfile,
    SyncEvent,
    NormalizedSignal,
    ProfileHandoff,
    FieldValidation,
    ValidationSchema,
    SOURCE_WEIGHT_CAPS,
    SUPPORTED_PROFILE_FIELDS,
)


# ---------------------------------------------------------------------------
# Request schemas
# ---------------------------------------------------------------------------

class SyncMessage(BaseModel):
    """Legacy sync protocol: explicit field events."""
    request_id: str
    timestamp: datetime
    events: List[SyncEvent]


class SignalSource(BaseModel):
    """One evidence source inside an EvidenceSourcesPayload."""
    source: str
    data: Dict[str, Any]


class EvidenceSourcesPayload(BaseModel):
    """Unified evidence ingestion payload — the primary input format."""
    evidence_sources: List[SignalSource]


# ---------------------------------------------------------------------------
# UI metrics (used by LLM output / TaskBundle)
# ---------------------------------------------------------------------------

class UIMetrics(BaseModel):
    """Concrete pixel/CSS/token values the execution agent should apply."""
    touch_target_min_px: Optional[int] = Field(default=None, description="Minimum touch target size in pixels (WCAG 2.2 recommends 24x24, ideally 44x44).")
    font_size_px: Optional[int] = Field(default=None, description="Base font size in pixels.")
    font_scale_factor: Optional[float] = Field(default=None, description="Multiplier applied to the base font size (e.g. 1.2).")
    line_height_factor: Optional[float] = Field(default=None, description="Line-height multiplier for readability (e.g. 1.5).")
    letter_spacing_px: Optional[float] = Field(default=None, description="Letter spacing in pixels.")
    contrast_ratio_min: Optional[float] = Field(default=None, description="Minimum WCAG contrast ratio (e.g. 4.5 for AA, 7.0 for AAA).")
    background_color_hex: Optional[str] = Field(default=None, description="Background color as hex (e.g. #1A1A2E).")
    foreground_color_hex: Optional[str] = Field(default=None, description="Text/foreground color as hex (e.g. #E0E0FF).")
    accent_color_hex: Optional[str] = Field(default=None, description="Interactive/accent color as hex (e.g. #7B61FF).")
    icon_size_px: Optional[int] = Field(default=None, description="Icon size in pixels.")
    spacing_unit_px: Optional[int] = Field(default=None, description="Base spacing unit in pixels (e.g. 8 for an 8px grid).")
    button_padding_px: Optional[str] = Field(default=None, description="Button padding as CSS shorthand (e.g. '12px 24px').")
    border_radius_px: Optional[int] = Field(default=None, description="Border radius for interactive elements in pixels.")
    animation_duration_ms: Optional[int] = Field(default=None, description="Transition/animation duration in milliseconds (0 = motion off).")
    focus_ring_width_px: Optional[int] = Field(default=None, description="Keyboard focus ring width in pixels.")
    input_modality: Optional[str] = Field(default=None, description="Primary input mode: 'touch', 'keyboard', 'voice', 'pointer'.")
    platform: Optional[str] = Field(default=None, description="Target platform: 'mobile_ios', 'mobile_android', 'web', 'extension'.")


# ---------------------------------------------------------------------------
# Task / TaskBundle (LLM output)
# ---------------------------------------------------------------------------

class ProfileTask(BaseModel):
    action: str = Field(..., description="The instruction for the UI (e.g. 'Increase contrast to high')")
    rationale: str = Field(..., description="Plain-language reason for the change.")
    requires_confirmation: bool = Field(..., description="True if this is a high-stakes action needing user approval.")
    field_name: str
    new_value: Any
    metrics_pc: Optional[UIMetrics] = Field(default=None, description="Concrete UI metric values to apply for PC/Web sizes.")
    metrics_mobile: Optional[UIMetrics] = Field(default=None, description="Concrete UI metric values to apply for Mobile sizes.")
    platform_adjustment_note: Optional[str] = Field(default=None, description="Mention how the metrics were adjusted to match PC vs Mobile sizes.")


class TaskBundle(BaseModel):
    profile_version: str
    generated_at: datetime
    tasks: List[ProfileTask]
