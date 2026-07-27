"""
Pydantic model for 1-second aggregated tracking summary.

Used for validation and documentation of the aggregated output.
"""

from pydantic import BaseModel, Field


class TrackingSummaryModel(BaseModel):
    """
    Statistical summary of eye tracking data over a 1-second window.
    
    This model contains ONLY aggregated statistics with NO interpretation,
    scoring, or classification of the user.
    """

    # Window metadata
    session_id: str = Field(description="Session UUID")
    window_start: float = Field(description="Window start timestamp (Unix)")
    window_end: float = Field(description="Window end timestamp (Unix)")
    frame_count_in_window: int = Field(ge=0, description="Number of frames in window")

    # Face detection
    face_detected_ratio: float = Field(
        ge=0.0, le=1.0, description="Fraction of frames with detected face [0-1]"
    )

    # Blink statistics
    blink_count_in_window: int = Field(ge=0, description="Number of blinks in window")
    avg_blink_rate: float = Field(ge=0.0, description="Average blinks per minute")

    # Eye openness
    avg_eye_openness_left: float = Field(
        ge=0.0, le=1.0, description="Average left eye openness [0-1]"
    )
    avg_eye_openness_right: float = Field(
        ge=0.0, le=1.0, description="Average right eye openness [0-1]"
    )

    # Gaze statistics
    dominant_gaze_direction: str = Field(
        description="Most frequent gaze direction: LEFT, RIGHT, UP, DOWN, CENTER, UNKNOWN"
    )
    gaze_direction_changes: int = Field(
        ge=0, description="Number of gaze direction transitions"
    )

    # Fixation statistics
    total_fixation_ms: float = Field(ge=0.0, description="Total fixation time (ms)")
    fixation_count: int = Field(ge=0, description="Number of distinct fixations")

    # Eye velocity
    avg_eye_velocity_left: float = Field(
        ge=0.0, description="Average left eye velocity (norm/s)"
    )
    avg_eye_velocity_right: float = Field(
        ge=0.0, description="Average right eye velocity (norm/s)"
    )

    class Config:
        json_schema_extra = {
            "example": {
                "session_id": "abc123def456",
                "window_start": 1723452345.234,
                "window_end": 1723452346.234,
                "frame_count_in_window": 15,
                "face_detected_ratio": 0.93,
                "blink_count_in_window": 2,
                "avg_blink_rate": 18.5,
                "avg_eye_openness_left": 0.87,
                "avg_eye_openness_right": 0.85,
                "dominant_gaze_direction": "CENTER",
                "gaze_direction_changes": 3,
                "total_fixation_ms": 645.2,
                "fixation_count": 2,
                "avg_eye_velocity_left": 0.012,
                "avg_eye_velocity_right": 0.011,
            }
        }
