"""
Face detection using MediaPipe Face Mesh / FaceLandmarker.

Detects faces and returns the full 478-point landmark set
(with refined iris landmarks when enabled).
"""

import os
import urllib.request
from typing import Optional, Tuple

import cv2
import mediapipe as mp
import numpy as np

from config import DetectionSettings
from utils import logger


class FaceDetector:
    """
    Wraps MediaPipe FaceMesh (or FaceLandmarker) for face detection and landmark extraction.

    When `refine_landmarks=True`, returns 478 landmarks (468 face + 10 iris).
    """

    def __init__(self, settings: DetectionSettings) -> None:
        self._settings = settings
        self._use_tasks_api = not (hasattr(mp, "solutions") and hasattr(mp.solutions, "face_mesh"))
        self._face_mesh = None
        self._landmarker = None

        if not self._use_tasks_api:
            logger.info("Initializing MediaPipe FaceMesh via legacy solutions API")
            self._face_mesh = mp.solutions.face_mesh.FaceMesh(
                static_image_mode=False,
                max_num_faces=settings.max_num_faces,
                refine_landmarks=settings.refine_landmarks,
                min_detection_confidence=settings.min_detection_confidence,
                min_tracking_confidence=settings.min_tracking_confidence,
            )
        else:
            logger.info("Initializing MediaPipe FaceLandmarker via Tasks API")
            from mediapipe.tasks import python
            from mediapipe.tasks.python import vision

            model_path = os.path.join(os.path.dirname(__file__), "face_landmarker.task")
            if not os.path.exists(model_path):
                logger.info(f"Downloading face_landmarker.task model to {model_path}...")
                model_url = "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task"
                urllib.request.urlretrieve(model_url, model_path)
                logger.info("Model download complete.")

            base_options = python.BaseOptions(model_asset_path=model_path)
            options = vision.FaceLandmarkerOptions(
                base_options=base_options,
                running_mode=vision.RunningMode.IMAGE,
                num_faces=settings.max_num_faces,
                min_face_detection_confidence=settings.min_detection_confidence,
                min_face_presence_confidence=settings.min_tracking_confidence,
            )
            self._landmarker = vision.FaceLandmarker.create_from_options(options)

    def detect(
        self, frame: np.ndarray
    ) -> Tuple[bool, float, Optional[list]]:
        """
        Detect face and extract landmarks from a BGR frame.

        Args:
            frame: BGR image from OpenCV.

        Returns:
            Tuple of (detected, confidence, landmarks).
            - detected: True if at least one face was found.
            - confidence: Detection confidence (estimated from landmark visibility).
            - landmarks: List of NormalizedLandmark objects (478 points),
              or None if no face detected.
        """
        rgb_frame = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)

        if not self._use_tasks_api:
            rgb_frame.flags.writeable = False
            results = self._face_mesh.process(rgb_frame)

            if results.multi_face_landmarks is None or len(results.multi_face_landmarks) == 0:
                return False, 0.0, None

            face_landmarks = results.multi_face_landmarks[0]
            landmarks = face_landmarks.landmark
        else:
            mp_image = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb_frame)
            results = self._landmarker.detect(mp_image)

            if not results.face_landmarks or len(results.face_landmarks) == 0:
                return False, 0.0, None

            landmarks = results.face_landmarks[0]

        # Estimate confidence from average visibility of key landmarks
        key_indices = [1, 33, 263, 61, 291, 199]  # nose, eyes, mouth, chin
        visibility_sum = 0.0
        visibility_count = 0
        for idx in key_indices:
            if idx < len(landmarks) and hasattr(landmarks[idx], "visibility"):
                vis = landmarks[idx].visibility
                if vis is not None and vis > 0:
                    visibility_sum += vis
                    visibility_count += 1

        confidence = (
            visibility_sum / visibility_count if visibility_count > 0 else 0.85
        )
        confidence = min(max(confidence, 0.0), 1.0)

        return True, confidence, landmarks

    def release(self) -> None:
        """Release MediaPipe resources."""
        if self._face_mesh is not None:
            self._face_mesh.close()
        if self._landmarker is not None:
            self._landmarker.close()
        logger.info("FaceDetector released")

