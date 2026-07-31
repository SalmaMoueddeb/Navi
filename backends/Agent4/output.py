"""
output.py — Build the ProfileHandoff structure for downstream consumers.

Takes a CurrentProfile and the signals that were merged into it,
and constructs the full handoff payload.
"""

from datetime import datetime
from typing import List, Dict, Any

from models import CurrentProfile, NormalizedSignal, ProfileHandoff, PlatformScope


def build_handoff(profile: CurrentProfile, signals: List[NormalizedSignal] = None) -> ProfileHandoff:
    """
    Construct a ProfileHandoff from the current profile state and
    the signals that contributed to it.
    """
    if signals is None:
        signals = []

    confidence_by_field: Dict[str, float] = {}
    source_by_field: Dict[str, str] = {}
    locks: Dict[str, bool] = {}
    cooldowns: Dict[str, Any] = {}
    recovery_states: Dict[str, int] = {}

    for field_name, field in profile.profile.items():
        confidence_by_field[field_name] = field.confidence
        source_by_field[field_name] = field.source.value
        locks[field_name] = field.locked
        cooldowns[field_name] = field.cooldown_until.isoformat() if field.cooldown_until else None
        recovery_states[field_name] = field.recovery_stage

    # Build platform hints from signals
    platform_hints: Dict[str, List[str]] = {}
    for signal in signals:
        if signal.field_name not in platform_hints:
            platform_hints[signal.field_name] = []
        scope_value = signal.platform_scope.value
        if scope_value not in platform_hints[signal.field_name]:
            platform_hints[signal.field_name].append(scope_value)

    # Build summary signals (condensed, non-PII)
    summary_signals: List[Dict[str, Any]] = [
        {
            "source": s.source.value,
            "signal_type": s.signal_type,
            "field_name": s.field_name,
            "value": s.value,
            "confidence": s.confidence,
            "timestamp": s.timestamp.isoformat(),
            "platform_scope": s.platform_scope.value,
        }
        for s in signals
    ]

    return ProfileHandoff(
        profile_version=profile.profile_version,
        generated_at=profile.generated_at,
        user_context=profile.user_context,
        profile=profile.profile,
        confidence_by_field=confidence_by_field,
        source_by_field=source_by_field,
        locks=locks,
        cooldowns=cooldowns,
        recovery_states=recovery_states,
        platform_hints=platform_hints,
        summary_signals=summary_signals,
    )
