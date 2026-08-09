import pytest
from datetime import datetime
from schemas import EvidenceSourcesPayload
from normalize import normalize_evidence
from models import SourceType, SOURCE_WEIGHT_CAPS

def test_normalize_routes_to_correct_parser():
    payload = EvidenceSourcesPayload(
        evidence_sources=[
            {"source": "communication_agent", "data": {"comprehension_score": 0.5}},
            {"source": "eye_tracking", "data": {"gaze_confidence": 0.9}},
            {"source": "game_telemetry", "data": {"games": [{"gameId": "follow-path", "data": {"dragPrecision": 0.9}}]}}
        ]
    )
    
    signals = normalize_evidence(payload)
    assert len(signals) == 3
    sources = [s.source for s in signals]
    assert SourceType.COMMUNICATION_AGENT in sources
    assert SourceType.EYE_TRACKING in sources
    assert SourceType.CALIBRATION_GAME in sources

def test_normalize_applies_weight_caps():
    payload = EvidenceSourcesPayload(
        evidence_sources=[
            {"source": "communication_agent", "data": {"comprehension_score": 0.5}},
            {"source": "game_telemetry", "data": {"games": [{"gameId": "follow-path", "data": {"dragPrecision": 0.9}}]}}
        ]
    )
    
    signals = normalize_evidence(payload)
    for s in signals:
        if s.source == SourceType.COMMUNICATION_AGENT:
            assert s.confidence <= SOURCE_WEIGHT_CAPS[SourceType.COMMUNICATION_AGENT]
        elif s.source == SourceType.CALIBRATION_GAME:
            assert s.confidence <= SOURCE_WEIGHT_CAPS[SourceType.CALIBRATION_GAME]

def test_normalize_rejects_invalid_source():
    payload = EvidenceSourcesPayload(
        evidence_sources=[
            {"source": "unknown_agent", "data": {"foo": "bar"}}
        ]
    )
    signals = normalize_evidence(payload)
    assert len(signals) == 0
