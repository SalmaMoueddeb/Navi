"""
parsers/game_telemetry.py — Parse game telemetry into NormalizedSignals.

Maps calibration game data to profile fields with calibration-level weight (~0.7).
Handles the four games: follow-path, reading-challenge, pattern-detective, tilt-labyrinth.
"""

from datetime import datetime
from typing import List, Dict, Any

from models import NormalizedSignal, SourceType, PlatformScope


def _parse_follow_path(game: Dict[str, Any], timestamp: datetime) -> List[NormalizedSignal]:
    """Parse 'follow-path' game data."""
    signals: List[NormalizedSignal] = []
    data = game.get("data", {})

    # dragPrecision → gesture_precision
    if "dragPrecision" in data:
        precision = float(data["dragPrecision"])
        signals.append(NormalizedSignal(
            source=SourceType.CALIBRATION_GAME,
            signal_type="motor_precision",
            field_name="gesture_precision",
            value=round(precision, 4),
            confidence=0.7,
            timestamp=timestamp,
            platform_scope=PlatformScope.ALL,
            evidence={"game": "follow-path", "dragPrecision": precision},
        ))

    # movementSmoothness → touch_target
    # Low smoothness = need bigger touch targets
    if "movementSmoothness" in data:
        smoothness = float(data["movementSmoothness"])
        # Scale: <0.7 smoothness = "large", 0.7-0.9 = "medium", >0.9 = "normal"
        target = "large" if smoothness < 0.7 else ("medium" if smoothness < 0.9 else "normal")
        signals.append(NormalizedSignal(
            source=SourceType.CALIBRATION_GAME,
            signal_type="movement_smoothness",
            field_name="touch_target",
            value=target,
            confidence=0.7,
            timestamp=timestamp,
            platform_scope=PlatformScope.ALL,
            evidence={"game": "follow-path", "movementSmoothness": smoothness},
        ))

    # tremorDetected → input_modality
    if data.get("tremorDetected"):
        signals.append(NormalizedSignal(
            source=SourceType.CALIBRATION_GAME,
            signal_type="tremor_detection",
            field_name="input_modality",
            value="voice",
            confidence=0.7,
            timestamp=timestamp,
            platform_scope=PlatformScope.ALL,
            evidence={"game": "follow-path", "tremorDetected": True},
        ))

    return signals


def _parse_reading_challenge(game: Dict[str, Any], timestamp: datetime) -> List[NormalizedSignal]:
    """Parse 'reading-challenge' game data."""
    signals: List[NormalizedSignal] = []
    data = game.get("data", {})

    # readingComfortScore → reading_effort
    if "readingComfortScore" in data:
        comfort = float(data["readingComfortScore"])
        # Low comfort = high reading effort
        reading_effort = round(1.0 - comfort, 4)
        signals.append(NormalizedSignal(
            source=SourceType.CALIBRATION_GAME,
            signal_type="reading_comfort",
            field_name="reading_effort",
            value=reading_effort,
            confidence=0.7,
            timestamp=timestamp,
            platform_scope=PlatformScope.ALL,
            evidence={"game": "reading-challenge", "readingComfortScore": comfort},
        ))

    # avgHesitation → font_scale
    if "avgHesitation" in data:
        hesitation = float(data["avgHesitation"])
        # Scale: >4s hesitation = need larger font
        font_scale = round(min(2.0, max(1.0, 1.0 + (hesitation - 2.0) * 0.15)), 2)
        signals.append(NormalizedSignal(
            source=SourceType.CALIBRATION_GAME,
            signal_type="reading_hesitation",
            field_name="font_scale",
            value=font_scale,
            confidence=0.7,
            timestamp=timestamp,
            platform_scope=PlatformScope.ALL,
            evidence={"game": "reading-challenge", "avgHesitation": hesitation},
        ))

    # accuracy → text_density_preference
    if "accuracy" in data:
        accuracy = float(data["accuracy"])
        density = "sparse" if accuracy < 0.4 else ("normal" if accuracy < 0.7 else "dense")
        signals.append(NormalizedSignal(
            source=SourceType.CALIBRATION_GAME,
            signal_type="reading_accuracy",
            field_name="text_density_preference",
            value=density,
            confidence=0.7,
            timestamp=timestamp,
            platform_scope=PlatformScope.ALL,
            evidence={"game": "reading-challenge", "accuracy": accuracy},
        ))

    # avgHesitation → line_height_preference
    if "avgHesitation" in data:
        hesitation = float(data["avgHesitation"])
        # High hesitation → need more line height
        line_height = round(min(1.8, max(1.4, 1.4 + (hesitation - 2.0) * 0.06)), 2)
        signals.append(NormalizedSignal(
            source=SourceType.CALIBRATION_GAME,
            signal_type="reading_line_height",
            field_name="line_height_preference",
            value=line_height,
            confidence=0.7,
            timestamp=timestamp,
            platform_scope=PlatformScope.ALL,
            evidence={"game": "reading-challenge", "avgHesitation": hesitation},
        ))

    return signals


def _parse_pattern_detective(game: Dict[str, Any], timestamp: datetime) -> List[NormalizedSignal]:
    """Parse 'pattern-detective' game data."""
    signals: List[NormalizedSignal] = []
    data = game.get("data", {})

    # detailProcessingAffinity → visual_load
    if "detailProcessingAffinity" in data:
        affinity = float(data["detailProcessingAffinity"])
        signals.append(NormalizedSignal(
            source=SourceType.CALIBRATION_GAME,
            signal_type="detail_processing",
            field_name="visual_load",
            value=round(1.0 - affinity, 4),
            confidence=0.7,
            timestamp=timestamp,
            platform_scope=PlatformScope.ALL,
            evidence={"game": "pattern-detective", "detailProcessingAffinity": affinity},
        ))

    # avgTimeToFind + missesCount → contrast
    if "avgTimeToFind" in data:
        time_to_find = float(data["avgTimeToFind"])
        misses = int(data.get("missesCount", 0))
        # High time + many misses → high contrast needed
        contrast_level = "high" if (time_to_find > 5.0 or misses > 10) else "normal"
        signals.append(NormalizedSignal(
            source=SourceType.CALIBRATION_GAME,
            signal_type="visual_search",
            field_name="contrast",
            value=contrast_level,
            confidence=0.7,
            timestamp=timestamp,
            platform_scope=PlatformScope.ALL,
            evidence={"game": "pattern-detective", "avgTimeToFind": time_to_find, "missesCount": misses},
        ))

    return signals


def _parse_tilt_labyrinth(game: Dict[str, Any], timestamp: datetime) -> List[NormalizedSignal]:
    """Parse 'tilt-labyrinth' game data."""
    signals: List[NormalizedSignal] = []
    data = game.get("data", {})

    # onPathRatio → gesture_precision
    if "onPathRatio" in data:
        on_path = float(data["onPathRatio"])
        signals.append(NormalizedSignal(
            source=SourceType.CALIBRATION_GAME,
            signal_type="path_tracking",
            field_name="gesture_precision",
            value=round(on_path, 4),
            confidence=0.7,
            timestamp=timestamp,
            platform_scope=PlatformScope.ALL,
            evidence={"game": "tilt-labyrinth", "onPathRatio": on_path},
        ))

    # tremorDetected → touch_target
    if data.get("tremorDetected"):
        amplitude = data.get("tremorAmplitude", 0)
        target = "large" if amplitude > 5.0 else "medium"
        signals.append(NormalizedSignal(
            source=SourceType.CALIBRATION_GAME,
            signal_type="tremor_detection",
            field_name="touch_target",
            value=target,
            confidence=0.7,
            timestamp=timestamp,
            platform_scope=PlatformScope.ALL,
            evidence={"game": "tilt-labyrinth", "tremorDetected": True, "tremorAmplitude": amplitude},
        ))

    # fatigueFlag → pacing
    if data.get("fatigueFlag"):
        signals.append(NormalizedSignal(
            source=SourceType.CALIBRATION_GAME,
            signal_type="fatigue",
            field_name="pacing",
            value="slow",
            confidence=0.7,
            timestamp=timestamp,
            platform_scope=PlatformScope.ALL,
            evidence={"game": "tilt-labyrinth", "fatigueFlag": True},
        ))

    # velocityVariance + onPathRatio → input_modality
    if "onPathRatio" in data and "velocityVariance" in data:
        on_path = float(data["onPathRatio"])
        variance = float(data["velocityVariance"])
        if on_path < 0.5 or variance > 30:
            signals.append(NormalizedSignal(
                source=SourceType.CALIBRATION_GAME,
                signal_type="input_difficulty",
                field_name="input_modality",
                value="voice",
                confidence=0.7,
                timestamp=timestamp,
                platform_scope=PlatformScope.ALL,
                evidence={"game": "tilt-labyrinth", "onPathRatio": on_path, "velocityVariance": variance},
            ))

    return signals


# ---------------------------------------------------------------------------
# Game router
# ---------------------------------------------------------------------------

_GAME_PARSERS = {
    "follow-path": _parse_follow_path,
    "reading-challenge": _parse_reading_challenge,
    "pattern-detective": _parse_pattern_detective,
    "tilt-labyrinth": _parse_tilt_labyrinth,
}


def parse_game_telemetry(data: Dict[str, Any], timestamp: datetime) -> List[NormalizedSignal]:
    """
    Parse the full game telemetry payload into normalized signals.

    Expects a dict with a 'games' key containing a list of game objects,
    each with a 'gameId' field and a 'data' sub-object.
    """
    signals: List[NormalizedSignal] = []
    games = data.get("games", [])

    for game in games:
        game_id = game.get("gameId", "")
        game_ts_raw = game.get("timestamp")
        # Use per-game timestamp if available, otherwise fall back
        if game_ts_raw:
            game_ts = datetime.utcfromtimestamp(int(game_ts_raw) / 1000)
        else:
            game_ts = timestamp

        parser = _GAME_PARSERS.get(game_id)
        if parser:
            signals.extend(parser(game, game_ts))

    return signals
