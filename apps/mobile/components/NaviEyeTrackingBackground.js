import { naviConfig } from '@/lib/naviConfig';
import { NaviEyeTrackingService } from '@/services/NaviEyeTrackingService';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';

/**
 * Background Eye Tracking Component
 *
 * Runs invisibly in the background and streams batched eye tracking data.
 * Captures locally at a low rate, then sends accumulated frames periodically
 * so the main app UI stays responsive.
 */

const CAPTURE_FPS = 3;
const BATCH_INTERVAL_MS = 5000;
const MIN_FRAMES_BEFORE_FLUSH = 2;

export default function NaviEyeTrackingBackground() {
  const cameraRef = useRef(null);
  const serviceRef = useRef(null);
  const statsIntervalRef = useRef(null);
  const [permission, requestPermission] = useCameraPermissions();

  useEffect(() => {
    initializeTracking();

    return () => {
      if (statsIntervalRef.current) {
        clearInterval(statsIntervalRef.current);
        statsIntervalRef.current = null;
      }

      if (serviceRef.current) {
        console.log('[EyeTracking] Stopping background service');
        serviceRef.current.destroy();
        serviceRef.current = null;
      }
    };
  }, []);

  const handleCameraReady = () => {
    if (permission?.granted && cameraRef.current && !serviceRef.current) {
      startTracking();
    }
  };

  const initializeTracking = async () => {
    try {
      if (permission === null) {
        console.log('[EyeTracking] Checking camera permission...');
        return;
      }

      if (!permission?.granted) {
        console.log('[EyeTracking] Requesting camera permission...');
        const result = await requestPermission();
        if (!result.granted) {
          console.warn('[EyeTracking] Camera permission denied - eye tracking disabled');
          return;
        }
      }

      console.log('[EyeTracking] Camera permission granted');
    } catch (error) {
      console.error('[EyeTracking] Permission error:', error);
    }
  };

  const startTracking = async () => {
    try {
      // Holding the front camera open to stream frames at an unreachable host
      // costs battery and a privacy indicator for nothing.
      if (!naviConfig.eyeTrackingUrl) {
        console.warn('[EyeTracking] No backend configured — tracking not started');
        return;
      }

      console.log('[EyeTracking] Initializing background service...');

      serviceRef.current = new NaviEyeTrackingService({
        backendUrl: naviConfig.eyeTrackingUrl,
        captureFps: CAPTURE_FPS,
        batchIntervalMs: BATCH_INTERVAL_MS,
        minFramesBeforeFlush: MIN_FRAMES_BEFORE_FLUSH,
        maxBufferFrames: CAPTURE_FPS * (BATCH_INTERVAL_MS / 1000) + 2,
        onStateChanged: (state) => {
          console.log('[EyeTracking] State changed:', state);
        },
        onError: (error) => {
          console.error('[EyeTracking] Error:', error);
        },
      });

      await new Promise((resolve) => setTimeout(resolve, 500));

      if (!cameraRef.current) {
        console.error('[EyeTracking] Camera ref not available');
        return;
      }

      serviceRef.current.setCameraRef(cameraRef.current);
      await serviceRef.current.start();

      console.log('[EyeTracking] Background streaming started (batched mode)');

      statsIntervalRef.current = setInterval(() => {
        if (serviceRef.current) {
          const stats = serviceRef.current.getStats();
          console.log('[EyeTracking] Stats:', {
            captured: stats.framesCaptured,
            sent: stats.framesSent,
            buffered: stats.bufferedFrames,
            batches: stats.batchesSent,
            captureFps: stats.captureFps,
            duration: stats.sessionDuration + 's',
          });
        }
      }, 30000);
    } catch (error) {
      console.error('[EyeTracking] Failed to start:', error);
    }
  };

  if (!permission?.granted) {
    return null;
  }

  return (
    <View style={styles.container} pointerEvents="none">
      <CameraView
        ref={cameraRef}
        style={styles.camera}
        facing="front"
        mode="picture"
        animateShutter={false}
        enableTorch={false}
        onCameraReady={handleCameraReady}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: 1,
    height: 1,
    opacity: 0,
    overflow: 'hidden',
    zIndex: -1000,
    pointerEvents: 'none',
  },
  camera: {
    width: 320,
    height: 240,
  },
});
