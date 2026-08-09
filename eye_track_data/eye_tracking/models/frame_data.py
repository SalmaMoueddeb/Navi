"""
Pydantic models for structured frame output data.

These models define the individual data sections
that compose the final JSON tracking frame.
"""

from typing import List, Optional, Tuple

from pydantic import BaseModel, Field


class FaceData(BaseModel):
    """Face detection result for a single frame."""

    detected: bool = Field(description="Whether a face was detected")
    confidence: float = Field(
        default=0.0, ge=0.0, le=1.0, description="Detection confidence"
    )


class HeadPoseData(BaseModel):
    """Head pose Euler angles in degrees."""

    yaw: float = Field(default=0.0, description="Yaw angle (left-right rotation)")
    pitch: float = Field(default=0.0, description="Pitch angle (up-down rotation)")
    roll: float = Field(default=0.0, description="Roll angle (tilt)")


class EyeDetail(BaseModel):
    """Detailed tracking data for a single eye."""

    center: List[float] = Field(
        default=[0.0, 0.0],
        min_length=2,
        max_length=2,
        description="Eye center [x, y] normalized 0-1",
    )
    iris: List[float] = Field(
        default=[0.0, 0.0],
        min_length=2,
        max_length=2,
        description="Iris center [x, y] normalized 0-1",
    )
    ear: float = Field(
        default=0.0, description="Eye Aspect Ratio"
    )
    open_probability: float = Field(
        default=1.0, ge=0.0, le=1.0, description="Eye openness probability"
    )


class EyesData(BaseModel):
    """Combined tracking data for both eyes."""

    left: EyeDetail = Field(default_factory=EyeDetail)
    right: EyeDetail = Field(default_factory=EyeDetail)


class BlinkData(BaseModel):
    """Blink detection state."""

    active: bool = Field(default=False, description="Blink currently in progress")
    count: int = Field(default=0, ge=0, description="Total blink count this session")
    blink_rate: float = Field(
        default=0.0, ge=0.0, description="Blinks per minute (rolling)"
    )


class GazeData(BaseModel):
    """Gaze estimation result."""

    direction: str = Field(
        default="CENTER",
        description="Gaze direction: LEFT, RIGHT, UP, DOWN, CENTER",
    )
    vector: List[float] = Field(
        default=[0.0, 0.0, 1.0],
        min_length=3,
        max_length=3,
        description="Normalized 3D gaze vector [x, y, z]",
    )


class FixationData(BaseModel):
    """Fixation detection result."""

    active: bool = Field(default=False, description="Fixation currently active")
    duration_ms: float = Field(
        default=0.0, ge=0.0, description="Current fixation duration in ms"
    )
    centroid: List[float] = Field(
        default=[0.0, 0.0],
        min_length=2,
        max_length=2,
        description="Fixation centroid [x, y] normalized 0-1",
    )


class EyeVelocityData(BaseModel):
    """Eye movement velocity for both eyes."""

    left: float = Field(default=0.0, ge=0.0, description="Left eye velocity (norm/s)")
    right: float = Field(
        default=0.0, ge=0.0, description="Right eye velocity (norm/s)"
    )
