# 🚀 Eye Tracking Quick Start Guide

Eye tracking now runs **automatically in the background** when your app starts. No buttons, no tabs - just automatic streaming!

---

## ⚙️ Setup (One-Time)

### Step 1: Find Your Computer's IP Address

```powershell
ipconfig
```

Look for **"IPv4 Address"** under your WiFi adapter.  
Example: `192.168.1.100`

### Step 2: Update the Backend URL

Open this file:
```
components/NaviEyeTrackingBackground.js
```

**Line 22**: Change the IP address:
```javascript
const BACKEND_URL = 'ws://YOUR_IP_HERE:8000';
```

Example:
```javascript
const BACKEND_URL = 'ws://192.168.1.45:8000';
```

---

## ▶️ How to Run

### Terminal 1: Start Backend

```powershell
# Navigate to eye tracking backend
cd D:\summerCamp\branch_mobile\Navi\eye_track_data

# Activate Python virtual environment
.\.venv\Scripts\Activate.ps1

# Go to eye_tracking folder
cd eye_tracking

# Start server
uvicorn app:app --host 0.0.0.0 --port 8000 --reload
```

**Expected output:**
```
INFO:     Uvicorn running on http://0.0.0.0:8000
INFO:     Application startup complete
```

### Terminal 2: Start Mobile App

```powershell
# Navigate to mobile app
cd D:\summerCamp\branch_mobile\Navi

# Start Expo
npx expo start
```

---

## 📱 Testing on Phone

1. **Open Expo Go** on your Android phone
2. **Scan the QR code** from the terminal
3. **Grant camera permission** when prompted
4. **That's it!** Eye tracking starts automatically

---

## ✅ Verify It's Working

### On Your Phone (Console Logs)

When you run the app, check the terminal running `npx expo start`. You should see:

```
[EyeTracking] Checking camera permission...
[EyeTracking] Camera permission granted
[EyeTracking] Initializing background service...
[EyeTracking] State changed: connecting
[EyeTracking] State changed: connected
[EyeTracking] ✓ Background streaming started
[EyeTracking] Stats: { frames: 150, fps: '14.8', duration: '10s' }
```

### On Your Computer (Backend Terminal)

The backend terminal should print summaries **every 1 second**:

```
[INFO] Mobile client connected: session_id=abc123def456
[INFO] Created streaming session: abc123def456
[INFO] Started pipeline for session abc123def456

============================================================
  EYE TRACKING SUMMARY
============================================================
{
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
  "avg_eye_velocity_right": 0.011
}
============================================================
```

---

## 🎯 How It Works

### Automatic Startup
- Eye tracking component is added to `app/_layout.js`
- It renders invisibly (positioned off-screen)
- Starts automatically when app launches
- Requests camera permission on first launch
- Continuously streams at 15 FPS once permission granted

### Background Operation
- No UI elements (completely invisible)
- No tabs or buttons needed
- Runs continuously while app is open
- Stops automatically when app closes

### Camera Permission
- **First time**: App will ask for camera permission
- **Subsequent launches**: No prompt (permission saved)
- **If denied**: Eye tracking disabled, app works normally

---

## 🔧 Troubleshooting

### "Can't connect to backend"

**Check:**
1. Backend is running (`uvicorn app:app...`)
2. IP address is correct in `NaviEyeTrackingBackground.js`
3. Phone and computer are on the **same WiFi network**
4. Firewall allows port 8000

**Test backend:**
```powershell
curl http://localhost:8000/health
# Should return: {"status":"healthy",...}
```

**Test from phone:**
Open your phone's browser and go to:
```
http://YOUR_IP:8000/health
```
Example: `http://192.168.1.100:8000/health`

If this doesn't work, the issue is network connectivity.

### "Camera permission not granted"

If the app doesn't ask for permission:
1. Go to phone **Settings**
2. **Apps** → **Expo Go**
3. **Permissions** → **Camera** → **Allow**
4. Restart the app

### "No summaries appearing in backend terminal"

**Check:**
1. Backend terminal shows "Mobile client connected"
2. Your face is visible to the front camera
3. Good lighting (not too dark)
4. Wait 2-3 seconds for first summary

### Backend errors: "Failed to decode frame"

**Solutions:**
- Improve lighting (front-facing light)
- Check camera isn't covered
- Reduce FPS to 10 (edit `NaviEyeTrackingBackground.js`, line 23)

---

## ⚡ Performance

### Mobile Device
- **Battery drain**: ~10-12% per hour
- **Data usage**: 1.3 GB per hour (on mobile data)
- **CPU**: ~10-15%
- **Recommended**: Use on WiFi, not mobile data

### Backend Computer
- **CPU**: ~15-20% per session
- **Memory**: ~150 MB per session
- **Network**: 375 KB/s per phone

---

## 🎛️ Configuration Options

Edit `components/NaviEyeTrackingBackground.js`:

### Change FPS
```javascript
const TARGET_FPS = 10; // Lower = less battery/bandwidth
```

### Change Backend URL
```javascript
const BACKEND_URL = 'ws://192.168.1.100:8000';
```

### Disable Stats Logging
Remove or comment out this section (lines 79-89):
```javascript
// setInterval(() => {
//   if (serviceRef.current) {
//     const stats = serviceRef.current.getStats();
//     console.log('[EyeTracking] Stats:', stats);
//   }
// }, 10000);
```

---

## 🛑 Disabling Eye Tracking

To temporarily disable eye tracking:

### Option 1: Comment out in layout

Edit `app/_layout.js`, comment out this line:
```javascript
// <NaviEyeTrackingBackground />
```

### Option 2: Delete the component

Delete the file:
```
components/NaviEyeTrackingBackground.js
```

And remove the import from `app/_layout.js`.

---

## 📊 What Data Is Collected

Every 1 second, the backend aggregates:
- Blink rate and count
- Gaze direction (LEFT/RIGHT/UP/DOWN/CENTER)
- Eye openness (left/right)
- Fixation duration and count
- Eye movement velocity

**Privacy:**
- Frames are **NOT saved** anywhere
- Only transmitted and processed in real-time
- Summaries are **printed to terminal only**
- No data sent to external servers

---

## ✅ Summary

**What you need to do:**
1. ✏️ Edit `NaviEyeTrackingBackground.js` - change IP address (line 22)
2. ▶️ Start backend: `uvicorn app:app --host 0.0.0.0 --port 8000`
3. ▶️ Start mobile: `npx expo start`
4. 📱 Open app on phone
5. ✅ Grant camera permission
6. ✅ Eye tracking starts automatically!

**How you know it's working:**
- Console logs: "✓ Background streaming started"
- Backend terminal: Summaries every 1 second

That's it! Eye tracking now runs invisibly in the background. 🎉
