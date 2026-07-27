"""
Top-level JSON schema for a single tracking frame.

This is the root Pydantic model that assembles all sub-models
into the final structured JSON output.
"""

from pydantic import BaseModel, Field

from models.frame_data import (
    BlinkData,
    EyesData,
    EyeVelocityData,
    FaceData,
    FixationData,
    GazeData,
    HeadPoseData,
)


class TrackingFrame(BaseModel):
    """
    Complete tracking output for a single processed frame.

    This model matches the required JSON schema exactly.
    One instance is produced per frame and streamed via WebSocket.
    """

    timestamp: float = Field(description="Unix timestamp with fractional seconds")
    frame_id: int = Field(ge=0, description="Sequential frame identifier")
    session_id: str = Field(description="Session UUID (hex, 12 chars)")

    face: FaceData = Field(default_factory=FaceData)
    head_pose: HeadPoseData = Field(default_factory=HeadPoseData)
    eyes: EyesData = Field(default_factory=EyesData)
    blink: BlinkData = Field(default_factory=BlinkData)
    gaze: GazeData = Field(default_factory=GazeData)
    fixation: FixationData = Field(default_factory=FixationData)
    eye_velocity: EyeVelocityData = Field(default_factory=EyeVelocityData)

    def to_json(self) -> str:
        """Serialize to compact JSON string."""
        return self.model_dump_json()

    @classmethod
    def json_schema_str(cls) -> str:
        """Export the JSON Schema as a formatted string."""
        import json

        return json.dumps(cls.model_json_schema(), indent=2)
