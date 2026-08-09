"""
engine.py — Core profile merge engine.

Contains the deterministic merge math. This is the source of truth for
how profile fields are updated. No LLM logic belongs here.

Functions preserved from v1.0:
    apply_decay, get_reinforcement_multiplier, _advance_recovery,
    process_event, merge_profile

Functions added in v2.0:
    _source_type_for_signal, process_signal, merge_signals
"""

from datetime import datetime, timedelta
from typing import List

from models import (
    ProfileField,
    CurrentProfile,
    SyncEvent,
    NormalizedSignal,
    ValidationSchema,
    SourceType,
    SUPPORTED_PROFILE_FIELDS,
)


# ---------------------------------------------------------------------------
# Core math (preserved from v1.0)
# ---------------------------------------------------------------------------

def apply_decay(field: ProfileField, current_time: datetime):
    """Apply time-based confidence decay. Explicit/locked fields never decay."""
    if field.locked or field.source == SourceType.EXPLICIT:
        return  # Explicit choices never decay

    # Normalise to naive UTC so arithmetic works regardless of caller's tz-awareness
    current_naive = current_time.replace(tzinfo=None)
    last_naive = field.last_updated_at.replace(tzinfo=None)
    inactivity_days = (current_naive - last_naive).days

    # Inactivity boundaries
    grace_window = 7
    stale_window = 14
    very_stale_window = 30

    if inactivity_days > grace_window and inactivity_days <= stale_window:
        field.confidence = max(0.0, field.confidence - 0.1)
        field.recovery_stage = 1
    elif inactivity_days > stale_window and inactivity_days <= very_stale_window:
        field.confidence = max(0.0, field.confidence - 0.2)
        field.recovery_stage = 1
    elif inactivity_days > very_stale_window:
        field.confidence = max(0.0, field.confidence - 0.3)
        field.recovery_stage = 1


def get_reinforcement_multiplier(field: ProfileField) -> float:
    """Recovery-stage-aware reinforcement multiplier."""
    if field.recovery_stage == 1:
        return 0.25
    elif field.recovery_stage == 2:
        return 0.5
    return 1.0


def _advance_recovery(field: ProfileField):
    """Advance the recovery state machine: 0→1→2→0."""
    if field.recovery_stage == 1:
        field.recovery_stage = 2
    elif field.recovery_stage == 2:
        field.recovery_stage = 0


def process_event(field: ProfileField, event: SyncEvent, validation: ValidationSchema):
    """Process a single SyncEvent against an existing field. (v1.0 API)"""
    # Apply time-based decay first
    apply_decay(field, event.timestamp)

    if field.locked:
        # Locked fields don't get updated by passive or feedback unless it's an explicit override
        if event.source == SourceType.EXPLICIT:
            field.value = event.value
            field.confidence = 1.0
            field.last_updated_at = event.timestamp
        return

    if field.cooldown_until and event.timestamp < field.cooldown_until:
        if event.source == SourceType.PASSIVE:
            return  # Ignore passive updates during cooldown

    if event.source == SourceType.EXPLICIT:
        field.value = event.value
        field.confidence = 1.0
        field.locked = True
        field.source = SourceType.EXPLICIT
        field.recovery_stage = 0
        field.last_updated_at = event.timestamp
        return

    multiplier = get_reinforcement_multiplier(field)

    if event.source == SourceType.FEEDBACK_UNDO:
        field.confidence = max(0.0, field.confidence - 0.4)
        field.cooldown_until = event.timestamp + timedelta(days=7)
        field.recovery_stage = 0
    elif event.source == SourceType.FEEDBACK_KEEP:
        if event.value == field.value:
            field.confidence = min(1.0, field.confidence + (0.2 * multiplier))
            _advance_recovery(field)
    elif event.source == SourceType.PASSIVE:
        if event.value == field.value:
            # Agreement
            field.confidence = min(1.0, field.confidence + (0.1 * multiplier))
            _advance_recovery(field)
        else:
            # Disagreement (quantized updates could happen here)
            field.confidence = max(0.0, field.confidence - 0.05)

    # Update field value if confidence of new value is theoretically higher or if current dropped to 0
    if field.confidence == 0.0 and event.source != SourceType.FEEDBACK_UNDO:
        field.value = event.value
        field.confidence = 0.1 * multiplier
        field.source = event.source

    field.last_updated_at = event.timestamp


def merge_profile(profile: CurrentProfile, events: List[SyncEvent], validation: ValidationSchema):
    """Merge a list of SyncEvents into the profile. (v1.0 API, preserved)"""
    for event in events:
        if event.field_name not in validation.fields:
            continue

        if event.field_name not in profile.profile:
            # Initialize new field
            conf = 1.0 if event.source == SourceType.EXPLICIT else 0.1
            profile.profile[event.field_name] = ProfileField(
                value=event.value,
                confidence=conf,
                source=event.source,
                locked=(event.source == SourceType.EXPLICIT),
                last_updated_at=event.timestamp
            )
        else:
            process_event(profile.profile[event.field_name], event, validation)

    if events:
        profile.generated_at = max(e.timestamp for e in events)


# ---------------------------------------------------------------------------
# v2.0 additions — NormalizedSignal support
# ---------------------------------------------------------------------------

# Map extended source types to the base SourceType categories for merge logic
_PASSIVE_LIKE_SOURCES = {
    SourceType.PASSIVE,
    SourceType.EYE_TRACKING,
    SourceType.COMMUNICATION_AGENT,
}

_CALIBRATION_SOURCES = {
    SourceType.CALIBRATION_GAME,
}


def process_signal(field: ProfileField, signal: NormalizedSignal, validation: ValidationSchema):
    """
    Process a NormalizedSignal against an existing field.

    Maps signal source types to the existing merge logic categories:
    - EXPLICIT, FEEDBACK_KEEP, FEEDBACK_UNDO → handled directly
    - CALIBRATION_GAME → treated like a weighted passive signal
    - EYE_TRACKING, COMMUNICATION_AGENT, PASSIVE → passive path
    """
    # Apply time-based decay first
    apply_decay(field, signal.timestamp)

    if field.locked:
        if signal.source == SourceType.EXPLICIT:
            field.value = signal.value
            field.confidence = 1.0
            field.last_updated_at = signal.timestamp
        return

    if field.cooldown_until and signal.timestamp < field.cooldown_until:
        if signal.source in _PASSIVE_LIKE_SOURCES or signal.source in _CALIBRATION_SOURCES:
            return  # Ignore non-explicit updates during cooldown

    if signal.source == SourceType.EXPLICIT:
        field.value = signal.value
        field.confidence = 1.0
        field.locked = True
        field.source = SourceType.EXPLICIT
        field.recovery_stage = 0
        field.last_updated_at = signal.timestamp
        return

    if signal.source == SourceType.FEEDBACK_UNDO:
        field.confidence = max(0.0, field.confidence - 0.4)
        field.cooldown_until = signal.timestamp + timedelta(days=7)
        field.recovery_stage = 0
        field.last_updated_at = signal.timestamp
        return

    if signal.source == SourceType.FEEDBACK_KEEP:
        multiplier = get_reinforcement_multiplier(field)
        if signal.value == field.value:
            field.confidence = min(1.0, field.confidence + (0.2 * multiplier))
            _advance_recovery(field)
        field.last_updated_at = signal.timestamp
        return

    # Calibration game or passive-like sources
    multiplier = get_reinforcement_multiplier(field)

    if signal.source in _CALIBRATION_SOURCES:
        # Calibration games get their pre-weighted confidence as the boost
        boost = signal.confidence * multiplier
        if signal.value == field.value:
            field.confidence = min(1.0, field.confidence + boost)
            _advance_recovery(field)
        else:
            # Calibration disagrees — stronger disagreement than passive
            field.confidence = max(0.0, field.confidence - (boost * 0.5))
    else:
        # Passive-like sources (eye_tracking, communication_agent, passive)
        if signal.value == field.value:
            field.confidence = min(1.0, field.confidence + (signal.confidence * multiplier))
            _advance_recovery(field)
        else:
            field.confidence = max(0.0, field.confidence - 0.05)

    # If confidence dropped to zero, adopt the new value
    if field.confidence == 0.0:
        field.value = signal.value
        field.confidence = signal.confidence * multiplier
        field.source = signal.source

    field.last_updated_at = signal.timestamp


def merge_signals(profile: CurrentProfile, signals: List[NormalizedSignal], validation: ValidationSchema):
    """
    Merge a list of NormalizedSignals into the profile. (v2.0 API)

    Same pattern as merge_profile but works with NormalizedSignals
    and supports all extended source types.
    """
    for signal in signals:
        if signal.field_name not in validation.fields:
            continue

        if signal.field_name not in profile.profile:
            # Initialize new field
            if signal.source == SourceType.EXPLICIT:
                conf = 1.0
            elif signal.source in _CALIBRATION_SOURCES:
                conf = signal.confidence
            else:
                conf = signal.confidence
            profile.profile[signal.field_name] = ProfileField(
                value=signal.value,
                confidence=conf,
                source=signal.source,
                locked=(signal.source == SourceType.EXPLICIT),
                last_updated_at=signal.timestamp
            )
        else:
            process_signal(profile.profile[signal.field_name], signal, validation)

    if signals:
        profile.generated_at = max(s.timestamp for s in signals)
