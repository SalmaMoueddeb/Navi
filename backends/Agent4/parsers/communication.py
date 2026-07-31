"""
parsers/communication.py — Parse communication agent output into NormalizedSignals.

Maps communication-agent evidence to profile fields with passive-level weights (~0.03–0.04).
"""

from datetime import datetime
from typing import List, Dict, Any

from models import NormalizedSignal, SourceType, PlatformScope


def parse_communication_output(data: Dict[str, Any], timestamp: datetime) -> List[NormalizedSignal]:
    """
    Convert communication agent output into normalized signals.

    Expected input fields (all optional):
        comprehension_score: float (0–1)
        response_complexity: str ("low" | "medium" | "high")
        interaction_pace: str ("slow" | "normal" | "fast")
        preferred_modality: str ("touch" | "keyboard" | "voice" | "pointer")
        voice_preference: bool
    """
    signals: List[NormalizedSignal] = []

    # comprehension_score → reading_effort
    if "comprehension_score" in data:
        score = float(data["comprehension_score"])
        # Low comprehension → high reading effort
        reading_effort = round(1.0 - score, 4)
        signals.append(NormalizedSignal(
            source=SourceType.COMMUNICATION_AGENT,
            signal_type="comprehension",
            field_name="reading_effort",
            value=reading_effort,
            confidence=0.03,
            timestamp=timestamp,
            platform_scope=PlatformScope.ALL,
            evidence={"comprehension_score": score},
        ))

    # response_complexity → text_density_preference
    if "response_complexity" in data:
        complexity = data["response_complexity"]
        density_map = {"low": "sparse", "medium": "normal", "high": "dense"}
        density = density_map.get(str(complexity).lower(), "normal")
        signals.append(NormalizedSignal(
            source=SourceType.COMMUNICATION_AGENT,
            signal_type="response_complexity",
            field_name="text_density_preference",
            value=density,
            confidence=0.03,
            timestamp=timestamp,
            platform_scope=PlatformScope.ALL,
            evidence={"response_complexity": complexity},
        ))

    # interaction_pace → pacing
    if "interaction_pace" in data:
        pace = data["interaction_pace"]
        signals.append(NormalizedSignal(
            source=SourceType.COMMUNICATION_AGENT,
            signal_type="interaction_pace",
            field_name="pacing",
            value=str(pace).lower(),
            confidence=0.03,
            timestamp=timestamp,
            platform_scope=PlatformScope.ALL,
            evidence={"interaction_pace": pace},
        ))

    # preferred_modality → input_modality
    if "preferred_modality" in data:
        modality = data["preferred_modality"]
        signals.append(NormalizedSignal(
            source=SourceType.COMMUNICATION_AGENT,
            signal_type="preferred_modality",
            field_name="input_modality",
            value=str(modality).lower(),
            confidence=0.04,
            timestamp=timestamp,
            platform_scope=PlatformScope.ALL,
            evidence={"preferred_modality": modality},
        ))

    # voice_preference → voice_support
    if "voice_preference" in data:
        voice_pref = bool(data["voice_preference"])
        signals.append(NormalizedSignal(
            source=SourceType.COMMUNICATION_AGENT,
            signal_type="voice_preference",
            field_name="voice_support",
            value=voice_pref,
            confidence=0.04,
            timestamp=timestamp,
            platform_scope=PlatformScope.ALL,
            evidence={"voice_preference": voice_pref},
        ))

    return signals
