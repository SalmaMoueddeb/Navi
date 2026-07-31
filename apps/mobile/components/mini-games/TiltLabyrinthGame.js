import AsyncStorage from '@react-native-async-storage/async-storage';
import { Accelerometer } from 'expo-sensors';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, PanResponder, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Svg, { Defs, LinearGradient as SvgLinearGradient, Path, Stop } from 'react-native-svg';
import {
  accelerationToDegrees,
  createTiltSmoother,
  normalizeTilt,
  projectScreenTilt,
  screenAngleFromLayout,
} from './calculations/tiltControl';
import { computeSteadinessMetrics, computeTiltLabyrinthMetrics } from './calculations/tiltLabyrinthCalculations';
import { Footer, IntroArt, MetricRow, PrimaryButton, ResultsPanel, ScreenBackground, TopBar } from './GameChrome';
import { COLORS } from './theme';

// Logical world units; the arena scales to the measured width so the feel is
// device-independent.
const ARENA_W = 284;
const ARENA_H = 300;
const BALL_Y = 240;
const BALL_R = 13;
const HALF_WIDTH = 34;
const AMPLITUDE = 68;
const WAVELENGTH = 230;
const SCROLL_SPEED = 70;
const DURATION_MS = 20000;
const STEADY_HOLD_MS = 3000;
const SENSOR_INTERVAL_MS = 16;
const MAX_OFFSET = ARENA_W / 2 - BALL_R;
const WORLD_MAX = SCROLL_SPEED * (DURATION_MS / 1000) + BALL_Y + 60;

// Once measured on the device, the sign is reused forever — the check never
// appears again after the first run.
const TILT_SIGN_KEY = '@navi/tilt_sign_multiplier';
const SIGN_CHECK_THRESHOLD_DEG = 8;
const SIGN_CHECK_TIMEOUT_MS = 12000;

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function centerX(worldY) {
  return ARENA_W / 2 + Math.sin(worldY / WAVELENGTH) * AMPLITUDE;
}

// One static path for the whole run; scrolling is then a pure translateY.
function buildCorridorPath() {
  const left = [];
  const right = [];
  for (let worldY = 0; worldY <= WORLD_MAX; worldY += 8) {
    const y = WORLD_MAX - worldY;
    const cx = centerX(worldY);
    left.push(`${(cx - HALF_WIDTH).toFixed(1)},${y.toFixed(1)}`);
    right.push(`${(cx + HALF_WIDTH).toFixed(1)},${y.toFixed(1)}`);
  }
  return `M ${left.join(' L ')} L ${right.reverse().join(' L ')} Z`;
}

export default function TiltLabyrinthGame({ onFinish }) {
  const mountTimeRef = useRef(Date.now());
  const [stage, setStage] = useState('intro'); // intro | steady | signCheck | play | results
  const [width, setWidth] = useState(null);
  const [timeLeft, setTimeLeft] = useState(Math.round(DURATION_MS / 1000));
  const [offPath, setOffPath] = useState(false);
  const [inputMode, setInputMode] = useState(null); // 'tilt' | 'touch'
  const [steadyLeft, setSteadyLeft] = useState(Math.ceil(STEADY_HOLD_MS / 1000));
  const [signPreview, setSignPreview] = useState(0);
  const [finalMetrics, setFinalMetrics] = useState(null);
  const [steadiness, setSteadiness] = useState(null);

  const windowDims = useWindowDimensions();
  const windowDimsRef = useRef(windowDims);
  windowDimsRef.current = windowDims;

  const corridorPath = useMemo(buildCorridorPath, []);
  const stars = useMemo(
    () =>
      Array.from({ length: 22 }, () => ({
        x: Math.random() * ARENA_W,
        y: Math.random() * ARENA_H,
        size: Math.random() * 2 + 1,
        opacity: Math.random() * 0.5 + 0.2,
      })),
    []
  );

  const scale = width ? width / ARENA_W : 1;
  const scaleRef = useRef(1);
  scaleRef.current = scale;

  const scrollY = useRef(new Animated.Value(0)).current;
  const ballTx = useRef(new Animated.Value(0)).current;
  const smoother = useRef(createTiltSmoother()).current;

  const inputModeRef = useRef('touch');
  const ballXRef = useRef(ARENA_W / 2);
  const prevBallXRef = useRef(ARENA_W / 2);
  const rawTiltRef = useRef(0); // screen-space tilt, unsmoothed
  const baselineRef = useRef(0);
  const signRef = useRef(1);
  const steadySamplesRef = useRef([]);
  const collectingSteadyRef = useRef(false);
  const touchTargetXRef = useRef(null);
  const framesRef = useRef([]);
  const elapsedRef = useRef(0);
  const lastTsRef = useRef(0);
  const rafRef = useRef(null);
  const motionSubRef = useRef(null);
  const scrollAnimRef = useRef(null);
  const offPathRef = useRef(false);
  const secondRef = useRef(Math.round(DURATION_MS / 1000));
  const timersRef = useRef([]);

  function trackTimer(id) {
    timersRef.current.push(id);
    return id;
  }

  function stopLoop() {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    if (motionSubRef.current) motionSubRef.current.remove();
    if (scrollAnimRef.current) scrollAnimRef.current.stop();
    timersRef.current.forEach(clearInterval);
    timersRef.current = [];
    rafRef.current = null;
    motionSubRef.current = null;
    scrollAnimRef.current = null;
  }

  useEffect(() => stopLoop, []);

  function paintBall(x) {
    ballXRef.current = x;
    ballTx.setValue(x * scaleRef.current - BALL_R * scaleRef.current);
  }

  function handleSkip() {
    stopLoop();
    onFinish({ completed: false, skipped: true, duration: Date.now() - mountTimeRef.current, data: {} });
  }

  function subscribeMotion() {
    Accelerometer.setUpdateInterval(SENSOR_INTERVAL_MS);
    motionSubRef.current = Accelerometer.addListener(({ x, y }) => {
      // A stationary phone only feels gravity, so the component along each
      // screen axis IS the tilt. Read straight off the accelerometer rather
      // than a fused orientation: fewer moving parts, no gyroscope required,
      // and unfiltered — which matters, because sensor fusion smooths away the
      // fast wobble the steadiness check is looking for.
      const xDeg = accelerationToDegrees(x); // screen left-right in portrait
      const yDeg = accelerationToDegrees(y); // screen up-down in portrait
      const { width: w, height: h } = windowDimsRef.current;
      // The accelerometer carries no screen-rotation hint, so layout decides.
      // Inert while the app is portrait-locked (app.json).
      const screenAngle = screenAngleFromLayout(w, h, 0);
      const projected = projectScreenTilt(yDeg, xDeg, screenAngle);
      rawTiltRef.current = projected;
      // Steadiness is measured on the RAW signal: the dead zone and smoothing
      // that make the ball pleasant to steer would erase the very wobble we are
      // trying to observe, so they are applied only on the control path.
      if (collectingSteadyRef.current) steadySamplesRef.current.push(projected);
    });
  }

  async function beginSteadyHold() {
    let mode = 'touch';
    try {
      // Kept from the mockup's iOS 13+ flow. Platforms that need no motion
      // permission just report granted, so this is safe to always call once.
      const { granted } = await Accelerometer.requestPermissionsAsync();
      if (granted && (await Accelerometer.isAvailableAsync())) mode = 'tilt';
    } catch {
      mode = 'touch';
    }
    inputModeRef.current = mode;
    setInputMode(mode);

    // No motion sensor means no tilt signal to measure steadiness from, so the
    // hold step is skipped rather than emitting an empty reading.
    if (mode !== 'tilt') {
      startRun();
      return;
    }

    subscribeMotion();
    steadySamplesRef.current = [];
    collectingSteadyRef.current = true;
    setStage('steady');
    setSteadyLeft(Math.ceil(STEADY_HOLD_MS / 1000));

    const startedAt = Date.now();
    const ticker = trackTimer(
      setInterval(() => {
        const remaining = STEADY_HOLD_MS - (Date.now() - startedAt);
        setSteadyLeft(Math.max(1, Math.ceil(remaining / 1000)));
        if (remaining > 0) return;

        clearInterval(ticker);
        collectingSteadyRef.current = false;
        const samples = steadySamplesRef.current;
        const heldSeconds = (Date.now() - startedAt) / 1000;
        // Baseline = the user's natural resting angle, so posture is never
        // mistaken for a deliberate lean once the run starts.
        baselineRef.current = samples.length ? samples.reduce((a, b) => a + b, 0) / samples.length : 0;
        setSteadiness(computeSteadinessMetrics(samples, samples.length / heldSeconds));
        resolveSign();
      }, 100)
    );
  }

  async function resolveSign() {
    let stored = null;
    try {
      stored = await AsyncStorage.getItem(TILT_SIGN_KEY);
    } catch {
      stored = null;
    }
    if (stored === '1' || stored === '-1') {
      signRef.current = Number(stored);
      startRun();
      return;
    }
    beginSignCheck();
  }

  // One-time, per install: ask for a known physical gesture and record which way
  // this device's sensor reports it. Everything downstream is then correct by
  // construction instead of relying on an assumed iOS/Android sign.
  function beginSignCheck() {
    setStage('signCheck');
    setSignPreview(0);
    const startedAt = Date.now();
    const poll = trackTimer(
      setInterval(async () => {
        const relative = rawTiltRef.current - baselineRef.current;
        setSignPreview(relative);

        if (Math.abs(relative) >= SIGN_CHECK_THRESHOLD_DEG) {
          clearInterval(poll);
          signRef.current = relative > 0 ? 1 : -1;
          try {
            await AsyncStorage.setItem(TILT_SIGN_KEY, String(signRef.current));
          } catch {
            // A failed write only costs us the check again next time.
          }
          startRun();
          return;
        }

        if (Date.now() - startedAt > SIGN_CHECK_TIMEOUT_MS) {
          clearInterval(poll);
          // Fall back to the W3C convention (right-edge-down is positive) and do
          // NOT persist it — an unconfirmed guess must not become permanent.
          signRef.current = 1;
          startRun();
        }
      }, 60)
    );
  }

  function recentre() {
    baselineRef.current = rawTiltRef.current;
    smoother.reset(0);
  }

  function startRun() {
    elapsedRef.current = 0;
    framesRef.current = [];
    offPathRef.current = false;
    secondRef.current = Math.round(DURATION_MS / 1000);
    lastTsRef.current = 0;
    prevBallXRef.current = ARENA_W / 2;
    smoother.reset(0);
    setOffPath(false);
    setTimeLeft(Math.round(DURATION_MS / 1000));
    paintBall(ARENA_W / 2);
    setStage('play');

    const from = (BALL_Y - WORLD_MAX) * scaleRef.current;
    const to = (BALL_Y - WORLD_MAX + SCROLL_SPEED * (DURATION_MS / 1000)) * scaleRef.current;
    scrollY.setValue(from);
    scrollAnimRef.current = Animated.timing(scrollY, {
      toValue: to,
      duration: DURATION_MS,
      easing: Easing.linear,
      useNativeDriver: true,
    });
    scrollAnimRef.current.start();

    rafRef.current = requestAnimationFrame(frame);
  }

  function frame(ts) {
    if (!lastTsRef.current) lastTsRef.current = ts;
    const dt = Math.min(0.05, (ts - lastTsRef.current) / 1000);
    lastTsRef.current = ts;
    elapsedRef.current += dt;

    let x;
    if (inputModeRef.current === 'tilt') {
      // raw -> relative to the user's resting angle -> device sign -> smooth ->
      // dead zone + curve + clamp -> screen offset. Positive is always "right".
      const relative = (rawTiltRef.current - baselineRef.current) * signRef.current;
      const smoothed = smoother.push(relative, dt);
      x = ARENA_W / 2 + normalizeTilt(smoothed) * MAX_OFFSET;
    } else {
      // Touch fallback obeys the same convention: finger right -> ball right.
      x = touchTargetXRef.current !== null ? touchTargetXRef.current : ballXRef.current;
    }
    x = clamp(x, BALL_R, ARENA_W - BALL_R);

    // Velocity is derived from the motion now, not integrated into it.
    // Expressed per 60fps-frame so it stays comparable across runs.
    const velocity = dt > 0 ? (x - prevBallXRef.current) / dt / 60 : 0;
    prevBallXRef.current = x;
    paintBall(x);

    const target = centerX(SCROLL_SPEED * elapsedRef.current);
    const isOff = Math.abs(x - target) > HALF_WIDTH - 4;
    framesRef.current.push({ t: elapsedRef.current, ballX: x, target, velocity, offPath: isOff });
    if (isOff !== offPathRef.current) {
      offPathRef.current = isOff;
      setOffPath(isOff);
    }

    const remaining = Math.max(0, Math.ceil((DURATION_MS - elapsedRef.current * 1000) / 1000));
    if (remaining !== secondRef.current) {
      secondRef.current = remaining;
      setTimeLeft(remaining);
    }

    if (elapsedRef.current * 1000 >= DURATION_MS) {
      endGame();
      return;
    }
    rafRef.current = requestAnimationFrame(frame);
  }

  function endGame() {
    stopLoop();
    setFinalMetrics(computeTiltLabyrinthMetrics(framesRef.current, elapsedRef.current));
    setStage('results');
  }

  function handleContinue() {
    const data = {
      ...finalMetrics,
      // Steadiness exists only when a real motion sensor produced it; in touch
      // mode the fields are omitted rather than sent as fabricated zeros.
      ...(steadiness || {}),
      inputMode,
      // Honest label: this reads the raw accelerometer, not a fused
      // orientation, so "accelerometer" is what the agent should weigh.
      sensorType: inputMode === 'tilt' ? 'accelerometer' : 'touch',
    };
    onFinish({ completed: true, skipped: false, duration: Date.now() - mountTimeRef.current, data });
  }

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => inputModeRef.current === 'touch',
        onMoveShouldSetPanResponder: () => inputModeRef.current === 'touch',
        onPanResponderGrant: (evt) => {
          touchTargetXRef.current = evt.nativeEvent.locationX / scaleRef.current;
        },
        onPanResponderMove: (evt) => {
          touchTargetXRef.current = evt.nativeEvent.locationX / scaleRef.current;
        },
      }),
    []
  );

  if (stage === 'results' && finalMetrics) {
    const pct = Math.round(finalMetrics.onPathRatio * 100);
    let note;
    if (steadiness?.tremorDetected) {
      note = 'Un tremblement de la main a été détecté — des zones de tolérance plus larges autour des éléments interactifs aideront.';
    } else if (pct >= 80) {
      note = 'Trajectoire stable — les interactions basées sur le mouvement du téléphone fonctionnent bien.';
    } else if (pct >= 50) {
      note = 'Trajectoire correcte avec quelques écarts — une sensibilité par défaut convient.';
    } else {
      note = 'Beaucoup d’écarts hors du chemin — réduire la sensibilité ou proposer une alternative peut aider.';
    }
    return (
      <ScreenBackground>
        <TopBar label="Labyrinthe à bascule" timerText="0:00" />
        {/* "Sur le chemin 45 %", "Dérive de performance", a tremor frequency in
            Hz — a report card, and in the tremor's case something closer to a
            diagnosis than either a score or a thing the user asked for. The
            note stays because it says what Navi will DO. Mode d'entrée stays
            because it is a fact about how they chose to play, not a judgement
            of how well. Everything measured still reaches `capabilities`. */}
        <ResultsPanel note={note}>
          <MetricRow label="Mode d’entrée" value={inputMode === 'tilt' ? 'Inclinaison' : 'Tactile'} />
          <PrimaryButton onPress={handleContinue}>Continuer</PrimaryButton>
        </ResultsPanel>
      </ScreenBackground>
    );
  }

  const arenaHeight = ARENA_H * scale;
  const ballSize = BALL_R * 2 * scale;
  const previewRatio = clamp(signPreview / SIGN_CHECK_THRESHOLD_DEG, -1, 1);

  return (
    <ScreenBackground>
      <TopBar
        label="Labyrinthe à bascule"
        timerText={stage === 'play' ? `0:${String(timeLeft).padStart(2, '0')}` : '0:20'}
        onSkip={handleSkip}
      />

      <View style={s.arenaOuter} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
        {width ? (
          <View style={[s.arena, { height: arenaHeight }]} {...(stage === 'play' ? panResponder.panHandlers : {})}>
            {stars.map((st, i) => (
              <View
                key={i}
                style={[
                  s.star,
                  {
                    left: st.x * scale,
                    top: st.y * scale,
                    width: st.size,
                    height: st.size,
                    borderRadius: st.size / 2,
                    opacity: st.opacity,
                  },
                ]}
              />
            ))}

            <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { transform: [{ translateY: scrollY }] }]}>
              <Svg width={width} height={WORLD_MAX * scale} viewBox={`0 0 ${ARENA_W} ${WORLD_MAX}`}>
                <Defs>
                  <SvgLinearGradient id="corridorGrad" x1="0" y1="1" x2="0" y2="0">
                    <Stop offset="0%" stopColor={COLORS.c2} stopOpacity={0.35} />
                    <Stop offset="100%" stopColor={COLORS.c3} stopOpacity={0.15} />
                  </SvgLinearGradient>
                </Defs>
                <Path d={corridorPath} fill="url(#corridorGrad)" stroke="rgba(207,232,255,0.4)" strokeWidth={1.5} />
              </Svg>
            </Animated.View>

            <Animated.View
              pointerEvents="none"
              style={[
                s.ball,
                {
                  width: ballSize,
                  height: ballSize,
                  borderRadius: ballSize / 2,
                  top: BALL_Y * scale - ballSize / 2,
                  transform: [{ translateX: ballTx }],
                },
                offPath ? s.ballOff : s.ballOn,
              ]}
            />

            {stage === 'play' && inputMode === 'tilt' && (
              <Pressable onPress={recentre} style={s.recentre} hitSlop={10}>
                <Text style={s.recentreText}>Recentrer</Text>
              </Pressable>
            )}

            {stage === 'intro' && (
              <View style={s.overlay}>
                <IntroArt source={require('../../assets/images/tilt.gif')} kind="gif" size={110} />
                <Text style={s.overlayText}>
                  Incline ton téléphone à gauche et à droite : la bille suit ton inclinaison. Garde-la dans le couloir.
                </Text>
                <PrimaryButton onPress={beginSteadyHold}>Commencer</PrimaryButton>
              </View>
            )}

            {stage === 'steady' && (
              <View style={s.overlay}>
                <Text style={s.steadyCount}>{steadyLeft}</Text>
                <Text style={s.overlayText}>Tiens ton téléphone bien immobile, dans ta position habituelle.</Text>
              </View>
            )}

            {stage === 'signCheck' && (
              <View style={s.overlay}>
                <Text style={s.overlayTitle}>Penche vers la droite ➜</Text>
                <Text style={s.overlayText}>
                  Baisse doucement le bord droit de ton téléphone. On vérifie le sens du capteur, une seule fois.
                </Text>
                <View style={s.gauge}>
                  <View style={s.gaugeCentre} />
                  <View
                    style={[
                      s.gaugeFill,
                      previewRatio >= 0
                        ? { left: '50%', width: `${Math.abs(previewRatio) * 50}%` }
                        : { right: '50%', width: `${Math.abs(previewRatio) * 50}%` },
                    ]}
                  />
                </View>
              </View>
            )}
          </View>
        ) : null}
      </View>

      <Footer
        label={stage === 'play' ? (inputMode === 'tilt' ? 'Inclinaison' : 'Tactile') : 'État'}
        value={stage === 'play' ? (offPath ? 'Hors piste' : 'Sur piste') : '--'}
      />
    </ScreenBackground>
  );
}

const s = StyleSheet.create({
  arenaOuter: { flex: 1, marginHorizontal: 20, justifyContent: 'center' },
  arena: { width: '100%', borderRadius: 22, overflow: 'hidden', backgroundColor: COLORS.space },
  star: { position: 'absolute', backgroundColor: '#fff' },
  ball: { position: 'absolute', left: 0 },
  ballOn: { backgroundColor: COLORS.c3, shadowColor: COLORS.c2, shadowOpacity: 0.9, shadowRadius: 10, shadowOffset: { width: 0, height: 0 }, elevation: 6 },
  ballOff: { backgroundColor: COLORS.offTrack, shadowColor: COLORS.offTrack, shadowOpacity: 0.95, shadowRadius: 12, shadowOffset: { width: 0, height: 0 }, elevation: 8 },
  recentre: {
    position: 'absolute',
    top: 10,
    right: 10,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.16)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.3)',
  },
  recentreText: { color: '#fff', fontSize: 11, fontWeight: '700', opacity: 0.9 },
  overlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 14,
    paddingHorizontal: 24,
    backgroundColor: 'rgba(36,29,58,0.72)',
  },
  overlayTitle: { fontSize: 18, fontWeight: '800', color: '#fff', textAlign: 'center' },
  overlayText: { fontSize: 13, color: '#fff', textAlign: 'center', lineHeight: 19, opacity: 0.9 },
  steadyCount: { fontSize: 46, fontWeight: '800', color: '#fff' },
  gauge: {
    width: '80%',
    height: 8,
    borderRadius: 4,
    backgroundColor: 'rgba(255,255,255,0.18)',
    overflow: 'hidden',
    justifyContent: 'center',
  },
  gaugeCentre: { position: 'absolute', left: '50%', width: 2, height: '100%', backgroundColor: 'rgba(255,255,255,0.5)' },
  gaugeFill: { position: 'absolute', height: '100%', backgroundColor: COLORS.c4 },
});
