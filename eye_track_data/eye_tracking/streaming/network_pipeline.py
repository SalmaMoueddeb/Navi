"""
Network-based processing pipeline for phone camera streams.

Runs the existing detection/tracking pipeline on frames received
from the mobile app, with aggregation and summary emission.
"""

import asyncio
import time
from typing import Optional

from detectors.face_detector import FaceDetector
from detectors.landmark_detector import LandmarkDetector
from detectors.iris_detector import IrisDetector
from detectors.head_pose import HeadPoseEstimator
from tracking.blink_detector import BlinkDetector
from tracking.openness import OpennessEstimator
from tracking.gaze_tracker import GazeTracker
from tracking.eye_velocity import EyeVelocityTracker
from tracking.fixation_detector import FixationDetector
from tracking.smoothing import SmoothingFilter
from tracking.aggregator import emit_summary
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
from streaming.session_manager import StreamingSession
from streaming.publisher import WebSocketPublisher
from utils import logger


class NetworkPipeline:
    """
    Processes frames from a network streaming session.
    
    Runs the same detection/tracking logic as the webcam pipeline,
    but adapted for async frame arrival from mobile devices.
    """

    def __init__(self, session: StreamingSession, settings, ws_publisher: WebSocketPublisher):
        self.session = session
        self.settings = settings
        self.ws_publisher = ws_publisher
        self.is_running = False
        self._task: Optional[asyncio.Task] = None

    async def start(self):
        """Start processing frames from the session."""
        if self.is_running:
            return

        self.is_running = True
        self._task = asyncio.create_task(self._process_loop())
        logger.info(f"Started pipeline for session {self.session.session_id}")

    async def stop(self):
        """Stop the processing pipeline."""
        self.is_running = False
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
        logger.info(f"Stopped pipeline for session {self.session.session_id}")

    async def _process_loop(self):
        """Main processing loop for network frames."""
        # Initialize detectors
        face_detector = FaceDetector(self.settings.detection)
        
        # Wait for first frame to get dimensions
        first_frame = None
        for _ in range(150):  # Wait up to 15 seconds for first mobile batch
            first_frame = await self.session.frame_provider.read_frame()
            if first_frame:
                break
            await asyncio.sleep(0.1)

        if not first_frame:
            logger.error(f"No frames received for session {self.session.session_id}")
            return

        frame_width = first_frame.frame.shape[1]
        frame_height = first_frame.frame.shape[0]
        
        head_pose_estimator = HeadPoseEstimator(frame_width, frame_height)
        blink_detector = BlinkDetector(self.settings.blink)
        openness_estimator = OpennessEstimator(self.settings.openness)
        gaze_tracker = GazeTracker(self.settings.gaze)
        velocity_tracker = EyeVelocityTracker()
        fixation_detector = FixationDetector(self.settings.fixation)

        # Smoothing filters
        smooth_left = SmoothingFilter(self.settings.smoothing)
        smooth_right = SmoothingFilter(self.settings.smoothing)

        frame_count = 0
        fps_start = time.time()

        try:
            # Process the first frame
            await self._process_frame(
                first_frame,
                face_detector,
                head_pose_estimator,
                blink_detector,
                openness_estimator,
                gaze_tracker,
                velocity_tracker,
                fixation_detector,
                smooth_left,
                smooth_right,
            )
            frame_count += 1

            # Continue processing subsequent frames
            while self.is_running and self.session.is_active:
                raw_frame = await self.session.frame_provider.read_frame()
                
                if raw_frame is None:
                    await asyncio.sleep(0.01)  # Wait for next frame
                    continue

                await self._process_frame(
                    raw_frame,
                    face_detector,
                    head_pose_estimator,
                    blink_detector,
                    openness_estimator,
                    gaze_tracker,
                    velocity_tracker,
                    fixation_detector,
                    smooth_left,
                    smooth_right,
                )

                frame_count += 1

                # Log FPS periodically
                if frame_count % 50 == 0:
                    elapsed = time.time() - fps_start
                    actual_fps = frame_count / elapsed if elapsed > 0 else 0
                    logger.info(
                        f"Session {self.session.session_id} - "
                        f"Pipeline FPS: {actual_fps:.1f} | Frames: {frame_count}"
                    )

        except asyncio.CancelledError:
            logger.info(f"Pipeline cancelled for session {self.session.session_id}")
        except Exception as e:
            logger.error(
                f"Pipeline error for session {self.session.session_id}: {e}",
                exc_info=True
            )
        finally:
            face_detector.release()
            logger.info(
                f"Pipeline ended for session {self.session.session_id} - "
                f"Processed {frame_count} frames"
            )

    async def _process_frame(
        self,
        raw_frame,
        face_detector,
        head_pose_estimator,
        blink_detector,
        openness_estimator,
        gaze_tracker,
        velocity_tracker,
        fixation_detector,
        smooth_left,
        smooth_right,
    ):
        """Process a single frame through the detection/tracking pipeline."""
        # Face Detection
        detected, confidence, landmarks = face_detector.detect(raw_frame.frame)

        if not detected or landmarks is None:
            # No face frame
            tracking_frame = TrackingFrame(
                timestamp=raw_frame.timestamp,
                frame_id=raw_frame.frame_id,
                session_id=raw_frame.session_id,
                face=FaceData(detected=False, confidence=0.0),
            )
            await self._emit_frame(tracking_frame)
            return

        # Landmark Extraction
        left_eye = LandmarkDetector.extract_left_eye(landmarks)
        right_eye = LandmarkDetector.extract_right_eye(landmarks)

        # Iris Detection
        left_iris = IrisDetector.extract_left_iris(landmarks)
        right_iris = IrisDetector.extract_right_iris(landmarks)

        # Apply Smoothing
        smoothed_left = smooth_left.apply(
            left_iris.center[0], left_iris.center[1], raw_frame.timestamp
        )
        smoothed_right = smooth_right.apply(
            right_iris.center[0], right_iris.center[1], raw_frame.timestamp
        )
        left_iris.center = smoothed_left
        right_iris.center = smoothed_right

        # EAR & Blink Detection
        ear_left = BlinkDetector.compute_ear(left_eye.ear_points)
        ear_right = BlinkDetector.compute_ear(right_eye.ear_points)
        blink_state = blink_detector.update(ear_left, ear_right, raw_frame.timestamp)

        # Eye Openness
        open_left = openness_estimator.estimate(ear_left)
        open_right = openness_estimator.estimate(ear_right)

        # Head Pose
        head_pose = head_pose_estimator.estimate(landmarks)

        # Gaze Estimation
        gaze = gaze_tracker.estimate(left_eye, right_eye, left_iris, right_iris)

        # Eye Velocity
        vel_left, vel_right = velocity_tracker.update(
            left_iris.center, right_iris.center, raw_frame.timestamp
        )

        # Fixation Detection
        avg_velocity = (vel_left + vel_right) / 2.0
        avg_gaze_point = (
            (left_iris.center[0] + right_iris.center[0]) / 2.0,
            (left_iris.center[1] + right_iris.center[1]) / 2.0,
        )
        fixation = fixation_detector.update(
            avg_gaze_point, avg_velocity, raw_frame.timestamp
        )

        # Assemble TrackingFrame
        tracking_frame = TrackingFrame(
            timestamp=round(raw_frame.timestamp, 3),
            frame_id=raw_frame.frame_id,
            session_id=raw_frame.session_id,
            face=FaceData(detected=True, confidence=round(confidence, 2)),
            head_pose=HeadPoseData(
                yaw=head_pose.yaw, pitch=head_pose.pitch, roll=head_pose.roll
            ),
            eyes=EyesData(
                left=EyeDetail(
                    center=[round(left_eye.center[0], 2), round(left_eye.center[1], 2)],
                    iris=[round(left_iris.center[0], 2), round(left_iris.center[1], 2)],
                    ear=round(ear_left, 2),
                    open_probability=open_left,
                ),
                right=EyeDetail(
                    center=[round(right_eye.center[0], 2), round(right_eye.center[1], 2)],
                    iris=[round(right_iris.center[0], 2), round(right_iris.center[1], 2)],
                    ear=round(ear_right, 2),
                    open_probability=open_right,
                ),
            ),
            blink=BlinkData(
                active=blink_state.active,
                count=blink_state.count,
                blink_rate=blink_state.blink_rate,
            ),
            gaze=GazeData(direction=gaze.direction, vector=list(gaze.vector)),
            fixation=FixationData(
                active=fixation.active,
                duration_ms=fixation.duration_ms,
                centroid=list(fixation.centroid),
            ),
            eye_velocity=EyeVelocityData(left=vel_left, right=vel_right),
        )

        await self._emit_frame(tracking_frame)

    async def _emit_frame(self, tracking_frame: TrackingFrame):
        """Emit a tracking frame and check for summaries."""
        # Publish to WebSocket clients
        json_str = tracking_frame.to_json()
        await self.ws_publisher.publish(json_str)

        # Add to aggregator and emit summary if window complete
        summary = self.session.aggregator.add_frame(tracking_frame)
        if summary:
            emit_summary(summary)
