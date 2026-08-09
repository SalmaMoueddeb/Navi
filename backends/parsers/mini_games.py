"""
Mini-game session -> capability rows.

Mirrors `apps/mobile/services/NaviCapabilitySync.js` exactly, and must keep
mirroring it: the client derives the same rows locally to adapt before it has
an account, so a divergence here means the interface changes the moment the
first sync lands, for no reason the user did anything to cause.

TREMOR IS IN DEGREES, THE COLUMN IS A RATIO. `tilt-labyrinth.tremorAmplitude`
is tilt RMS in degrees — a real capture recorded 8.458 — while
`capability_types.tremor_index` declares min 0 / max 1. It is mapped through
the same bounds the on-device passive detector uses, so a tremor measured in a
game and one measured in the background are the same number rather than two
scales sharing a row.
"""

from typing import Any, Optional

# Matches INDEX_MIN_DEG / INDEX_MAX_DEG in
# apps/mobile/services/calculations/tremorDetection.js. The upper bound is set
# from real captured onboarding data.
TREMOR_INDEX_MIN_DEG = 0.35
TREMOR_INDEX_MAX_DEG = 6.0


def _clamp01(value: Any) -> Optional[float]:
    if not isinstance(value, (int, float)):
        return None
    return round(max(0.0, min(1.0, float(value))), 3)


def tremor_index_from_amplitude_deg(amplitude_deg: Any) -> Optional[float]:
    if not isinstance(amplitude_deg, (int, float)):
        return None
    if amplitude_deg < TREMOR_INDEX_MIN_DEG:
        # Below the detection threshold is a flat zero: "no tremor found" is
        # not "a little tremor".
        return 0.0
    span = TREMOR_INDEX_MAX_DEG - TREMOR_INDEX_MIN_DEG
    return _clamp01((amplitude_deg - TREMOR_INDEX_MIN_DEG) / span)


def _game_data(session: dict, game_id: str) -> Optional[dict]:
    for game in session.get("games") or []:
        if not game or game.get("gameId") != game_id:
            continue
        # A skipped game carries empty data. Absent is not zero — treating it
        # as a reading would record the worst case as confident knowledge.
        if game.get("skipped") or not game.get("completed"):
            return None
        return game.get("data") or None
    return None


def capabilities_from_mini_games(session: dict) -> list[dict]:
    """
    Always `stable`: one measurement under test conditions, with nothing to
    compare it against. Claiming a direction from a single reading would be
    inventing evidence.
    """
    rows: list[dict] = []

    def add(name: str, value: Optional[float]) -> None:
        if value is not None:
            rows.append({"name": name, "value": value, "trend": "stable"})

    follow_path = _game_data(session, "follow-path")
    reading = _game_data(session, "reading-challenge")
    pattern = _game_data(session, "pattern-detective")
    tilt = _game_data(session, "tilt-labyrinth")

    if follow_path:
        add("motor_precision", _clamp01(follow_path.get("dragPrecision")))
    if reading:
        add("reading_comfort", _clamp01(reading.get("readingComfortScore")))
    if pattern:
        add("detail_processing_affinity", _clamp01(pattern.get("detailProcessingAffinity")))
    if tilt:
        add("tremor_index", tremor_index_from_amplitude_deg(tilt.get("tremorAmplitude")))

    return rows
