# Eye Tracking Usage Example

## Minimal Integration Example

Here's how to integrate the eye tracking service into a React Native component:

```javascript
import React, { useRef, useState, useEffect } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Platform } from 'react-native';
import { CameraView } from 'expo-camera';
import { NaviEyeTrackingService } from '@/services/NaviEyeTrackingService';

export default function EyeTrackingDemo() {
  const cameraRef = useRef(null);
  const serviceRef = useRef(null);
  
  const [hasPermission, setHasPermission] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [state, setState] = useState('idle');
  const [stats, setStats] = useState(null);

  useEffect(() => {
    // Check camera permission on mount
    checkPermission();
    
    // Cleanup on unmount
    return () => {
      if (serviceRef.current) {
        serviceRef.current.destroy();
      }
    };
  }, []);

  const checkPermission = async () => {
    const granted = await NaviEyeTrackingService.checkCameraPermission();
    setHasPermission(granted);
  };

  const requestPermission = async () => {
    const granted = await NaviEyeTrackingService.requestCameraPermission();
    setHasPermission(granted);
  };

  const startTracking = async () => {
    if (!hasPermission) {
      await requestPermission();
      return;
    }

    // Initialize service if not already created
    if (!serviceRef.current) {
      serviceRef.current = new NaviEyeTrackingService({
        backendUrl: 'ws://192.168.1.100:8000', // ⚠️ Replace with your backend IP
        targetFps: 15,
        onStateChanged: (newState) => {
          console.log('[EyeTracking] State:', newState);
          setState(newState);
        },
        onError: (error) => {
          console.error('[EyeTracking] Error:', error);
          alert('Eye tracking error: ' + error);
        },
      });
    }

    // Set camera reference and start
    serviceRef.current.setCameraRef(cameraRef.current);
    await serviceRef.current.start();
    setIsStreaming(true);

    // Update stats every second
    const interval = setInterval(() => {
      if (serviceRef.current) {
        setStats(serviceRef.current.getStats());
      }
    }, 1000);

    return () => clearInterval(interval);
  };

  const stopTracking = () => {
    if (serviceRef.current) {
      serviceRef.current.stop();
      setIsStreaming(false);
      setStats(null);
    }
  };

  if (!hasPermission) {
    return (
      <View style={styles.container}>
        <Text style={styles.text}>Camera permission required</Text>
        <TouchableOpacity style={styles.button} onPress={requestPermission}>
          <Text style={styles.buttonText}>Grant Permission</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {/* Camera Preview */}
      <CameraView
        ref={cameraRef}
        style={styles.camera}
        facing="front"
      />

      {/* Status Overlay */}
      <View style={styles.overlay}>
        <View style={styles.statusBox}>
          <Text style={styles.statusText}>Status: {state}</Text>
          {stats && (
            <>
              <Text style={styles.statsText}>Frames sent: {stats.framesSent}</Text>
              <Text style={styles.statsText}>FPS: {stats.actualFps}</Text>
              <Text style={styles.statsText}>Duration: {stats.sessionDuration}s</Text>
              <Text style={styles.statsText}>Session: {stats.sessionId}</Text>
            </>
          )}
        </View>

        {/* Control Buttons */}
        <View style={styles.controls}>
          {!isStreaming ? (
            <TouchableOpacity style={styles.startButton} onPress={startTracking}>
              <Text style={styles.buttonText}>Start Eye Tracking</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity style={styles.stopButton} onPress={stopTracking}>
              <Text style={styles.buttonText}>Stop Eye Tracking</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000',
  },
  camera: {
    flex: 1,
  },
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    justifyContent: 'space-between',
    padding: 20,
    paddingTop: Platform.OS === 'ios' ? 60 : 40,
  },
  statusBox: {
    backgroundColor: 'rgba(0, 0, 0, 0.7)',
    padding: 16,
    borderRadius: 12,
  },
  statusText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '600',
    marginBottom: 8,
  },
  statsText: {
    color: '#aaa',
    fontSize: 13,
    marginTop: 4,
  },
  controls: {
    alignItems: 'center',
  },
  startButton: {
    backgroundColor: '#22C55E',
    paddingHorizontal: 32,
    paddingVertical: 16,
    borderRadius: 12,
  },
  stopButton: {
    backgroundColor: '#EF4444',
    paddingHorizontal: 32,
    paddingVertical: 16,
    borderRadius: 12,
  },
  button: {
    backgroundColor: '#8B5CF6',
    paddingHorizontal: 32,
    paddingVertical: 16,
    borderRadius: 12,
  },
  buttonText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '600',
  },
  text: {
    color: '#fff',
    fontSize: 18,
    marginBottom: 20,
    textAlign: 'center',
  },
});
```

## Backend Setup

1. **Start the eye tracking backend:**

```bash
cd eye_track_data/eye_tracking

# Activate venv (if not already)
# Windows:
.venv\Scripts\activate

# Start server
uvicorn app:app --host 0.0.0.0 --port 8000 --reload
```

2. **Find your computer's IP address:**

```bash
# Windows
ipconfig
# Look for "IPv4 Address" under your WiFi adapter
# Example: 192.168.1.100

# macOS/Linux
ifconfig
# Look for "inet" under en0 or wlan0
```

3. **Update the backendUrl in the component:**

Replace `'ws://192.168.1.100:8000'` with your actual IP address.

## Testing Flow

1. **Start backend** → Terminal should show "Server ready at http://0.0.0.0:8000"
2. **Start mobile app** → `npx expo start`
3. **Open app on device** → Grant camera permission
4. **Tap "Start Eye Tracking"** → Camera preview appears
5. **Backend terminal** → Should show:
   ```
   [INFO] Mobile client connected: session_id=abc123def456
   [INFO] Session abc123def456 - Pipeline FPS: 14.8
   
   ============================================================
     EYE TRACKING SUMMARY
   ============================================================
   {
     "session_id": "abc123def456",
     "window_start": ...,
     "blink_count_in_window": 2,
     "dominant_gaze_direction": "CENTER",
     ...
   }
   ============================================================
   ```
6. **Mobile app** → Stats update every second
7. **Tap "Stop Eye Tracking"** → Streaming stops

## Troubleshooting

### "WebSocket connection error"
- Ensure backend is running
- Check IP address is correct
- Verify phone and computer on same WiFi network
- Test backend: Open `http://YOUR_IP:8000/health` in phone browser

### "Camera permission not granted"
- Go to phone Settings → Apps → Navi → Permissions → Camera → Allow

### "Failed to decode frame"
- Check lighting (need good front-facing light)
- Try reducing FPS to 10

### High CPU/battery drain
- Reduce FPS to 10
- Stop tracking when not needed

## Production Integration

For production, you would:

1. **Add toggle in settings** (don't auto-start)
2. **Use environment variables** for backend URL
3. **Add WSS (secure WebSocket)** for production
4. **Implement authentication** (JWT token)
5. **Handle background/foreground** (pause when app backgrounded)
6. **Add connection indicator** (show status to user)
7. **Implement retry logic** (exponential backoff on failures)

Example settings integration:

```javascript
// In compte.js (settings screen)
const [eyeTrackingEnabled, setEyeTrackingEnabled] = useState(false);

// Toggle
<TouchableOpacity onPress={() => {
  if (eyeTrackingEnabled) {
    eyeTrackingService.stop();
  } else {
    eyeTrackingService.start();
  }
  setEyeTrackingEnabled(!eyeTrackingEnabled);
}}>
  <Text>Eye Tracking: {eyeTrackingEnabled ? 'ON' : 'OFF'}</Text>
</TouchableOpacity>
```

## Notes

- **Battery impact**: Continuous camera + streaming ≈ 10-12% battery per hour
- **Data usage**: ≈ 1.3 GB per hour (on mobile data)
- **Privacy**: Frames are NOT saved, only transmitted and processed
- **Offline**: Does not work offline (requires backend connection)
