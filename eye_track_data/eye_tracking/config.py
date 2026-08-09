"""
Centralized configuration for the Eye Tracking Module.

All settings can be overridden via environment variables
prefixed with ET_ (e.g., ET_CAMERA_DEVICE=1).
"""

from pydantic_settings import BaseSettings
from pydantic import Field


class CameraSettings(BaseSettings):
    """Webcam capture configuration."""

    model_config = {"env_prefix": "ET_CAMERA_"}

    device: int = Field(default=0, description="Camera device index")
    width: int = Field(default=640, description="Capture width in pixels")
    height: int = Field(default=480, description="Capture height in pixels")
    fps: int = Field(default=30, description="Target frames per second")
    capture_source: str = Field(
        default="webcam",
        description="Frame source: 'webcam' (local) or 'network' (mobile stream)"
    )


class DetectionSettings(BaseSettings):
    """Face and landmark detection thresholds."""

    model_config = {"env_prefix": "ET_DETECTION_"}

    min_detection_confidence: float = Field(
        default=0.5, description="Minimum face detection confidence"
    )
    min_tracking_confidence: float = Field(
        default=0.5, description="Minimum landmark tracking confidence"
    )
    max_num_faces: int = Field(
        default=1, description="Maximum number of faces to detect"
    )
    refine_landmarks: bool = Field(
        default=True, description="Enable iris landmark refinement (478 pts)"
    )


class BlinkSettings(BaseSettings):
    """Blink detection configuration."""

    model_config = {"env_prefix": "ET_BLINK_"}

    ear_threshold: float = Field(
        default=0.23, description="EAR threshold below which eye is considered closed"
    )
    consec_frames: int = Field(
        default=1, description="Consecutive frames below threshold to register blink"
    )
    rate_window_sec: float = Field(
        default=60.0, description="Rolling window for blink rate (seconds)"
    )


class GazeSettings(BaseSettings):
    """Gaze estimation configuration."""

    model_config = {"env_prefix": "ET_GAZE_"}

    horizontal_dead_zone: float = Field(
        default=0.06, description="Dead zone around center for horizontal gaze"
    )
    vertical_dead_zone: float = Field(
        default=0.06, description="Dead zone around center for vertical gaze"
    )


class FixationSettings(BaseSettings):
    """Fixation detection configuration."""

    model_config = {"env_prefix": "ET_FIXATION_"}

    velocity_threshold: float = Field(
        default=0.02,
        description="Max normalized velocity to consider gaze stable",
    )
    min_duration_ms: float = Field(
        default=100.0, description="Minimum duration (ms) to qualify as fixation"
    )


class SmoothingSettings(BaseSettings):
    """Signal smoothing configuration."""

    model_config = {"env_prefix": "ET_SMOOTH_"}

    enabled: bool = Field(default=True, description="Enable smoothing filters")
    method: str = Field(
        default="one_euro",
        description="Smoothing method: 'moving_average' or 'one_euro'",
    )
    window_size: int = Field(
        default=5, description="Moving average window size"
    )
    # One Euro Filter parameters
    min_cutoff: float = Field(
        default=1.0, description="One Euro Filter minimum cutoff frequency"
    )
    beta: float = Field(
        default=0.007, description="One Euro Filter speed coefficient"
    )
    d_cutoff: float = Field(
        default=1.0, description="One Euro Filter derivative cutoff frequency"
    )


class ServerSettings(BaseSettings):
    """FastAPI / WebSocket server configuration."""

    model_config = {"env_prefix": "ET_SERVER_"}

    host: str = Field(default="0.0.0.0", description="Server bind host")
    port: int = Field(default=8000, description="Server bind port")
    ws_path: str = Field(default="/ws/tracking", description="WebSocket endpoint path")


class LoggingSettings(BaseSettings):
    """JSONL logging configuration."""

    model_config = {"env_prefix": "ET_LOG_"}

    jsonl_enabled: bool = Field(
        default=False, description="Enable JSONL file logging"
    )
    jsonl_path: str = Field(
        default="./tracking_output.jsonl",
        description="Path for JSONL output file",
    )


class OpennessSettings(BaseSettings):
    """Eye openness normalization parameters."""

    model_config = {"env_prefix": "ET_OPENNESS_"}

    ear_min: float = Field(
        default=0.15, description="EAR value corresponding to fully closed (0.0)"
    )
    ear_max: float = Field(
        default=0.35, description="EAR value corresponding to fully open (1.0)"
    )


class Settings(BaseSettings):
    """Root configuration aggregating all sub-settings."""

    camera: CameraSettings = Field(default_factory=CameraSettings)
    detection: DetectionSettings = Field(default_factory=DetectionSettings)
    blink: BlinkSettings = Field(default_factory=BlinkSettings)
    gaze: GazeSettings = Field(default_factory=GazeSettings)
    fixation: FixationSettings = Field(default_factory=FixationSettings)
    smoothing: SmoothingSettings = Field(default_factory=SmoothingSettings)
    server: ServerSettings = Field(default_factory=ServerSettings)
    logging: LoggingSettings = Field(default_factory=LoggingSettings)
    openness: OpennessSettings = Field(default_factory=OpennessSettings)


# Singleton instance
settings = Settings()
