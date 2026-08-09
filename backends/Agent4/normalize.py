"""
normalize.py — Evidence routing and normalization layer.

Accepts an EvidenceSourcesPayload and routes each source to its
parser, producing a flat list of NormalizedSignals sorted by timestamp.
"""

from datetime import datetime
from typing import List

from models import NormalizedSignal, SOURCE_WEIGHT_CAPS, SourceType
from schemas import EvidenceSourcesPayload
from parsers.communication import parse_communication_output
from parsers.eye_tracking import parse_eye_tracking_output
from parsers.game_telemetry import parse_game_telemetry
from parsers.user_state import parse_user_state_output


# Map source strings to parser functions
_SOURCE_PARSERS = {
    "game_telemetry": parse_game_telemetry,
    "communication_agent": parse_communication_output,
    "eye_tracking": parse_eye_tracking_output,
    "user_state": parse_user_state_output,
}


def _apply_weight_cap(signal: NormalizedSignal) -> NormalizedSignal:
    """Clamp a signal's confidence to the source weight cap."""
    cap = SOURCE_WEIGHT_CAPS.get(signal.source, 0.05)
    if signal.confidence > cap:
        signal.confidence = cap
    return signal


def normalize_evidence(payload: EvidenceSourcesPayload) -> List[NormalizedSignal]:
    """
    Route each evidence source to its parser and return a flat,
    weight-capped, timestamp-sorted list of NormalizedSignals.
    """
    all_signals: List[NormalizedSignal] = []
    now = datetime.utcnow()

    for source_entry in payload.evidence_sources:
        source_name = source_entry.source
        data = source_entry.data

        parser = _SOURCE_PARSERS.get(source_name)
        if parser is None:
            # Unknown source — skip silently
            continue

        # Extract timestamp from data if available
        ts_raw = data.get("completedAt") or data.get("timestamp")
        if ts_raw:
            try:
                ts = datetime.utcfromtimestamp(int(ts_raw) / 1000)
            except (ValueError, TypeError, OSError):
                ts = now
        else:
            ts = now

        signals = parser(data, ts)
        all_signals.extend(signals)

    # Apply weight caps and sort by timestamp
    all_signals = [_apply_weight_cap(s) for s in all_signals]
    all_signals.sort(key=lambda s: s.timestamp.replace(tzinfo=None))

    return all_signals
