import pytest
from datetime import datetime
from parsers.communication import parse_communication_output
from parsers.eye_tracking import parse_eye_tracking_output
from parsers.game_telemetry import parse_game_telemetry

def test_communication_parser_produces_valid_signals():
    now = datetime.utcnow()
    data = {
        "comprehension_score": 0.4,
        "response_complexity": "low",
        "interaction_pace": "slow",
        "preferred_modality": "voice",
        "voice_preference": True
    }
    signals = parse_communication_output(data, now)
    assert len(signals) == 5
    
    # Check comprehension
    reading_effort_sig = next(s for s in signals if s.field_name == "reading_effort")
    assert reading_effort_sig.value == 0.6  # 1.0 - 0.4
    
    # Check modality
    modality_sig = next(s for s in signals if s.field_name == "input_modality")
    assert modality_sig.value == "voice"

def test_eye_tracking_parser_produces_valid_signals():
    now = datetime.utcnow()
    data = {
        "fixation_duration_avg": 0.5,
        "saccade_length_avg": 2.0,
        "rereading_ratio": 0.3,
        "gaze_confidence": 0.8,
        "contrast_seeking_score": 0.7,
        "visual_load_score": 0.6
    }
    signals = parse_eye_tracking_output(data, now)
    assert len(signals) == 6
    
    font_scale_sig = next(s for s in signals if s.field_name == "font_scale")
    assert font_scale_sig.value == 1.4  # 1.0 + (0.5-0.3)*2.0

    nav_density_sig = next(s for s in signals if s.field_name == "navigation_density")
    assert nav_density_sig.value == "sparse" # < 3.0

def test_game_telemetry_parser_follow_path():
    now = datetime.utcnow()
    payload = {
        "games": [
            {
                "gameId": "follow-path",
                "data": {
                    "dragPrecision": 0.6,
                    "movementSmoothness": 0.5,
                    "tremorDetected": True
                }
            }
        ]
    }
    signals = parse_game_telemetry(payload, now)
    assert len(signals) == 3
    assert any(s.field_name == "gesture_precision" and s.value == 0.6 for s in signals)
    assert any(s.field_name == "touch_target" and s.value == "large" for s in signals)
    assert any(s.field_name == "input_modality" and s.value == "voice" for s in signals)

def test_game_telemetry_parser_reading_challenge():
    now = datetime.utcnow()
    payload = {
        "games": [
            {
                "gameId": "reading-challenge",
                "data": {
                    "readingComfortScore": 0.2,
                    "avgHesitation": 5.0,
                    "accuracy": 0.3
                }
            }
        ]
    }
    signals = parse_game_telemetry(payload, now)
    assert len(signals) == 4
    assert any(s.field_name == "reading_effort" and s.value == 0.8 for s in signals)
    assert any(s.field_name == "font_scale" and s.value == 1.45 for s in signals)
    assert any(s.field_name == "text_density_preference" and s.value == "sparse" for s in signals)

def test_parser_handles_missing_fields_gracefully():
    now = datetime.utcnow()
    signals = parse_communication_output({}, now)
    assert len(signals) == 0
    
    signals = parse_eye_tracking_output({}, now)
    assert len(signals) == 0
    
    signals = parse_game_telemetry({"games": [{"gameId": "follow-path", "data": {}}]}, now)
    assert len(signals) == 0
