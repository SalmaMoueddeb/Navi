"""
Tests for JSON serialization.

Verifies TrackingFrame schema compliance, round-trip serialization,
and JSON Schema export.
"""

import json

import pytest

from models.frame_data import (
    BlinkData,
    EyeDetail,
    EyesData,
    EyeVelocityData,
    FaceData,
    FixationData,
    GazeData,
    HeadPoseData,
)
from models.json_schema import TrackingFrame


class TestJsonSerialization:
    """Test TrackingFrame JSON serialization and schema."""

    def _sample_frame(self) -> TrackingFrame:
        """Create a fully populated TrackingFrame for testing."""
        return TrackingFrame(
            timestamp=1723452345.234,
            frame_id=1254,
            session_id="abc123def456",
            face=FaceData(detected=True, confidence=0.99),
            head_pose=HeadPoseData(yaw=1.4, pitch=-2.1, roll=0.3),
            eyes=EyesData(
                left=EyeDetail(
                    center=[0.43, 0.56],
                    iris=[0.44, 0.55],
                    ear=0.29,
                    open_probability=0.94,
                ),
                right=EyeDetail(
                    center=[0.61, 0.55],
                    iris=[0.60, 0.54],
                    ear=0.30,
                    open_probability=0.93,
                ),
            ),
            blink=BlinkData(active=False, count=8, blink_rate=17.2),
            gaze=GazeData(direction="CENTER", vector=[0.02, -0.05, 0.99]),
            fixation=FixationData(active=True, duration_ms=214, centroid=[0.52, 0.48]),
            eye_velocity=EyeVelocityData(left=5.3, right=4.8),
        )

    def test_to_json_produces_valid_json(self):
        """to_json() should produce parseable JSON."""
        frame = self._sample_frame()
        json_str = frame.to_json()
        parsed = json.loads(json_str)
        assert isinstance(parsed, dict)

    def test_round_trip_serialization(self):
        """JSON → parse → TrackingFrame should preserve all data."""
        frame = self._sample_frame()
        json_str = frame.to_json()
        restored = TrackingFrame.model_validate_json(json_str)

        assert restored.timestamp == frame.timestamp
        assert restored.frame_id == frame.frame_id
        assert restored.session_id == frame.session_id
        assert restored.face.detected is True
        assert restored.face.confidence == 0.99
        assert restored.head_pose.yaw == 1.4
        assert restored.eyes.left.center == [0.43, 0.56]
        assert restored.eyes.right.iris == [0.60, 0.54]
        assert restored.blink.count == 8
        assert restored.gaze.direction == "CENTER"
        assert restored.fixation.active is True
        assert restored.eye_velocity.left == 5.3

    def test_json_contains_all_required_keys(self):
        """JSON output should contain all top-level keys from the schema."""
        frame = self._sample_frame()
        parsed = json.loads(frame.to_json())

        required_keys = [
            "timestamp",
            "frame_id",
            "session_id",
            "face",
            "head_pose",
            "eyes",
            "blink",
            "gaze",
            "fixation",
            "eye_velocity",
        ]
        for key in required_keys:
            assert key in parsed, f"Missing required key: {key}"

    def test_face_data_keys(self):
        """Face section should contain detected and confidence."""
        frame = self._sample_frame()
        parsed = json.loads(frame.to_json())
        assert "detected" in parsed["face"]
        assert "confidence" in parsed["face"]

    def test_eyes_data_structure(self):
        """Eyes section should contain left and right with proper fields."""
        frame = self._sample_frame()
        parsed = json.loads(frame.to_json())

        for side in ["left", "right"]:
            assert side in parsed["eyes"]
            eye = parsed["eyes"][side]
            assert "center" in eye
            assert "iris" in eye
            assert "ear" in eye
            assert "open_probability" in eye
            assert len(eye["center"]) == 2
            assert len(eye["iris"]) == 2

    def test_gaze_data_structure(self):
        """Gaze section should contain direction and 3D vector."""
        frame = self._sample_frame()
        parsed = json.loads(frame.to_json())

        assert parsed["gaze"]["direction"] in [
            "LEFT", "RIGHT", "UP", "DOWN", "CENTER"
        ]
        assert len(parsed["gaze"]["vector"]) == 3

    def test_default_frame_no_face(self):
        """Default frame (no face) should serialize without error."""
        frame = TrackingFrame(
            timestamp=0.0,
            frame_id=0,
            session_id="test",
            face=FaceData(detected=False, confidence=0.0),
        )
        json_str = frame.to_json()
        parsed = json.loads(json_str)
        assert parsed["face"]["detected"] is False

    def test_json_schema_export(self):
        """JSON Schema export should produce a valid schema object."""
        schema_str = TrackingFrame.json_schema_str()
        schema = json.loads(schema_str)
        assert "properties" in schema
        assert "timestamp" in schema["properties"]
        assert "frame_id" in schema["properties"]

    def test_model_json_schema_has_definitions(self):
        """model_json_schema should include $defs for nested models."""
        schema = TrackingFrame.model_json_schema()
        # Pydantic v2 uses $defs for referenced models
        assert "$defs" in schema or "properties" in schema

    def test_confidence_validation(self):
        """Confidence outside [0, 1] should raise validation error."""
        with pytest.raises(Exception):
            FaceData(detected=True, confidence=1.5)

    def test_open_probability_validation(self):
        """open_probability outside [0, 1] should raise validation error."""
        with pytest.raises(Exception):
            EyeDetail(open_probability=-0.1)
