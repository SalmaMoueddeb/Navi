"""
Eye Tracking Service — Main Application.

FastAPI application that orchestrates the full eye tracking pipeline:
  Webcam Capture → Face Detection → Landmark/Iris Extraction →
  Gaze/Blink/Fixation Tracking → JSON Serialization → WebSocket Streaming

Endpoints:
  GET  /health          — Health check
  GET  /config          — Current configuration
  GET  /schema          — JSON schema for TrackingFrame
  WS   /ws/tracking     — Real-time tracking data stream
"""

import asyncio
import sys
import threading
import time
from contextlib import asynccontextmanager
from typing import Optional

import cv2
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse

# ---------------------------------------------------------------------------
# Ensure the package root is on sys.path so absolute imports work
# when running with `uvicorn app:app` from the eye_tracking/ directory.
# ---------------------------------------------------------------------------
import os

_package_root = os.path.dirname(os.path.abspath(__file__))
if _package_root not in sys.path:
    sys.path.insert(0, _package_root)

from config import settings
from camera.frame_provider import FrameProvider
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
from streaming.websocket_server import WebSocketManager
from streaming.publisher import WebSocketPublisher
from streaming.json_writer import JsonWriter
from utils import logger


# ============================================================================
# Global state
# ============================================================================
ws_manager = WebSocketManager()
ws_publisher = WebSocketPublisher(ws_manager)
json_writer: Optional[JsonWriter] = None

# Thread-safe queue for passing frames from capture thread to async publisher
frame_queue: asyncio.Queue = asyncio.Queue(maxsize=5)

# Shutdown event
shutdown_event = threading.Event()


# ============================================================================
# Processing pipeline (runs in a background thread)
# ============================================================================
def processing_loop(loop: asyncio.AbstractEventLoop) -> None:
    """
    Main processing pipeline that runs in a background thread.

    Captures frames, runs all detectors and trackers, assembles
    TrackingFrame objects, and enqueues them for async publishing.
    """
    logger.info("Processing loop started")

    # Initialize components
    frame_provider = FrameProvider(settings.camera)
    face_detector = FaceDetector(settings.detection)

    if not frame_provider.open():
        logger.error("Failed to open camera. Processing loop exiting.")
        return

    head_pose_estimator = HeadPoseEstimator(
        frame_provider.frame_width, frame_provider.frame_height
    )
    blink_detector = BlinkDetector(settings.blink)
    openness_estimator = OpennessEstimator(settings.openness)
    gaze_tracker = GazeTracker(settings.gaze)
    velocity_tracker = EyeVelocityTracker()
    fixation_detector = FixationDetector(settings.fixation)

    # Create separate smoothing filters for left and right iris
    smooth_left = SmoothingFilter(settings.smoothing)
    smooth_right = SmoothingFilter(settings.smoothing)

    target_interval = 1.0 / settings.camera.fps
    frame_count = 0
    fps_start = time.time()

    try:
        for raw_frame in frame_provider.frames():
            if shutdown_event.is_set():
                break

            frame_start = time.time()

            # ----- Face Detection -----
            detected, confidence, landmarks = face_detector.detect(raw_frame.frame)

            if not detected or landmarks is None:
                # Produce a "no face" frame
                tracking_frame = TrackingFrame(
                    timestamp=raw_frame.timestamp,
                    frame_id=raw_frame.frame_id,
                    session_id=raw_frame.session_id,
                    face=FaceData(detected=False, confidence=0.0),
                )
                _enqueue(loop, tracking_frame)
                _throttle(frame_start, target_interval)
                continue

            # ----- Landmark Extraction -----
            left_eye = LandmarkDetector.extract_left_eye(landmarks)
            right_eye = LandmarkDetector.extract_right_eye(landmarks)

            # ----- Iris Detection -----
            left_iris = IrisDetector.extract_left_iris(landmarks)
            right_iris = IrisDetector.extract_right_iris(landmarks)

            # ----- Apply Smoothing to Iris -----
            smoothed_left = smooth_left.apply(
                left_iris.center[0], left_iris.center[1], raw_frame.timestamp
            )
            smoothed_right = smooth_right.apply(
                right_iris.center[0], right_iris.center[1], raw_frame.timestamp
            )
            # Update iris centers with smoothed values
            left_iris.center = smoothed_left
            right_iris.center = smoothed_right

            # ----- EAR & Blink Detection -----
            ear_left = BlinkDetector.compute_ear(left_eye.ear_points)
            ear_right = BlinkDetector.compute_ear(right_eye.ear_points)
            blink_state = blink_detector.update(
                ear_left, ear_right, raw_frame.timestamp
            )

            # ----- Eye Openness -----
            open_left = openness_estimator.estimate(ear_left)
            open_right = openness_estimator.estimate(ear_right)

            # ----- Head Pose -----
            head_pose = head_pose_estimator.estimate(landmarks)

            # ----- Gaze Estimation -----
            gaze = gaze_tracker.estimate(left_eye, right_eye, left_iris, right_iris)

            # ----- Eye Velocity -----
            vel_left, vel_right = velocity_tracker.update(
                left_iris.center, right_iris.center, raw_frame.timestamp
            )

            # ----- Fixation Detection -----
            avg_velocity = (vel_left + vel_right) / 2.0
            avg_gaze_point = (
                (left_iris.center[0] + right_iris.center[0]) / 2.0,
                (left_iris.center[1] + right_iris.center[1]) / 2.0,
            )
            fixation = fixation_detector.update(
                avg_gaze_point, avg_velocity, raw_frame.timestamp
            )

            # ----- Assemble TrackingFrame -----
            tracking_frame = TrackingFrame(
                timestamp=round(raw_frame.timestamp, 3),
                frame_id=raw_frame.frame_id,
                session_id=raw_frame.session_id,
                face=FaceData(
                    detected=True,
                    confidence=round(confidence, 2),
                ),
                head_pose=HeadPoseData(
                    yaw=head_pose.yaw,
                    pitch=head_pose.pitch,
                    roll=head_pose.roll,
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
                gaze=GazeData(
                    direction=gaze.direction,
                    vector=list(gaze.vector),
                ),
                fixation=FixationData(
                    active=fixation.active,
                    duration_ms=fixation.duration_ms,
                    centroid=list(fixation.centroid),
                ),
                eye_velocity=EyeVelocityData(
                    left=vel_left,
                    right=vel_right,
                ),
            )

            _enqueue(loop, tracking_frame)

            # FPS tracking
            frame_count += 1
            if frame_count % 150 == 0:
                elapsed = time.time() - fps_start
                actual_fps = frame_count / elapsed if elapsed > 0 else 0
                logger.info(
                    f"Pipeline FPS: {actual_fps:.1f} | "
                    f"Frames: {frame_count} | "
                    f"WS clients: {ws_manager.connection_count}"
                )

            _throttle(frame_start, target_interval)

    except Exception as e:
        logger.error(f"Processing loop error: {e}", exc_info=True)
    finally:
        frame_provider.release()
        face_detector.release()
        logger.info("Processing loop stopped")


def _enqueue(loop: asyncio.AbstractEventLoop, frame: TrackingFrame) -> None:
    """Thread-safe enqueue of a TrackingFrame to the async publisher."""
    def _put() -> None:
        try:
            frame_queue.put_nowait(frame)
        except asyncio.QueueFull:
            pass  # Drop frame if queue is full (publisher can't keep up)

    loop.call_soon_threadsafe(_put)


def _throttle(frame_start: float, target_interval: float) -> None:
    """Sleep to maintain target FPS."""
    elapsed = time.time() - frame_start
    sleep_time = target_interval - elapsed
    if sleep_time > 0:
        time.sleep(sleep_time)


# ============================================================================
# Async publisher (runs in the event loop)
# ============================================================================
async def publish_loop() -> None:
    """
    Async loop that dequeues TrackingFrames and publishes them.
    """
    global json_writer
    json_writer = JsonWriter(settings.logging)

    logger.info("Publish loop started")
    try:
        while True:
            tracking_frame = await frame_queue.get()
            json_str = tracking_frame.to_json()

            # Publish to WebSocket clients
            await ws_publisher.publish(json_str)

            # Write to JSONL if enabled
            if json_writer and json_writer.is_enabled:
                json_writer.write(json_str)

    except asyncio.CancelledError:
        logger.info("Publish loop cancelled")
    finally:
        if json_writer:
            json_writer.close()


# ============================================================================
# FastAPI lifespan
# ============================================================================
@asynccontextmanager
async def lifespan(app: FastAPI):
    """Manage startup and shutdown of background tasks."""
    logger.info("=" * 60)
    logger.info("  Eye Tracking Service Starting")
    logger.info("=" * 60)

    loop = asyncio.get_event_loop()

    # Start the async publish loop
    publish_task = asyncio.create_task(publish_loop())

    # Start the processing loop in a background thread
    processing_thread = threading.Thread(
        target=processing_loop,
        args=(loop,),
        daemon=True,
        name="eye-tracking-pipeline",
    )
    processing_thread.start()

    logger.info(
        f"Server ready at http://{settings.server.host}:{settings.server.port}"
    )
    logger.info(
        f"WebSocket endpoint: ws://{settings.server.host}:{settings.server.port}"
        f"{settings.server.ws_path}"
    )

    yield  # Application is running

    # Shutdown
    logger.info("Shutting down Eye Tracking Service...")
    shutdown_event.set()
    publish_task.cancel()
    try:
        await publish_task
    except asyncio.CancelledError:
        pass

    processing_thread.join(timeout=5.0)
    await ws_publisher.close()
    logger.info("Eye Tracking Service stopped")


# ============================================================================
# FastAPI app
# ============================================================================
app = FastAPI(
    title="Eye Tracking Service",
    description=(
        "Real-time eye tracking data stream via WebSocket. "
        "Captures webcam frames, detects face/landmarks/iris, "
        "tracks gaze/blinks/fixations, and outputs structured JSON."
    ),
    version="1.0.0",
    lifespan=lifespan,
)

from fastapi.responses import HTMLResponse, JSONResponse


# ============================================================================
# REST endpoints
# ============================================================================
@app.get("/", response_class=HTMLResponse, tags=["Dashboard"])
async def index():
    """Live web dashboard for real-time eye tracking visualizer."""
    html_content = """<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Eye Tracking Dashboard</title>
    <style>
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #0f172a; color: #f8fafc; padding: 24px; }
        .header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 24px; padding-bottom: 16px; border-bottom: 1px solid #1e293b; }
        h1 { font-size: 24px; font-weight: 700; color: #38bdf8; }
        .status-badge { padding: 6px 12px; border-radius: 9999px; font-weight: 600; font-size: 14px; }
        .online { background: #059669; color: #ecfdf5; }
        .offline { background: #dc2626; color: #fef2f2; }
        .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 16px; margin-bottom: 24px; }
        .card { background: #1e293b; border-radius: 12px; padding: 20px; border: 1px solid #334155; }
        .card-title { font-size: 13px; font-weight: 600; text-transform: uppercase; color: #94a3b8; margin-bottom: 8px; letter-spacing: 0.5px; }
        .card-value { font-size: 28px; font-weight: 700; color: #f1f5f9; }
        .meter { height: 10px; background: #334155; border-radius: 5px; overflow: hidden; margin-top: 8px; }
        .meter-fill { height: 100%; background: #38bdf8; width: 0%; transition: width 0.1s ease; }
        .json-box { background: #020617; border: 1px solid #1e293b; border-radius: 8px; padding: 16px; font-family: monospace; font-size: 13px; color: #a7f3d0; height: 260px; overflow-y: auto; white-space: pre-wrap; }
    </style>
</head>
<body>
    <div class="header">
        <h1>👁️ Eye Tracking Service</h1>
        <div id="status" class="status-badge offline">Connecting...</div>
    </div>

    <div class="grid">
        <div class="card">
            <div class="card-title">Face Detection</div>
            <div id="faceDetected" class="card-value" style="color: #ef4444;">NO</div>
            <div id="faceConfidence" style="color: #94a3b8; font-size: 13px; margin-top: 4px;">Confidence: 0%</div>
        </div>
        <div class="card">
            <div class="card-title">Gaze Direction</div>
            <div id="gazeDirection" class="card-value" style="color: #38bdf8;">--</div>
            <div id="fixationState" style="color: #94a3b8; font-size: 13px; margin-top: 4px;">Fixation: NO</div>
        </div>
        <div class="card">
            <div class="card-title">Blink Stats</div>
            <div id="blinkTotal" class="card-value">0</div>
            <div id="blinkRate" style="color: #94a3b8; font-size: 13px; margin-top: 4px;">Rate: 0/min</div>
        </div>
        <div class="card">
            <div class="card-title">Left Eye Openness</div>
            <div id="leftOpenVal" class="card-value">0%</div>
            <div class="meter"><div id="leftOpenMeter" class="meter-fill"></div></div>
        </div>
        <div class="card">
            <div class="card-title">Right Eye Openness</div>
            <div id="rightOpenVal" class="card-value">0%</div>
            <div class="meter"><div id="rightOpenMeter" class="meter-fill"></div></div>
        </div>
        <div class="card">
            <div class="card-title">Head Pose (Y / P / R)</div>
            <div id="headPose" class="card-value" style="font-size: 20px;">0° / 0° / 0°</div>
            <div id="fpsVal" style="color: #94a3b8; font-size: 13px; margin-top: 4px;">Frame ID: 0</div>
        </div>
    </div>

    <div class="card">
        <div class="card-title">Live WebSocket JSON Stream (ws://localhost:8000/ws/tracking)</div>
        <div id="jsonFeed" class="json-box">Waiting for data stream...</div>
    </div>

    <script>
        const wsUrl = `ws://${location.host}/ws/tracking`;
        let ws;

        function connect() {
            ws = new WebSocket(wsUrl);
            const statusEl = document.getElementById('status');

            ws.onopen = () => {
                statusEl.textContent = 'Live Stream Connected';
                statusEl.className = 'status-badge online';
            };

            ws.onmessage = (event) => {
                const data = JSON.parse(event.data);
                document.getElementById('jsonFeed').textContent = JSON.stringify(data, null, 2);

                if (data.face) {
                    const fEl = document.getElementById('faceDetected');
                    fEl.textContent = data.face.detected ? 'YES' : 'NO';
                    fEl.style.color = data.face.detected ? '#10b981' : '#ef4444';
                    document.getElementById('faceConfidence').textContent = `Confidence: ${(data.face.confidence * 100).toFixed(1)}%`;
                }
                if (data.gaze) {
                    document.getElementById('gazeDirection').textContent = data.gaze.direction || '--';
                }
                if (data.fixation) {
                    document.getElementById('fixationState').textContent = `Fixation: ${data.fixation.is_fixating ? 'YES' : 'NO'}`;
                }
                if (data.blink) {
                    document.getElementById('blinkTotal').textContent = data.blink.total_blinks ?? 0;
                    document.getElementById('blinkRate').textContent = `Rate: ${(data.blink.blink_rate_per_min || 0).toFixed(1)}/min`;
                }
                if (data.eyes && data.eyes.left) {
                    const lProb = Math.round((data.eyes.left.open_probability || 0) * 100);
                    document.getElementById('leftOpenVal').textContent = lProb + '%';
                    document.getElementById('leftOpenMeter').style.width = lProb + '%';
                }
                if (data.eyes && data.eyes.right) {
                    const rProb = Math.round((data.eyes.right.open_probability || 0) * 100);
                    document.getElementById('rightOpenVal').textContent = rProb + '%';
                    document.getElementById('rightOpenMeter').style.width = rProb + '%';
                }
                if (data.head_pose) {
                    document.getElementById('headPose').textContent = `${data.head_pose.yaw?.toFixed(1)}° / ${data.head_pose.pitch?.toFixed(1)}° / ${data.head_pose.roll?.toFixed(1)}°`;
                }
                document.getElementById('fpsVal').textContent = `Frame ID: ${data.frame_id}`;
            };

            ws.onclose = () => {
                statusEl.textContent = 'Disconnected (Retrying...)';
                statusEl.className = 'status-badge offline';
                setTimeout(connect, 2000);
            };
        }

        connect();
    </script>
</body>
</html>"""
    return HTMLResponse(content=html_content)


@app.get("/health", tags=["System"])
async def health_check():
    """Health check endpoint."""
    return JSONResponse(
        content={
            "status": "healthy",
            "service": "eye_tracking",
            "ws_clients": ws_manager.connection_count,
        }
    )


@app.get("/config", tags=["System"])
async def get_config():
    """Return current configuration."""
    return JSONResponse(
        content={
            "camera": settings.camera.model_dump(),
            "detection": settings.detection.model_dump(),
            "blink": settings.blink.model_dump(),
            "gaze": settings.gaze.model_dump(),
            "fixation": settings.fixation.model_dump(),
            "smoothing": settings.smoothing.model_dump(),
            "server": settings.server.model_dump(),
            "logging": settings.logging.model_dump(),
            "openness": settings.openness.model_dump(),
        }
    )


@app.get("/schema", tags=["System"])
async def get_schema():
    """Return the JSON schema for TrackingFrame."""
    return JSONResponse(content=TrackingFrame.model_json_schema())


# ============================================================================
# WebSocket endpoint
# ============================================================================
@app.websocket("/ws/tracking")
async def websocket_endpoint(websocket: WebSocket):
    """
    WebSocket endpoint for real-time tracking data.

    Clients connect here to receive a continuous stream of
    TrackingFrame JSON messages (one per processed frame).
    """
    await ws_manager.connect(websocket)
    try:
        # Keep the connection alive by waiting for client messages
        # (clients don't need to send anything, but we listen for disconnect)
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        await ws_manager.disconnect(websocket)
    except Exception:
        await ws_manager.disconnect(websocket)


# ============================================================================
# WebSocket frame ingestion endpoint (for mobile phone streaming)
# ============================================================================
from streaming.session_manager import network_session_manager
from streaming.network_pipeline import NetworkPipeline

@app.websocket("/ws/ingest/{session_id}")
async def websocket_ingest(websocket: WebSocket, session_id: str):
    """
    WebSocket endpoint for receiving frames from mobile devices.
    
    Mobile app connects here and streams JPEG frames. Each frame
    is decoded and fed through the existing detection/tracking pipeline.
    
    Frame format: Binary JPEG data (not base64 - more efficient)
    Expected rate: 10-15 FPS from mobile device
    """
    await websocket.accept()
    logger.info(f"Mobile client connected: session_id={session_id}")
    
    # Create streaming session
    session = await network_session_manager.create_session(session_id, settings.camera)
    
    # Start processing pipeline for this session
    pipeline = NetworkPipeline(session, settings, ws_publisher)
    await pipeline.start()
    
    try:
        while True:
            # Receive frame data (binary JPEG)
            frame_bytes = await websocket.receive_bytes()
            timestamp = time.time()
            
            # Push frame to the session's buffer
            success = await session.frame_provider.push_frame(frame_bytes, timestamp)
            
            if not success:
                logger.warning(f"Failed to process frame for session {session_id}")
                
    except WebSocketDisconnect:
        logger.info(f"Mobile client disconnected: session_id={session_id}")
    except Exception as e:
        logger.error(f"Error in ingestion endpoint for session {session_id}: {e}")
    finally:
        # Clean up session and pipeline
        await pipeline.stop()
        await network_session_manager.close_session(session_id)


# ============================================================================
# Session management endpoints
# ============================================================================
@app.get("/sessions", tags=["Sessions"])
async def list_sessions():
    """List all active streaming sessions."""
    return JSONResponse(
        content={
            "active_sessions": network_session_manager.get_session_ids(),
            "count": network_session_manager.active_session_count,
        }
    )


@app.delete("/sessions/{session_id}", tags=["Sessions"])
async def close_session(session_id: str):
    """Manually close a streaming session."""
    await network_session_manager.close_session(session_id)
    return JSONResponse(content={"status": "closed", "session_id": session_id})


# ============================================================================
# Entry point
# ============================================================================
if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        "app:app",
        host=settings.server.host,
        port=settings.server.port,
        log_level="info",
    )
