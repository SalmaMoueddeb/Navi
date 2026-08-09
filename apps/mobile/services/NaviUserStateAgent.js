/**
 * NAVI — User-State Auto-Detection Agent
 *
 * Watches how the user interacts, in the background, and writes one scored
 * sample per two minutes of ACTIVE time so that "is this user coping better or
 * worse than before" can be answered from evidence rather than guessed.
 *
 * Four decisions worth knowing before changing anything here:
 *
 * ACTIVE TIME, NOT WALL CLOCK. Every rate divides by time the app was actually
 * in the foreground. A phone left in a pocket for three hours must not dilute a
 * struggling user's mis-tap rate to zero.
 *
 * SENSORS ARE DUTY-CYCLED, NOT STREAMED. The accelerometer and gyroscope only
 * come up for a ~3 second burst after the user has finished touching, at most
 * once every 30 seconds. Streaming them all day for a signal that is only valid
 * while the hand is still would cost battery to collect mostly noise.
 *
 * IT EMITS EVERY TICK, EVEN WHEN NOTHING CHANGED. A `changed: false` sample is
 * information: it distinguishes "this user is stable" from "this app was not
 * used", which suppression would conflate.
 *
 * CONSENT GATES EVERYTHING. Nothing is subscribed and nothing is written until
 * consent is on.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Battery from 'expo-battery';
import { Accelerometer, Gyroscope } from 'expo-sensors';
import { AccessibilityInfo, AppState, PixelRatio, Platform } from 'react-native';

import { createNaviUserStateFs } from '@/services/naviUserStateFs';
import { createNaviUserStateStore } from '@/services/NaviUserStateStore';
import {
  alignBurst,
  computeDeviceTremorIndex,
  SAMPLE_RATE_HZ,
  SENSOR_INTERVAL_MS,
} from '@/services/calculations/tremorDetection';
import { buildStateSample } from '@/services/calculations/userStateScoring';
import { mapWireType, summariseWindow } from '@/services/calculations/userStateSignals';

// TEMP (test mode): detection defaults to ON so the pipeline can be exercised
// end to end without a settings screen. MUST be flipped to false, and paired
// with a real consent prompt, before release. Same convention as
// ALWAYS_REPLAY_MINI_GAMES in app/_layout.js.
export const USER_STATE_DETECTION_DEFAULT = true;

// One sample per two minutes of active use (15s in __DEV__ for adaptation tests).
const TICK_ACTIVE_MS =
  typeof __DEV__ !== 'undefined' && __DEV__ ? 15_000 : 2 * 60000;
const TICK_CHECK_MS = 10000;

const BURST_DURATION_MS = 3000;
const BURST_THROTTLE_MS = 30000;
// Let the hand settle after the finger lifts before believing the accelerometer.
const BURST_SETTLE_DELAY_MS = 400;

// Bounded so a long session cannot grow the buffer without limit.
const MAX_BUFFERED_EVENTS = 4000;

const TAP_JITTER_SURFACE = 'native';

export class NaviUserStateAgent {
  constructor({ storage = AsyncStorage, fs = null, store = null, logger = console } = {}) {
    this.logger = logger;
    this.fs = fs || createNaviUserStateFs();
    this.store =
      store ||
      createNaviUserStateStore({
        storage,
        fs: this.fs,
        platform: Platform.OS,
        defaultConsent: USER_STATE_DETECTION_DEFAULT,
        logger,
      });

    this.isRunning = false;
    this.consentEnabled = false;

    this._events = [];
    this._droppedEvents = 0;
    this._surfaces = new Set();
    this._windowStart = null;
    this._profileId = null;
    this._previousSample = null;
    // What was last handed to the backend, so an unchanged reading does not
    // wake the radio again. Local history is unaffected by this.
    this._lastSyncedCapabilities = null;

    this._appState = AppState.currentState;
    this._appStateSubscription = null;
    this._activeSince = null;
    this._accumulatedActiveMs = 0;
    this._tickInterval = null;

    this._openTouch = null;
    this._accelSubscription = null;
    this._gyroSubscription = null;
    this._burstTimeout = null;
    this._burstSettleTimeout = null;
    this._burstAccel = [];
    this._burstGyro = [];
    this._lastBurstAt = 0;
    this._latestTremor = null;
    this._lastTremorDebug = null;
    this._navigationAt = null;
    this._firstTapAfterNavMs = null;
    this._periodicBurstInterval = null;

    this._sensorAvailability = null;
    this._lowPower = false;
    this._lowPowerSubscription = null;
    this._fontScale = 1;
    this._a11y = { screenReader: false, boldText: false, reduceMotion: false };

    this._traceRequest = null;
  }

  // --- lifecycle ---------------------------------------------------------------

  async start() {
    if (this.isRunning) return false;

    const consent = await this.store.getConsent();
    this.consentEnabled = !!(consent && consent.detectionEnabled);
    if (!this.consentEnabled) {
      this.logger.log?.('[UserState] detection disabled by consent — nothing subscribed');
      return false;
    }

    this.isRunning = true;
    this._windowStart = Date.now();
    this._appState = AppState.currentState;
    this._activeSince = this._appState === 'active' ? Date.now() : null;
    this._accumulatedActiveMs = 0;

    this._watchAppState();
    await this._readContext();
    await this._watchLowPower();

    this._tickInterval = setInterval(() => {
      this._maybeEmit();
    }, TICK_CHECK_MS);

    // Periodic held burst (not only post-tap) so tremor can land without
    // requiring a finger-up event every time.
    this._periodicBurstInterval = setInterval(() => {
      this._scheduleBurst();
    }, BURST_THROTTLE_MS);

    this.logger.log?.(
      `[UserState] started (tick every ${TICK_ACTIVE_MS / 1000}s of active time)`
    );
    return true;
  }

  stop() {
    if (!this.isRunning) return;
    this.isRunning = false;

    if (this._tickInterval) {
      clearInterval(this._tickInterval);
      this._tickInterval = null;
    }
    if (this._periodicBurstInterval) {
      clearInterval(this._periodicBurstInterval);
      this._periodicBurstInterval = null;
    }
    this._unwatchAppState();
    this._unwatchLowPower();
    this._endBurst(true);

    if (this._burstSettleTimeout) {
      clearTimeout(this._burstSettleTimeout);
      this._burstSettleTimeout = null;
    }

    this.logger.log?.('[UserState] stopped');
  }

  destroy() {
    this.stop();
    this._events = [];
    this._surfaces.clear();
    this._previousSample = null;
  }

  async setConsent(enabled) {
    const consent = await this.store.setConsent(enabled, 'user');
    this.consentEnabled = !!consent.detectionEnabled;
    if (!this.consentEnabled) {
      this.stop();
      await this.store.deleteAllHistory();
    } else if (!this.isRunning) {
      await this.start();
    }
    return consent;
  }

  /** Last capabilities synced — used by Adapter / presentationFor. */
  getLastCapabilities() {
    return Array.isArray(this._lastSyncedCapabilities)
      ? this._lastSyncedCapabilities
      : [];
  }

  /** Seed capabilities before the first UserState sync (mini-games path). */
  seedCapabilities(capabilities) {
    if (!Array.isArray(capabilities) || capabilities.length === 0) return;
    this._lastSyncedCapabilities = capabilities;
  }

  setAdaptationProfile(profileId) {
    if (this._profileId === profileId) return;
    // Emit what we have first: mixing pre- and post-adaptation interaction into
    // one sample would make the sample itself uninterpretable.
    this._maybeEmit({ force: true });
    this._profileId = profileId || null;
    this.store.noteAdaptationChange(this._profileId);
  }

  // --- active time -------------------------------------------------------------

  _watchAppState() {
    this._appStateSubscription = AppState.addEventListener('change', (nextState) => {
      const wasActive = this._appState === 'active';
      const isActive = nextState === 'active';
      this._appState = nextState;

      if (wasActive && !isActive) {
        if (this._activeSince) this._accumulatedActiveMs += Date.now() - this._activeSince;
        this._activeSince = null;
        // A burst that spans backgrounding is not a measurement of anything.
        this._endBurst(true);
      } else if (!wasActive && isActive) {
        this._activeSince = Date.now();
      }
    });
  }

  _unwatchAppState() {
    if (this._appStateSubscription) {
      this._appStateSubscription.remove();
      this._appStateSubscription = null;
    }
  }

  activeMs() {
    const live = this._activeSince ? Date.now() - this._activeSince : 0;
    return this._accumulatedActiveMs + live;
  }

  // --- context -----------------------------------------------------------------

  async _readContext() {
    try {
      this._fontScale = PixelRatio.getFontScale();
    } catch {
      this._fontScale = 1;
    }

    // A user who has already turned on system accessibility features is telling
    // us something about their needs directly, which beats inferring it.
    const [screenReader, boldText, reduceMotion] = await Promise.all([
      AccessibilityInfo.isScreenReaderEnabled().catch(() => false),
      AccessibilityInfo.isBoldTextEnabled ? AccessibilityInfo.isBoldTextEnabled().catch(() => false) : Promise.resolve(false),
      AccessibilityInfo.isReduceMotionEnabled().catch(() => false),
    ]);
    this._a11y = { screenReader: !!screenReader, boldText: !!boldText, reduceMotion: !!reduceMotion };
  }

  async _watchLowPower() {
    try {
      this._lowPower = await Battery.isLowPowerModeEnabledAsync();
      this._lowPowerSubscription = Battery.addLowPowerModeListener(({ lowPowerMode }) => {
        this._lowPower = !!lowPowerMode;
        if (this._lowPower) this._endBurst(true);
      });
    } catch (e) {
      this.logger.debug?.('[UserState] low power state unavailable:', e.message);
      this._lowPower = false;
    }
  }

  _unwatchLowPower() {
    if (this._lowPowerSubscription) {
      this._lowPowerSubscription.remove();
      this._lowPowerSubscription = null;
    }
  }

  // --- intake ------------------------------------------------------------------

  _push(event, surface = null) {
    if (!this.isRunning || !this.consentEnabled || !event || !event.type) return;
    if (surface) this._surfaces.add(surface);

    if (this._events.length >= MAX_BUFFERED_EVENTS) {
      this._events.shift();
      this._droppedEvents++;
    }
    this._events.push({ t: Date.now(), ...event });
  }

  /**
   * Native touches, observed app-wide in the capture phase.
   *
   * The touch stream is the most valuable motor signal available: it needs no
   * page cooperation and, unlike the accelerometer, cannot be fooled by a
   * vibrating table.
   */
  recordTouchStart({ x, y }) {
    if (!this.isRunning) return;
    this._openTouch = { x, y, startedAt: Date.now(), maxDriftPx: 0 };
    this._cancelPendingBurst();
    this._endBurst(true);
  }

  recordTouchMove({ x, y }) {
    if (!this._openTouch) return;
    const drift = Math.hypot(x - this._openTouch.x, y - this._openTouch.y);
    if (drift > this._openTouch.maxDriftPx) this._openTouch.maxDriftPx = drift;
  }

  recordTouchEnd({ x, y }) {
    const touch = this._openTouch;
    this._openTouch = null;
    if (!touch) return;

    const durationMs = Date.now() - touch.startedAt;
    const jitterPx = Math.hypot(x - touch.x, y - touch.y);

    // A drag is not a tap; scoring its travel as hand jitter would be wrong.
    if (touch.maxDriftPx < 24) {
      if (
        this._navigationAt &&
        this._firstTapAfterNavMs == null &&
        Date.now() - this._navigationAt < 15000
      ) {
        this._firstTapAfterNavMs = Date.now() - this._navigationAt;
      }
      this._push({ type: 'tap', durationMs, jitterPx }, TAP_JITTER_SURFACE);
    }

    this._scheduleBurst();
  }

  /**
   * A cancelled touch is not a tap and carries no end position, so the open
   * touch is discarded rather than scored against a fabricated coordinate.
   */
  recordTouchCancel() {
    this._openTouch = null;
  }

  recordTap(details = {}) {
    this._push({ type: 'tap', ...details }, details.surface || 'browser');
  }

  recordMisTap(details = {}) {
    this._push({ type: 'tapMiss', ...details }, details.surface || 'browser');
  }

  recordRapidRetap(details = {}) {
    this._push({ type: 'rapidRetap', ...details }, details.surface || 'browser');
  }

  recordScrollHesitation(details = {}) {
    this._push({ type: 'scrollHesitation', ...details }, details.surface || 'browser');
  }

  recordScrollDelta(dy, surface = 'browser') {
    this._push({ type: 'scroll', dy }, surface);
  }

  recordZoom(scale, surface = 'browser') {
    this._push({ type: 'zoom', scale }, surface);
  }

  recordNavigation(screen) {
    this._navigationAt = Date.now();
    this._firstTapAfterNavMs = null;
    this._push({ type: 'navigation', screen }, 'native');
  }

  /**
   * Reaching for voice input is the user telling us the touch interface is not
   * working for them, which is a stronger signal than anything we can infer.
   */
  recordVoiceUsage() {
    this._push({ type: 'voice' }, 'native');
  }

  recordPageLoad(url) {
    this._push({ type: 'pageLoad', url }, 'browser');
  }

  recordFirstInteraction(sinceLoadMs) {
    this._push({ type: 'firstInteraction', sinceLoadMs }, 'browser');
  }

  /**
   * Route one message from the injected WebView script.
   *
   * The wire shape is `{ channel, data: { type, details } }`, which is what
   * NaviProfilingService.recordFromWebView already consumes — this reads the same
   * message rather than requiring a second, divergent one. Wire type names are
   * mapped through userStateSignals rather than trusted to match internal names.
   */
  handleWebViewMessage(message) {
    if (!message || message.channel !== 'user_struggle' || !message.data) return false;
    const type = mapWireType(message.data.type);
    if (!type) return false;

    this._push({ type, ...(message.data.details || {}) }, 'browser');
    return true;
  }

  // --- sensor bursts -----------------------------------------------------------

  async _sensorsAvailable() {
    if (this._sensorAvailability) return this._sensorAvailability;

    const availability = { accelerometer: false, gyroscope: false };
    try {
      // Mirrors the sequence proven in TiltLabyrinthGame rather than assuming
      // motion sensors never need permission.
      await Accelerometer.requestPermissionsAsync?.();
      availability.accelerometer = await Accelerometer.isAvailableAsync();
    } catch (e) {
      this.logger.debug?.('[UserState] accelerometer unavailable:', e.message);
    }
    try {
      await Gyroscope.requestPermissionsAsync?.();
      availability.gyroscope = await Gyroscope.isAvailableAsync();
    } catch (e) {
      this.logger.debug?.('[UserState] gyroscope unavailable:', e.message);
    }

    this._sensorAvailability = availability;
    return availability;
  }

  _cancelPendingBurst() {
    if (this._burstSettleTimeout) {
      clearTimeout(this._burstSettleTimeout);
      this._burstSettleTimeout = null;
    }
  }

  _scheduleBurst() {
    if (!this.isRunning || this._lowPower) return;
    if (Date.now() - this._lastBurstAt < BURST_THROTTLE_MS) return;
    if (this._accelSubscription || this._gyroSubscription) return;

    this._cancelPendingBurst();
    this._burstSettleTimeout = setTimeout(() => {
      this._burstSettleTimeout = null;
      this._beginBurst();
    }, BURST_SETTLE_DELAY_MS);
  }

  async _beginBurst() {
    if (!this.isRunning || this._openTouch || this._appState !== 'active') return;

    const availability = await this._sensorsAvailable();
    // Re-checked after the await: stop(), a new touch or backgrounding may all
    // have happened while the permission check was in flight, and subscribing
    // afterwards would leave the sensors running with nobody to turn them off.
    if (!this.isRunning || this._openTouch || this._appState !== 'active') return;
    if (!availability.accelerometer) return;
    if (this._accelSubscription || this._gyroSubscription) return;

    this._burstAccel = [];
    this._burstGyro = [];
    this._lastBurstAt = Date.now();

    const durationMs = this._traceRequest ? this._traceRequest.durationMs : BURST_DURATION_MS;

    try {
      Accelerometer.setUpdateInterval(SENSOR_INTERVAL_MS);
      this._accelSubscription = Accelerometer.addListener((sample) => {
        this._burstAccel.push(sample);
      });

      if (availability.gyroscope) {
        Gyroscope.setUpdateInterval(SENSOR_INTERVAL_MS);
        this._gyroSubscription = Gyroscope.addListener((sample) => {
          this._burstGyro.push(sample);
        });
      }
    } catch (e) {
      this.logger.debug?.('[UserState] burst failed to start:', e.message);
      this._endBurst(true);
      return;
    }

    this._burstTimeout = setTimeout(() => {
      this._burstTimeout = null;
      this._endBurst(false);
    }, durationMs);
  }

  _endBurst(aborted) {
    if (this._burstTimeout) {
      clearTimeout(this._burstTimeout);
      this._burstTimeout = null;
    }
    if (this._accelSubscription) {
      this._accelSubscription.remove();
      this._accelSubscription = null;
    }
    if (this._gyroSubscription) {
      this._gyroSubscription.remove();
      this._gyroSubscription = null;
    }

    const accel = this._burstAccel;
    const gyro = this._burstGyro;
    this._burstAccel = [];
    this._burstGyro = [];

    if (aborted || !accel.length) return;

    if (this._traceRequest) {
      const request = this._traceRequest;
      this._traceRequest = null;
      this._writeTrace(request.label, accel, gyro);
      return;
    }

    try {
      const burst = alignBurst(accel, gyro, SAMPLE_RATE_HZ);
      if (!burst) {
        this._lastTremorDebug = { rejected: true, rejectReason: 'alignFailed' };
        return;
      }
      const reading = computeDeviceTremorIndex(burst);
      if (reading?.rejected) {
        this._lastTremorDebug = reading;
        this.logger.debug?.(
          `[UserState] tremor rejected: ${reading.rejectReason}`
        );
        return;
      }
      if (reading && Number.isFinite(reading.index)) {
        this._latestTremor = reading;
        this._lastTremorDebug = { ok: true, index: reading.index };
      }
    } catch (e) {
      this.logger.debug?.('[UserState] tremor scoring failed:', e.message);
    }
  }

  /**
   * Force one sensor burst then emit a sample (Compte lab / __DEV__).
   */
  async measureTremorNow() {
    this._lastBurstAt = 0;
    await this._beginBurst();
    await new Promise((r) => setTimeout(r, BURST_DURATION_MS + 200));
    return this._maybeEmit({ force: true });
  }

  /**
   * __DEV__ only. Captures one raw burst to disk so the classifier's gates can be
   * validated against real motion instead of synthetic sinusoids.
   */
  recordRawTrace(label, seconds = 5) {
    if (typeof __DEV__ !== 'undefined' && !__DEV__) return false;
    this._traceRequest = { label: label || 'trace', durationMs: seconds * 1000 };
    this._lastBurstAt = 0;
    this._beginBurst();
    return true;
  }

  async _writeTrace(label, accel, gyro) {
    const trace = {
      label,
      capturedAt: Date.now(),
      platform: Platform.OS,
      rateHz: SAMPLE_RATE_HZ,
      accelerometer: accel,
      gyroscope: gyro,
    };
    const name = `user-state-trace-${label}.json`;
    await this.fs.writeText(name, JSON.stringify(trace));
    this.logger.log?.(`[UserState] trace written: ${name} (${accel.length} accel, ${gyro.length} gyro samples)`);
    return trace;
  }

  // --- emit --------------------------------------------------------------------

  /**
   * True when this sample differs materially from the previous one. Rounding to
   * two decimals keeps ordinary jitter from being reported as change.
   */
  _hasChanged(sample) {
    if (!this._previousSample) return true;
    const shape = (s) => [
      Math.round((s.motor.score || 0) * 100),
      Math.round((s.visual.score || 0) * 100),
      Math.round((s.cognitive.score || 0) * 100),
      'deviceTremorIndex' in s.motor ? Math.round(s.motor.deviceTremorIndex * 100) : 'absent',
    ];
    return shape(sample).join('|') !== shape(this._previousSample).join('|');
  }

  async _maybeEmit({ force = false } = {}) {
    if (!this.isRunning || !this.consentEnabled) return null;
    const activeMs = this.activeMs();
    if (!force && activeMs < TICK_ACTIVE_MS) return null;
    if (activeMs <= 0) return null;

    const events = this._events;
    const windowStart = this._windowStart;
    const windowEnd = Date.now();
    const surfaces = [...this._surfaces];
    const tremor = this._latestTremor;
    const firstTapAfterNavMs = this._firstTapAfterNavMs;
    // Captured before any await. setAdaptationProfile forces an emit and then
    // changes the profile, so reading it later would stamp this window with the
    // profile that replaced it — exactly the mislabelling profile scoping exists
    // to prevent.
    const profileId = this._profileId;

    // Reset before the await so events arriving during the write land in the
    // next window rather than being counted twice or lost.
    this._events = [];
    this._surfaces.clear();
    this._windowStart = windowEnd;
    this._latestTremor = null;
    this._firstTapAfterNavMs = null;
    this._accumulatedActiveMs = 0;
    this._activeSince = this._appState === 'active' ? windowEnd : null;

    try {
      await this._readContext();
      const baseline = await this.store.getScoringBaseline();
      const signals = summariseWindow({ events, activeMs, windowStart, windowEnd });
      if (Number.isFinite(firstTapAfterNavMs) && signals.motor) {
        signals.motor.firstTapAfterNavMs = firstTapAfterNavMs;
      }

      const sensors = ['touch'];
      if (tremor && Array.isArray(tremor.sensors)) sensors.unshift(...tremor.sensors);

      const sample = buildStateSample({
        t: windowEnd,
        activeMs,
        profileId,
        lowPower: this._lowPower,
        fontScale: this._fontScale,
        a11y: this._a11y,
        surfaces,
        sensors,
        signals,
        tremor: tremor && !tremor.rejected ? tremor : null,
        baseline,
      });

      sample.changed = this._hasChanged(sample);
      this._previousSample = sample;

      await this.store.appendSample(sample);
      await this._syncCapabilities(sample);
      if (this._droppedEvents) {
        this.logger.debug?.(`[UserState] dropped ${this._droppedEvents} buffered event(s) this session`);
      }
      return sample;
    } catch (e) {
      this.logger.debug?.('[UserState] emit failed:', e.message);
      return null;
    }
  }

  /**
   * Offer this sample to the backend, if it says anything new.
   *
   * Only `changed` samples are candidates: an unchanged sample is worth
   * recording locally (it distinguishes "stable" from "not used") but is not
   * worth a radio wake-up. `isWorthSending` is the cheap local half of the
   * filter — the server still makes the authoritative call by comparing against
   * what is actually persisted, which the browser extension may have moved
   * since we last looked.
   *
   * Deduped: two queued syncs mean the older reading is already superseded.
   *
   * Wrapped whole in a catch, and the require is lazy, because this file is
   * loaded by check scripts under plain Node — and because telemetry failing
   * must never take the app down with it.
   */
  async _syncCapabilities(sample) {
    if (!sample || !sample.changed) return;

    try {
      const {
        capabilitiesFromStateSample,
        isWorthSending,
        buildSyncPayload,
        AUTO_DETECT_SOURCE,
      } = require('@/services/NaviCapabilitySync');

      const trend = await this.store.getTrend();
      const capabilities = capabilitiesFromStateSample(sample, trend);
      if (!isWorthSending(capabilities, this._lastSyncedCapabilities)) return;

      const { enqueueSync } = require('@/services/naviSyncClient');
      await enqueueSync({
        path: '/api/v1/capabilities/sync',
        body: buildSyncPayload({ source: AUTO_DETECT_SOURCE, capabilities }),
        dedupeKey: 'capabilities:autodetect',
      });

      this._lastSyncedCapabilities = capabilities;
    } catch (e) {
      this.logger.debug?.('[UserState] capability sync skipped:', e.message);
    }
  }

  /** Force a sample now. Used by dev tooling and on adaptation changes. */
  flush() {
    return this._maybeEmit({ force: true });
  }

  getStore() {
    return this.store;
  }

  getStats() {
    return {
      running: this.isRunning,
      consent: this.consentEnabled,
      activeMs: this.activeMs(),
      bufferedEvents: this._events.length,
      droppedEvents: this._droppedEvents,
      surfaces: [...this._surfaces],
      lowPower: this._lowPower,
      lastTremorDebug: this._lastTremorDebug,
      lastTremor: this._latestTremor,
      sensorAvailability: this._sensorAvailability,
      profileId: this._profileId,
    };
  }
}

let _sharedInstance = null;

export function getSharedNaviUserStateAgent(config) {
  if (!_sharedInstance) {
    _sharedInstance = new NaviUserStateAgent(config || {});
  }
  return _sharedInstance;
}

export function destroySharedNaviUserStateAgent() {
  if (_sharedInstance) {
    _sharedInstance.destroy();
    _sharedInstance = null;
  }
}
