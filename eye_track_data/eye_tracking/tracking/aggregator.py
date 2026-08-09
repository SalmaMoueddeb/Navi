"""
1-Second Window Aggregator for Eye Tracking Data.

Buffers TrackingFrame objects over a rolling 1-second window
and produces statistical summaries for downstream consumption.

NO interpretation, scoring, or classification — only numeric aggregation.
"""

import json
import time
from collections import deque
from dataclasses import dataclass, asdict
from typing import Dict, List, Optional

from models.json_schema import TrackingFrame
from utils import logger


@dataclass
class TrackingSummary:
    """
    Aggregated eye tracking statistics over a 1-second window.
    
    This is a pure statistical summary with NO interpretation
    or user classification.
    """

    # Window metadata
    session_id: str
    window_start: float
    window_end: float
    frame_count_in_window: int

    # Face detection
    face_detected_ratio: float  # Fraction of frames with detected face

    # Blink statistics
    blink_count_in_window: int
    avg_blink_rate: float  # Blinks per minute (average across window)

    # Eye openness
    avg_eye_openness_left: float  # Average left eye openness [0-1]
    avg_eye_openness_right: float  # Average right eye openness [0-1]

    # Gaze statistics
    dominant_gaze_direction: str  # Most frequent direction in window
    gaze_direction_changes: int  # Number of direction transitions

    # Fixation statistics
    total_fixation_ms: float  # Total time spent in fixation
    fixation_count: int  # Number of distinct fixations

    # Eye velocity
    avg_eye_velocity_left: float  # Average left eye velocity
    avg_eye_velocity_right: float  # Average right eye velocity

    def to_json(self) -> str:
        """Serialize to JSON string."""
        return json.dumps(asdict(self), indent=2)


class TrackingAggregator:
    """
    Aggregates TrackingFrame objects into 1-second summaries.
    
    Maintains a rolling window of frames and emits summaries
    every 1 second for each active session.
    """

    def __init__(self, window_duration_sec: float = 1.0):
        self.window_duration = window_duration_sec
        self._session_buffers: Dict[str, deque] = {}
        self._last_emit_time: Dict[str, float] = {}
        self._gaze_direction_tracker: Dict[str, str] = {}  # Last known direction per session

    def add_frame(self, frame: TrackingFrame) -> Optional[TrackingSummary]:
        """
        Add a tracking frame to the aggregator.
        
        Returns a summary if the 1-second window is complete,
        otherwise returns None.
        """
        session_id = frame.session_id

        # Initialize session buffer if needed
        if session_id not in self._session_buffers:
            self._session_buffers[session_id] = deque()
            self._last_emit_time[session_id] = frame.timestamp
            self._gaze_direction_tracker[session_id] = frame.gaze.direction

        buffer = self._session_buffers[session_id]
        buffer.append(frame)

        # Remove frames older than window duration
        cutoff_time = frame.timestamp - self.window_duration
        while buffer and buffer[0].timestamp < cutoff_time:
            buffer.popleft()

        # Check if it's time to emit a summary
        if frame.timestamp - self._last_emit_time[session_id] >= self.window_duration:
            summary = self._compute_summary(session_id, buffer, frame.timestamp)
            self._last_emit_time[session_id] = frame.timestamp
            return summary

        return None

    def _compute_summary(
        self, session_id: str, frames: deque, current_timestamp: float
    ) -> TrackingSummary:
        """Compute aggregated statistics from buffered frames."""
        if not frames:
            # Return empty summary if no frames
            return TrackingSummary(
                session_id=session_id,
                window_start=current_timestamp - self.window_duration,
                window_end=current_timestamp,
                frame_count_in_window=0,
                face_detected_ratio=0.0,
                blink_count_in_window=0,
                avg_blink_rate=0.0,
                avg_eye_openness_left=0.0,
                avg_eye_openness_right=0.0,
                dominant_gaze_direction="UNKNOWN",
                gaze_direction_changes=0,
                total_fixation_ms=0.0,
                fixation_count=0,
                avg_eye_velocity_left=0.0,
                avg_eye_velocity_right=0.0,
            )

        frame_count = len(frames)
        window_start = frames[0].timestamp
        window_end = frames[-1].timestamp

        # Face detection ratio
        face_detected_count = sum(1 for f in frames if f.face.detected)
        face_detected_ratio = face_detected_count / frame_count

        # Blink statistics
        blink_counts = [f.blink.count for f in frames if f.face.detected]
        blink_count_in_window = max(blink_counts) - min(blink_counts) if blink_counts else 0
        
        blink_rates = [f.blink.blink_rate for f in frames if f.face.detected]
        avg_blink_rate = sum(blink_rates) / len(blink_rates) if blink_rates else 0.0

        # Eye openness
        openness_left = [f.eyes.left.open_probability for f in frames if f.face.detected]
        openness_right = [f.eyes.right.open_probability for f in frames if f.face.detected]
        avg_eye_openness_left = sum(openness_left) / len(openness_left) if openness_left else 0.0
        avg_eye_openness_right = sum(openness_right) / len(openness_right) if openness_right else 0.0

        # Gaze statistics
        gaze_directions = [f.gaze.direction for f in frames if f.face.detected]
        
        # Count direction changes
        gaze_direction_changes = 0
        last_direction = self._gaze_direction_tracker.get(session_id)
        for direction in gaze_directions:
            if direction != last_direction:
                gaze_direction_changes += 1
                last_direction = direction
        self._gaze_direction_tracker[session_id] = last_direction

        # Dominant direction (most frequent)
        if gaze_directions:
            direction_counts = {}
            for d in gaze_directions:
                direction_counts[d] = direction_counts.get(d, 0) + 1
            dominant_gaze_direction = max(direction_counts, key=direction_counts.get)
        else:
            dominant_gaze_direction = "UNKNOWN"

        # Fixation statistics
        fixation_durations = [f.fixation.duration_ms for f in frames if f.face.detected and f.fixation.active]
        total_fixation_ms = sum(fixation_durations)
        
        # Count distinct fixations (when fixation becomes active after being inactive)
        fixation_count = 0
        was_fixating = False
        for f in frames:
            if f.face.detected:
                if f.fixation.active and not was_fixating:
                    fixation_count += 1
                was_fixating = f.fixation.active

        # Eye velocity
        velocities_left = [f.eye_velocity.left for f in frames if f.face.detected]
        velocities_right = [f.eye_velocity.right for f in frames if f.face.detected]
        avg_eye_velocity_left = sum(velocities_left) / len(velocities_left) if velocities_left else 0.0
        avg_eye_velocity_right = sum(velocities_right) / len(velocities_right) if velocities_right else 0.0

        return TrackingSummary(
            session_id=session_id,
            window_start=round(window_start, 3),
            window_end=round(window_end, 3),
            frame_count_in_window=frame_count,
            face_detected_ratio=round(face_detected_ratio, 2),
            blink_count_in_window=blink_count_in_window,
            avg_blink_rate=round(avg_blink_rate, 1),
            avg_eye_openness_left=round(avg_eye_openness_left, 2),
            avg_eye_openness_right=round(avg_eye_openness_right, 2),
            dominant_gaze_direction=dominant_gaze_direction,
            gaze_direction_changes=gaze_direction_changes,
            total_fixation_ms=round(total_fixation_ms, 1),
            fixation_count=fixation_count,
            avg_eye_velocity_left=round(avg_eye_velocity_left, 3),
            avg_eye_velocity_right=round(avg_eye_velocity_right, 3),
        )

    def clear_session(self, session_id: str):
        """Clear all data for a session."""
        self._session_buffers.pop(session_id, None)
        self._last_emit_time.pop(session_id, None)
        self._gaze_direction_tracker.pop(session_id, None)


def emit_summary(summary: TrackingSummary):
    """
    Emit a tracking summary.
    
    Currently prints to terminal, but structured so that changing
    the output destination (e.g., sending to an agent) is a one-line change.
    
    This is a placeholder sink for the aggregated data.
    """
    print("\n" + "=" * 60)
    print("  EYE TRACKING SUMMARY")
    print("=" * 60)
    print(summary.to_json())
    print("=" * 60 + "\n")
    
    logger.info(
        f"Summary emitted: session={summary.session_id}, "
        f"frames={summary.frame_count_in_window}, "
        f"blinks={summary.blink_count_in_window}, "
        f"gaze={summary.dominant_gaze_direction}"
    )
