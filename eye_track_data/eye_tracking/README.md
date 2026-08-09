# Eye Tracking Service

A production-ready, real-time Eye Tracking Module built with Python, FastAPI, OpenCV, and MediaPipe.

> **This module ONLY detects, measures, tracks, and serializes eye-tracking features into structured JSON.** It does NOT perform accessibility analysis, classify disabilities, make AI decisions, or generate recommendations.

---

## Architecture

```
Webcam ──▶ FrameProvider ──▶ FaceDetector ──▶ LandmarkDetector ──▶ IrisDetector
                                    │                │                    │
                                    ▼                ▼                    ▼
                              HeadPoseEstimator  BlinkDetector    GazeTracker
                                    │                │                │
                                    ▼                ▼                ▼
                              OpennessEstimator  FixationDetector  EyeVelocity
                                    │                │                │
                                    └────────────────┼────────────────┘
                                                     ▼
                                              TrackingFrame (JSON)
                                                     │
                                         ┌───────────┼───────────┐
                                         ▼           ▼           ▼
                                    WebSocket   JSONL Logger  Redis/Kafka
                                    Broadcast    (optional)    (optional)
```

### Pipeline

1. **Capture**: Webcam frames at 30 FPS with timestamps and sequential IDs
2. **Detect**: Face detection + 478-point landmark mesh (MediaPipe FaceMesh)
3. **Extract**: Eye contours, iris centers, eyelid geometry
4. **Track**: Gaze direction, blink detection (EAR), eye openness, head pose (solvePnP)
5. **Analyze**: Fixation detection, eye velocity, signal smoothing (One Euro Filter)
6. **Stream**: Structured JSON via WebSocket at ~30 FPS

---

## Project Structure

```
eye_tracking/
├── app.py                          # FastAPI application & pipeline orchestrator
├── config.py                       # Centralized configuration (env vars supported)
├── requirements.txt                # Python dependencies
│
├── camera/
│   ├── webcam.py                   # OpenCV webcam capture wrapper
│   └── frame_provider.py           # Frame sequencing & session management
│
├── detectors/
│   ├── face_detector.py            # MediaPipe face detection (478 landmarks)
│   ├── landmark_detector.py        # Eye-specific landmark extraction
│   ├── iris_detector.py            # Iris center/ring from refined landmarks
│   └── head_pose.py                # Head pose via cv2.solvePnP
│
├── tracking/
│   ├── gaze_tracker.py             # Gaze direction & 3D vector estimation
│   ├── blink_detector.py           # EAR-based blink detection & rate
│   ├── fixation_detector.py        # Gaze stability / fixation detection
│   ├── eye_velocity.py             # Iris movement velocity computation
│   ├── openness.py                 # Eye openness probability (0-1)
│   └── smoothing.py                # Moving Average & One Euro Filter
│
├── models/
│   ├── eye_data.py                 # Internal eye tracking dataclasses
│   ├── gaze_data.py                # Internal gaze/pose/fixation dataclasses
│   ├── frame_data.py               # Pydantic output models (JSON sections)
│   └── json_schema.py              # TrackingFrame — root JSON schema
│
├── streaming/
│   ├── websocket_server.py         # WebSocket connection manager & broadcast
│   ├── publisher.py                # Abstract publisher (WS, Redis, Kafka)
│   └── json_writer.py              # Thread-safe JSONL file logger
│
├── utils/
│   └── __init__.py                 # Shared utilities (distance, logging, etc.)
│
└── tests/
    ├── conftest.py                 # Pytest configuration
    ├── test_ear_calculation.py     # EAR formula tests
    ├── test_blink_detector.py      # Blink state machine tests
    ├── test_gaze_estimation.py     # Gaze direction classification tests
    ├── test_head_pose.py           # Euler angle decomposition tests
    └── test_json_serialization.py  # Schema compliance & round-trip tests
```

---

## Installation

### Prerequisites
- Python 3.11+
- A webcam connected to the machine
- pip

### Setup

```bash
cd eye_tracking

# Create virtual environment (recommended)
python -m venv venv
venv\Scripts\activate          # Windows
# source venv/bin/activate     # macOS/Linux

# Install dependencies
pip install -r requirements.txt
```

---

## Usage

### Start the Server

```bash
cd eye_tracking
uvicorn app:app --host 0.0.0.0 --port 8000
```

Or directly:
```bash
python app.py
```

### Connect a WebSocket Client

**Browser Console:**
```javascript
const ws = new WebSocket('ws://localhost:8000/ws/tracking');
ws.onmessage = (event) => {
    const data = JSON.parse(event.data);
    console.log(data);
};
```

**wscat (CLI):**
```bash
npx wscat -c ws://localhost:8000/ws/tracking
```

**Python:**
```python
import asyncio
import websockets
import json

async def listen():
    async with websockets.connect("ws://localhost:8000/ws/tracking") as ws:
        async for message in ws:
            data = json.loads(message)
            print(f"Frame {data['frame_id']}: gaze={data['gaze']['direction']}")

asyncio.run(listen())
```

---

## API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/health` | Health check (status, active WS clients) |
| `GET` | `/config` | Current configuration dump |
| `GET` | `/schema` | JSON Schema for TrackingFrame |
| `WS` | `/ws/tracking` | Real-time tracking data stream |

---

## JSON Output Schema

Every processed frame produces one JSON message:

```json
{
    "timestamp": 1723452345.234,
    "frame_id": 1254,
    "session_id": "abc123def456",
    "face": {
        "detected": true,
        "confidence": 0.99
    },
    "head_pose": {
        "yaw": 1.4,
        "pitch": -2.1,
        "roll": 0.3
    },
    "eyes": {
        "left": {
            "center": [0.43, 0.56],
            "iris": [0.44, 0.55],
            "ear": 0.29,
            "open_probability": 0.94
        },
        "right": {
            "center": [0.61, 0.55],
            "iris": [0.60, 0.54],
            "ear": 0.30,
            "open_probability": 0.93
        }
    },
    "blink": {
        "active": false,
        "count": 8,
        "blink_rate": 17.2
    },
    "gaze": {
        "direction": "CENTER",
        "vector": [0.02, -0.05, 0.99]
    },
    "fixation": {
        "active": true,
        "duration_ms": 214,
        "centroid": [0.52, 0.48]
    },
    "eye_velocity": {
        "left": 5.3,
        "right": 4.8
    }
}
```

### Field Reference

| Field | Type | Description |
|-------|------|-------------|
| `timestamp` | `float` | Unix timestamp with fractional seconds |
| `frame_id` | `int` | Sequential frame identifier |
| `session_id` | `string` | Session UUID (12 hex chars) |
| `face.detected` | `bool` | Whether a face was detected |
| `face.confidence` | `float` | Detection confidence [0, 1] |
| `head_pose.yaw` | `float` | Left-right head rotation (degrees) |
| `head_pose.pitch` | `float` | Up-down head rotation (degrees) |
| `head_pose.roll` | `float` | Head tilt (degrees) |
| `eyes.{side}.center` | `[x, y]` | Eye center, normalized [0, 1] |
| `eyes.{side}.iris` | `[x, y]` | Iris center, normalized [0, 1] |
| `eyes.{side}.ear` | `float` | Eye Aspect Ratio |
| `eyes.{side}.open_probability` | `float` | Eye openness [0, 1] |
| `blink.active` | `bool` | Blink currently in progress |
| `blink.count` | `int` | Total blinks this session |
| `blink.blink_rate` | `float` | Blinks per minute (rolling 60s) |
| `gaze.direction` | `string` | LEFT, RIGHT, UP, DOWN, CENTER |
| `gaze.vector` | `[x, y, z]` | Normalized 3D gaze vector |
| `fixation.active` | `bool` | Fixation currently detected |
| `fixation.duration_ms` | `float` | Current fixation duration (ms) |
| `fixation.centroid` | `[x, y]` | Fixation centroid, normalized |
| `eye_velocity.left` | `float` | Left eye velocity (norm/sec) |
| `eye_velocity.right` | `float` | Right eye velocity (norm/sec) |

---

## Configuration

All settings can be overridden via environment variables:

| Variable | Default | Description |
|----------|---------|-------------|
| `ET_CAMERA_DEVICE` | `0` | Camera device index |
| `ET_CAMERA_WIDTH` | `640` | Capture width |
| `ET_CAMERA_HEIGHT` | `480` | Capture height |
| `ET_CAMERA_FPS` | `30` | Target FPS |
| `ET_BLINK_EAR_THRESHOLD` | `0.21` | EAR blink threshold |
| `ET_BLINK_CONSEC_FRAMES` | `3` | Consecutive frames for blink |
| `ET_GAZE_HORIZONTAL_DEAD_ZONE` | `0.15` | Gaze horizontal dead zone |
| `ET_GAZE_VERTICAL_DEAD_ZONE` | `0.15` | Gaze vertical dead zone |
| `ET_FIXATION_VELOCITY_THRESHOLD` | `0.02` | Fixation velocity threshold |
| `ET_FIXATION_MIN_DURATION_MS` | `100` | Min fixation duration (ms) |
| `ET_SMOOTH_ENABLED` | `true` | Enable signal smoothing |
| `ET_SMOOTH_METHOD` | `one_euro` | Smoothing method |
| `ET_SERVER_HOST` | `0.0.0.0` | Server host |
| `ET_SERVER_PORT` | `8000` | Server port |
| `ET_LOG_JSONL_ENABLED` | `false` | Enable JSONL file logging |
| `ET_LOG_JSONL_PATH` | `./tracking_output.jsonl` | JSONL output path |

---

## Testing

```bash
cd eye_tracking
pytest tests/ -v
```

---

## Performance Targets

| Metric | Target |
|--------|--------|
| FPS | ~30 |
| Latency | < 50 ms per frame |
| CPU | Optimized (single pipeline thread) |
| Memory | Stable (no leaks, bounded queues) |
| Thread Safety | ✅ Lock-protected shared state |

---

## Error Handling

The service gracefully handles:
- **No face detected** → outputs `face.detected = false`
- **Multiple faces** → tracks the first (highest confidence)
- **Temporary tracking loss** → resets smoothing on re-detection
- **Camera disconnect** → processing loop exits cleanly
- **Low confidence** → passes through confidence value for downstream filtering
- **WebSocket client disconnect** → automatic cleanup

---

## Constraints

This module **MUST NOT**:
- ❌ Predict disabilities
- ❌ Classify users
- ❌ Infer medical conditions
- ❌ Generate recommendations
- ❌ Contain any LLM
- ❌ Include any AI decision-making

It **ONLY**:
- ✅ Detects faces and landmarks
- ✅ Tracks eyes, iris, and gaze
- ✅ Measures blinks, openness, velocity
- ✅ Estimates head pose
- ✅ Serializes structured JSON
- ✅ Streams data for downstream consumption
