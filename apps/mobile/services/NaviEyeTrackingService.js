/**
 * NAVI — Eye Tracking Service (Mobile Camera Streaming)
 *
 * Captures frames from the front camera, buffers them locally, and sends
 * batches to the backend eye-tracking service over WebSocket.
 *
 * Performance design:
 *  • Serial capture (never overlap takePictureAsync calls)
 *  • Local frame buffer before network send
 *  • Periodic batch flush instead of per-frame WebSocket traffic
 *  • Pauses when the app is backgrounded
 */

import { Camera } from 'expo-camera';
import { AppState, InteractionManager } from 'react-native';

export class NaviEyeTrackingService {
  constructor({
    backendUrl,
    sessionId = null,
    captureFps,
    targetFps = 3,
    batchIntervalMs = 5000,
    minFramesBeforeFlush = 2,
    maxBufferFrames = 30,
    onStateChanged,
    onError,
  }) {
    this.backendUrl = backendUrl;
    this.sessionId = sessionId || this._generateSessionId();
    this.captureFps = captureFps ?? Math.min(targetFps, 5);
    this.batchIntervalMs = batchIntervalMs;
    this.minFramesBeforeFlush = minFramesBeforeFlush;
    this.maxBufferFrames = maxBufferFrames;
    this.onStateChanged = onStateChanged;
    this.onError = onError;

    this.ws = null;
    this.cameraRef = null;
    this.isStreaming = false;
    this.isCapturing = false;
    this.isFlushing = false;
    this.captureTimeout = null;
    this.batchInterval = null;
    this.reconnectTimeout = null;
    this.appStateSubscription = null;

    this.frameBuffer = [];
    this.frameCount = 0;
    this.framesSent = 0;
    this.batchesSent = 0;
    this.startTime = null;
    this.appState = AppState.currentState;
  }

  _generateSessionId() {
    const hex = '0123456789abcdef';
    let id = '';
    for (let i = 0; i < 12; i++) {
      id += hex[Math.floor(Math.random() * 16)];
    }
    return id;
  }

  static async requestCameraPermission() {
    try {
      const { status } = await Camera.requestCameraPermissionsAsync();
      return status === 'granted';
    } catch (error) {
      console.error('Error requesting camera permission:', error);
      return false;
    }
  }

  static async checkCameraPermission() {
    try {
      const { status } = await Camera.getCameraPermissionsAsync();
      return status === 'granted';
    } catch (error) {
      console.error('Error checking camera permission:', error);
      return false;
    }
  }

  _shouldCapture() {
    return (
      this.isStreaming &&
      this.appState === 'active' &&
      this.cameraRef &&
      this.ws &&
      this.ws.readyState === WebSocket.OPEN &&
      !this.isCapturing
    );
  }

  _connect() {
    const wsUrl = `${this.backendUrl}/ws/ingest/${this.sessionId}`;
    console.log(`[EyeTracking] Connecting to: ${wsUrl}`);

    this.ws = new WebSocket(wsUrl);

    this.ws.onopen = () => {
      console.log(`[EyeTracking] WebSocket connected, session_id=${this.sessionId}`);
      this.onStateChanged?.('connected');

      if (this.cameraRef && !this.captureTimeout && !this.batchInterval) {
        this._startCaptureLoop();
      }
    };

    this.ws.onerror = (error) => {
      console.error('[EyeTracking] WebSocket error:', error);
      this.onError?.('WebSocket connection error');
      this.onStateChanged?.('error');
    };

    this.ws.onclose = () => {
      console.log('[EyeTracking] WebSocket closed');
      this.onStateChanged?.('disconnected');

      if (this.isStreaming) {
        this._scheduleReconnect();
      }
    };
  }

  _scheduleReconnect() {
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
    }

    this.reconnectTimeout = setTimeout(() => {
      if (this.isStreaming) {
        console.log('[EyeTracking] Attempting to reconnect...');
        this._connect();
      }
    }, 3000);
  }

  _disconnect() {
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }

    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }

  _watchAppState() {
    this.appStateSubscription = AppState.addEventListener('change', (nextState) => {
      const wasActive = this.appState === 'active';
      this.appState = nextState;

      if (nextState === 'active' && !wasActive && this.isStreaming) {
        this._scheduleNextCapture(500);
      }
    });
  }

  _unwatchAppState() {
    if (this.appStateSubscription) {
      this.appStateSubscription.remove();
      this.appStateSubscription = null;
    }
  }

  _startCaptureLoop() {
    this.startTime = Date.now();
    this.frameCount = 0;
    this.framesSent = 0;
    this.batchesSent = 0;
    this.frameBuffer = [];

    this.batchInterval = setInterval(() => {
      this._flushBuffer();
    }, this.batchIntervalMs);

    this._watchAppState();
    this._scheduleNextCapture(0);

    console.log(
      `[EyeTracking] Capture started at ${this.captureFps} FPS, ` +
      `batch send every ${this.batchIntervalMs / 1000}s`
    );
  }

  _stopCaptureLoop() {
    if (this.captureTimeout) {
      clearTimeout(this.captureTimeout);
      this.captureTimeout = null;
    }

    if (this.batchInterval) {
      clearInterval(this.batchInterval);
      this.batchInterval = null;
    }

    this._unwatchAppState();
    this._flushBufferSync();

    if (this.startTime) {
      const elapsed = (Date.now() - this.startTime) / 1000;
      const actualFps = this.frameCount / elapsed;
      console.log(
        `[EyeTracking] Capture stopped: ${this.frameCount} frames buffered, ` +
        `${this.framesSent} frames sent in ${this.batchesSent} batches, ` +
        `${actualFps.toFixed(1)} capture FPS`
      );
    }
  }

  _scheduleNextCapture(delayMs = 1000 / this.captureFps) {
    if (this.captureTimeout) {
      clearTimeout(this.captureTimeout);
    }

    this.captureTimeout = setTimeout(() => {
      this._captureFrame();
    }, delayMs);
  }

  async _captureFrame() {
    if (!this._shouldCapture()) {
      if (this.isStreaming) {
        this._scheduleNextCapture();
      }
      return;
    }

    this.isCapturing = true;

    try {
      await new Promise((resolve) => {
        InteractionManager.runAfterInteractions(resolve);
      });

      const photo = await this.cameraRef.takePictureAsync({
        quality: 0.3,
        base64: false,
        skipProcessing: true,
        imageType: 'jpg',
        exif: false,
        shutterSound: false,
      });

      if (!photo?.uri) {
        console.warn('[EyeTracking] No frame data received');
        return;
      }

      const response = await fetch(photo.uri);
      const frameData = await response.arrayBuffer();

      if (frameData.byteLength === 0) {
        return;
      }

      this.frameBuffer.push(frameData);
      this.frameCount++;

      if (
        this.frameBuffer.length >= this.minFramesBeforeFlush ||
        this.frameBuffer.length >= this.maxBufferFrames
      ) {
        this._flushBuffer();
      }
    } catch (error) {
      console.error('[EyeTracking] Error capturing frame:', error);
      if (error.message?.includes('takePictureAsync')) {
        console.warn('[EyeTracking] Camera capture not available, check camera permissions and state');
      }
    } finally {
      this.isCapturing = false;

      if (this.isStreaming) {
        this._scheduleNextCapture();
      }
    }
  }

  _flushBufferSync() {
    if (
      !this.ws ||
      this.ws.readyState !== WebSocket.OPEN ||
      this.frameBuffer.length === 0
    ) {
      return;
    }

    const batch = this.frameBuffer.splice(0, this.frameBuffer.length);
    let sentInBatch = 0;

    try {
      for (const frameData of batch) {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
          this.frameBuffer.unshift(...batch.slice(sentInBatch));
          break;
        }

        this.ws.send(frameData);
        this.framesSent++;
        sentInBatch++;
      }

      if (sentInBatch > 0) {
        this.batchesSent++;
      }
    } catch (error) {
      console.error('[EyeTracking] Error sending final batch:', error);
    }
  }

  _flushBuffer() {
    if (
      this.isFlushing ||
      !this.ws ||
      this.ws.readyState !== WebSocket.OPEN ||
      this.frameBuffer.length === 0
    ) {
      return;
    }

    this.isFlushing = true;
    const batch = this.frameBuffer.splice(0, this.frameBuffer.length);

    this._sendBatch(batch).finally(() => {
      this.isFlushing = false;
    });
  }

  async _sendBatch(batch) {
    try {
      let sentInBatch = 0;

      for (const frameData of batch) {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
          this.frameBuffer.unshift(...batch.slice(sentInBatch));
          break;
        }

        this.ws.send(frameData);
        this.framesSent++;
        sentInBatch++;

        // Yield between frames so capture/UI can keep running.
        await new Promise((resolve) => setTimeout(resolve, 0));
      }

      if (sentInBatch > 0) {
        this.batchesSent++;

        if (this.batchesSent === 1 || this.batchesSent % 6 === 0) {
          const elapsed = (Date.now() - this.startTime) / 1000;
          const captureFps = this.frameCount / elapsed;
          console.log(
            `[EyeTracking] Batch sent: ${sentInBatch} frames, ` +
            `${this.framesSent} total sent, ${captureFps.toFixed(1)} capture FPS`
          );
        }
      }
    } catch (error) {
      console.error('[EyeTracking] Error sending batch:', error);
      this.onError?.('Failed to send eye tracking batch');
    }
  }

  setCameraRef(ref) {
    this.cameraRef = ref;
  }

  async start() {
    if (this.isStreaming) {
      console.warn('[EyeTracking] Already streaming');
      return;
    }

    const hasPermission = await NaviEyeTrackingService.checkCameraPermission();
    if (!hasPermission) {
      this.onError?.('Camera permission not granted');
      return;
    }

    if (!this.cameraRef) {
      this.onError?.('Camera not initialized');
      return;
    }

    this.isStreaming = true;
    this.onStateChanged?.('connecting');
    this._connect();
  }

  stop() {
    if (!this.isStreaming) {
      return;
    }

    console.log('[EyeTracking] Stopping eye tracking session');
    this.isStreaming = false;

    this._stopCaptureLoop();
    this._disconnect();
    this.frameBuffer = [];

    this.onStateChanged?.('stopped');
  }

  getStats() {
    if (!this.startTime) {
      return {
        framesCaptured: 0,
        framesSent: 0,
        bufferedFrames: 0,
        batchesSent: 0,
        captureFps: 0,
        sessionDuration: 0,
      };
    }

    const elapsed = (Date.now() - this.startTime) / 1000;
    const captureFps = this.frameCount / elapsed;

    return {
      framesCaptured: this.frameCount,
      framesSent: this.framesSent,
      bufferedFrames: this.frameBuffer.length,
      batchesSent: this.batchesSent,
      captureFps: captureFps.toFixed(1),
      sessionDuration: elapsed.toFixed(1),
      sessionId: this.sessionId,
    };
  }

  destroy() {
    this.stop();
    this.cameraRef = null;
    this.onStateChanged = null;
    this.onError = null;
  }
}

let _sharedInstance = null;

export function getSharedEyeTrackingService(config) {
  if (!_sharedInstance) {
    _sharedInstance = new NaviEyeTrackingService(config);
  }
  return _sharedInstance;
}

export function destroySharedEyeTrackingService() {
  if (_sharedInstance) {
    _sharedInstance.destroy();
    _sharedInstance = null;
  }
}
