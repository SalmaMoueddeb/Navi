"""
validation.py — JSON schema validation for the profiling pipeline.

Validates:
- Raw evidence inputs
- Normalized signals
- Merged profiles
- Profile-to-task handoff payloads
"""

from typing import Any, Dict
from pydantic import ValidationError

from models import (
    NormalizedSignal,
    CurrentProfile,
    ProfileHandoff,
    SUPPORTED_PROFILE_FIELDS,
    FieldValidation,
    ValidationSchema,
)
from schemas import EvidenceSourcesPayload


# ---------------------------------------------------------------------------
# Full validation schema with all 13 profile fields
# ---------------------------------------------------------------------------

FULL_VALIDATION_SCHEMA = ValidationSchema(
    version="2.0",
    fields={
        "font_scale": FieldValidation(allowed_types=["float", "int"], min_value=0.5, max_value=3.0, high_stakes=False),
        "font_family": FieldValidation(allowed_types=["string"], allowed_values=["system", "atkinson", "dyslexia", "opendyslexic"], high_stakes=False),
        "contrast": FieldValidation(allowed_types=["string"], allowed_values=["low", "normal", "high"], high_stakes=False),
        "touch_target": FieldValidation(allowed_types=["string"], allowed_values=["normal", "medium", "large"], high_stakes=False),
        "pacing": FieldValidation(allowed_types=["string"], allowed_values=["slow", "normal", "fast"], high_stakes=False),
        "navigation_density": FieldValidation(allowed_types=["string"], allowed_values=["sparse", "normal", "dense"], high_stakes=False),
        "input_modality": FieldValidation(allowed_types=["string"], allowed_values=["touch", "keyboard", "voice", "pointer"], high_stakes=True),
        "voice_support": FieldValidation(allowed_types=["bool"], high_stakes=True),
        "reading_effort": FieldValidation(allowed_types=["float"], min_value=0.0, max_value=1.0, high_stakes=False),
        "visual_load": FieldValidation(allowed_types=["float"], min_value=0.0, max_value=1.0, high_stakes=False),
        "gaze_confidence": FieldValidation(allowed_types=["float"], min_value=0.0, max_value=1.0, high_stakes=False),
        "gesture_precision": FieldValidation(allowed_types=["float"], min_value=0.0, max_value=1.0, high_stakes=False),
        "text_density_preference": FieldValidation(allowed_types=["string"], allowed_values=["sparse", "normal", "dense"], high_stakes=False),
        "line_height_preference": FieldValidation(allowed_types=["float"], min_value=1.0, max_value=2.5, high_stakes=False),
    }
)


# ---------------------------------------------------------------------------
# Validation functions
# ---------------------------------------------------------------------------

def validate_evidence_input(data: Dict[str, Any]) -> bool:
    """Validate a raw evidence payload against EvidenceSourcesPayload schema."""
    try:
        EvidenceSourcesPayload.model_validate(data)
        return True
    except ValidationError:
        return False


def validate_normalized_signal(signal_data: Any) -> bool:
    """Validate a NormalizedSignal instance or dict."""
    try:
        if isinstance(signal_data, NormalizedSignal):
            # Re-validate the instance
            NormalizedSignal.model_validate(signal_data.model_dump())
        else:
            NormalizedSignal.model_validate(signal_data)
        return True
    except ValidationError:
        return False


def validate_profile(profile_data: Any) -> bool:
    """Validate a CurrentProfile instance or dict."""
    try:
        if isinstance(profile_data, CurrentProfile):
            CurrentProfile.model_validate(profile_data.model_dump(mode="json"))
        else:
            CurrentProfile.model_validate(profile_data)
        return True
    except ValidationError:
        return False


def validate_handoff(handoff_data: Any) -> bool:
    """Validate a ProfileHandoff instance or dict."""
    try:
        if isinstance(handoff_data, ProfileHandoff):
            ProfileHandoff.model_validate(handoff_data.model_dump(mode="json"))
        else:
            ProfileHandoff.model_validate(handoff_data)
        return True
    except ValidationError:
        return False
