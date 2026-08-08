import AsyncStorage from '@react-native-async-storage/async-storage';
import { MaterialIcons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { Accelerometer } from 'expo-sensors';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, PanResponder, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { NaviRadii } from '@/constants/naviDesignSystem';
import {
  accelerationToDegrees,
  createTiltSmoother,
  projectScreenTilt,
  screenAngleFromLayout,
} from './calculations/tiltControl';
import { computeSteadinessMetrics, computeTiltLabyrinthMetrics } from './calculations/tiltLabyrinthCalculations';
import { Footer, GlassCard, Medallion, PrimaryButton, ScreenBackground, TopBar } from './GameChrome';
import { COLORS, GRADIENTS } from './theme';

const DURATION_MS = 10000;
const SENSOR_INTERVAL_MS = 16;

// The three bands the status chip reports. `STABLE_LIMIT_DEG` is also what
// "on path" means for the metrics below, so the number the player is chasing
// and the number we record are the same number.
const STABLE_LIMIT_DEG = 10;
const WARN_LIMIT_DEG = 30;
const MAX_READ_DEG = 45;

// Reused from the labyrinth this challenge replaces: once measured on the
// device the sign is permanent, so a returning player never sees the
// calibration prompt at all.
const TILT_SIGN_KEY = '@navi/tilt_sign_multiplier';
const SIGN_CHECK_THRESHOLD_DEG = 8;
const SIGN_CHECK_TIMEOUT_MS = 12000;

// ~3.2s of intro sampling at 62Hz. Two jobs, both of them the old labyrinth's:
// the mean is the resting baseline, and the detrended residual is the
// hold-still tremor reading. The labyrinth held the player on a dedicated
// "tiens ton téléphone immobile" screen for 3000ms to get exactly this; the
// window is kept the same length so the two are the same measurement.
const BASELINE_SAMPLE_CAP = 200;

// The cup, in layout pixels.
const CUP_W = 140;
const CUP_H = 214;
const WATER_LEVEL_Y = CUP_H * 0.46; // where the surface sits when the cup is level

/**
 * The water body is a big square whose top half is empty and bottom half is
 * liquid, centred exactly on the surface line and clipped by the cup.
 *
 * WHY A ROTATING SQUARE AND NOT A SHADER OR A REDRAWN PATH. The mockup animates
 * this with a WebGL fragment shader, which does not exist here — expo-gl is not
 * a dependency and one 140×214 panel does not justify a GL context. The obvious
 * substitute, recomputing an SVG path every frame, is worse than it looks: this
 * app runs the New Architecture (`newArchEnabled` in app.json), where
 * `setNativeProps` is no longer a supported escape hatch, so a moving path
 * means a React render per frame.
 *
 * Rotating a static square about the surface line gives the same picture — a
 * straight liquid surface pivoting inside a container — from a plain transform,
 * which rides the native driver and costs nothing per frame. The square is 3×
 * the cup's width so that no rotation the game allows can swing a corner into
 * view, and its centre IS the pivot, which is what makes the surface tilt about
 * the middle of the glass rather than swing about some arbitrary point.
 */
const WATER_BOX = CUP_W * 3;
// How much the surface leans, per degree of phone tilt. Exaggerated on purpose:
// the physical answer at ±10° is a barely-visible slope, and this is the
// channel that has to make "you are about to spill it" legible at 140px wide.
const SURFACE_LEAN = 0.45;

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

/**
 * A shallow static ripple along the surface line.
 *
 * It does not need to animate on its own: it rides the rotation above, and the
 * idle sway is what keeps the surface alive. Its only job is to stop the
 * boundary reading as a ruled line, which is what gives away that the liquid is
 * a rectangle.
 */
function crestWave() {
  const steps = 24;
  const segments = [];
  for (let i = 1; i <= steps; i++) {
    const x = (WATER_BOX * i) / steps;
    const y = 12 + Math.sin(i * 0.9) * 2.4 + Math.cos(i * 2.1) * 1.1;
    segments.push(`L ${x.toFixed(1)} ${y.toFixed(1)}`);
  }
  return segments.join(' ');
}

/**
 * NAVI — "Équilibre du verre".
 *
 * Replaces the tilt labyrinth. The measurement is the same one: how steadily
 * this person can hold and aim a phone. The corridor became a glass of water
 * because a scrolling maze rewards anticipation as much as steadiness, and ten
 * seconds of "keep this level" isolates the thing we actually want to know.
 *
 * IT STILL EMITS THE LABYRINTH'S ENVELOPE, and that is deliberate rather than
 * lazy. `Agent4/parsers/game_telemetry.py` reads `onPathRatio`,
 * `velocityVariance`, `tremorDetected` and `tremorAmplitude` off a
 * `tilt-labyrinth` envelope, and `parsers/mini_games.py` maps that amplitude to
 * the `tremor_index` capability. Those fields all have exact meanings here —
 * "on path" is "inside the stable band", velocity is angular rather than
 * lateral — so the frames are shaped for `computeTiltLabyrinthMetrics` and the
 * whole downstream stack keeps working, unchanged, against the same scale as
 * every session recorded before this redesign.
 *
 * NO CALIBRATION SCREENS. The labyrinth held the player on a "hold still" step
 * and, once per install, a "tilt right" step. The redesign has neither, so the
 * baseline is sampled silently while they read the intro — which is a BETTER
 * resting posture sample than a screen that asks them to perform one — and the
 * sign falls back to the W3C convention when nothing was stored by a previous
 * install. Skipping the baseline entirely was not an option: someone who rests
 * their phone at 20° would sit permanently in DANGER through no fault of theirs.
 */
export default function GlassBalanceGame({ onFinish }) {
  const mountTimeRef = useRef(Date.now());
  const [stage, setStage] = useState('intro'); // intro | play
  const [timeLeft, setTimeLeft] = useState(DURATION_MS / 1000);
  const [angle, setAngle] = useState(0);
  const [inputMode, setInputMode] = useState(null); // 'tilt' | 'touch'

  const windowDims = useWindowDimensions();
  const windowDimsRef = useRef(windowDims);
  windowDimsRef.current = windowDims;

  const cupRotate = useRef(new Animated.Value(0)).current;
  const waterRotate = useRef(new Animated.Value(0)).current;
  const slosh = useRef(new Animated.Value(0)).current;
  const bubbleX = useRef(new Animated.Value(0)).current;
  const smoother = useRef(createTiltSmoother()).current;

  const inputModeRef = useRef('touch');
  const rawTiltRef = useRef(0);
  const baselineRef = useRef(0);
  const signRef = useRef(1);
  const angleRef = useRef(0);
  const prevAngleRef = useRef(0);
  const shownAngleRef = useRef(0);
  const shownTenthsRef = useRef(DURATION_MS / 100);
  const touchAngleRef = useRef(null);
  const introSamplesRef = useRef([]);
  const playSamplesRef = useRef([]);
  const framesRef = useRef([]);
  const elapsedRef = useRef(0);
  const lastTsRef = useRef(0);
  const rafRef = useRef(null);
  const motionSubRef = useRef(null);
  const finishedRef = useRef(false);
  const bandRef = useRef('stable');
  const holdStillRef = useRef(null);
  const signKnownRef = useRef(false);
  const signPollRef = useRef(null);
  const [band, setBand] = useState('stable');
  // `null` while we are still asking the device; then true once the sign is
  // known and the intro can offer the normal Commencer button.
  const [signKnown, setSignKnown] = useState(null);
  const [signPreview, setSignPreview] = useState(0);

  function stopLoop() {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    if (motionSubRef.current) motionSubRef.current.remove();
    if (signPollRef.current) clearInterval(signPollRef.current);
    rafRef.current = null;
    motionSubRef.current = null;
    signPollRef.current = null;
  }

  useEffect(() => stopLoop, []);

  // A slow idle sway on top of the steering, so a hand held perfectly still
  // still looks like it is holding liquid rather than a painted block.
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(slosh, { toValue: 1, duration: 2600, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        Animated.timing(slosh, { toValue: -1, duration: 2600, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [slosh]);

  function subscribeMotion(collectInto, cap) {
    Accelerometer.setUpdateInterval(SENSOR_INTERVAL_MS);
    motionSubRef.current = Accelerometer.addListener(({ x, y }) => {
      // A stationary phone only feels gravity, so the component along each
      // screen axis IS the tilt. Read straight off the accelerometer rather
      // than a fused orientation: fewer moving parts, no gyroscope required,
      // and unfiltered — which matters, because sensor fusion smooths away the
      // fast wobble the tremor measurement is looking for.
      const xDeg = accelerationToDegrees(x);
      const yDeg = accelerationToDegrees(y);
      const { width: w, height: h } = windowDimsRef.current;
      const screenAngle = screenAngleFromLayout(w, h, 0);
      const projected = projectScreenTilt(yDeg, xDeg, screenAngle);
      rawTiltRef.current = projected;
      // Timestamped, because the steadiness maths needs the true sample rate
      // and `Accelerometer.setUpdateInterval` is a request, not a guarantee —
      // the labyrinth measured its rate as `samples.length / heldSeconds` for
      // the same reason rather than trusting the 16ms it asked for.
      collectInto.current.push({ v: projected, t: Date.now() });
      // The intro has no time limit — someone can leave the instructions on
      // screen indefinitely — so its buffer is a ring, not a log. The baseline
      // and the hold-still tremor both want the posture they settled into, not
      // the one they arrived with. The play buffer passes no cap: those ten
      // seconds are the measurement and must be kept whole.
      if (cap && collectInto.current.length > cap) collectInto.current.splice(0, collectInto.current.length - cap);
    });
  }

  /** Angles + measured rate from a timestamped buffer. */
  function seriesOf(buffer) {
    const values = buffer.map((s) => s.v);
    const span = buffer.length > 1 ? (buffer[buffer.length - 1].t - buffer[0].t) / 1000 : 0;
    return { values, sampleRateHz: span > 0 ? (buffer.length - 1) / span : 0 };
  }

  // Start listening as soon as the intro is on screen. Everything collected
  // here is posture, not play: it becomes the resting baseline the run is
  // measured against.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      let mode = 'touch';
      try {
        const { granted } = await Accelerometer.requestPermissionsAsync();
        if (granted && (await Accelerometer.isAvailableAsync())) mode = 'tilt';
      } catch {
        mode = 'touch';
      }
      if (cancelled) return;
      inputModeRef.current = mode;
      setInputMode(mode);

      let stored = null;
      try {
        stored = await AsyncStorage.getItem(TILT_SIGN_KEY);
      } catch {
        stored = null;
      }
      if (stored === '1' || stored === '-1') {
        signRef.current = Number(stored);
        signKnownRef.current = true;
      }
      if (cancelled) return;
      // Touch mode has no sensor sign to get wrong, so it is never asked.
      setSignKnown(mode !== 'tilt' || signKnownRef.current);

      if (mode === 'tilt' && !cancelled) {
        subscribeMotion(introSamplesRef, BASELINE_SAMPLE_CAP);
        if (!signKnownRef.current) beginSignCheck();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  /**
   * ONE TIME PER INSTALL: ask for a known physical gesture and record which way
   * this device's sensor reports it.
   *
   * The mockup has no calibration step, and this is not one — it is a line of
   * text and a gauge on the intro screen the player was already reading, and
   * only on the very first run. It exists because `tiltControl`'s header is
   * explicit that the raw sign is NOT consistent across platforms (iOS reports
   * gravity negated relative to Android) and must be measured rather than
   * assumed. Guessing wrong does not corrupt much of the data — the bands, the
   * variance and the tremor are all sign-invariant — but it does invert
   * `reactionLatency`, and it makes the glass tip the wrong way, which reads as
   * a broken game rather than a hard one.
   */
  function beginSignCheck() {
    const startedAt = Date.now();
    signPollRef.current = setInterval(async () => {
      const relative = rawTiltRef.current - baselineOf(introSamplesRef.current);
      setSignPreview(relative);

      if (Math.abs(relative) >= SIGN_CHECK_THRESHOLD_DEG) {
        clearInterval(signPollRef.current);
        signRef.current = relative > 0 ? 1 : -1;
        signKnownRef.current = true;
        setSignKnown(true);
        try {
          await AsyncStorage.setItem(TILT_SIGN_KEY, String(signRef.current));
        } catch {
          // A failed write only costs us the check again next time.
        }
        return;
      }

      if (Date.now() - startedAt > SIGN_CHECK_TIMEOUT_MS) {
        clearInterval(signPollRef.current);
        // Fall back to the W3C convention (right-edge-down is positive) and do
        // NOT persist it — an unconfirmed guess must not become permanent.
        signRef.current = 1;
        setSignKnown(true);
      }
    }, 60);
  }

  function baselineOf(buffer) {
    if (!buffer.length) return 0;
    return buffer.reduce((sum, s) => sum + s.v, 0) / buffer.length;
  }

  function paint(nextAngle) {
    angleRef.current = nextAngle;
    const ratio = clamp(nextAngle / MAX_READ_DEG, -1, 1);
    // The cup leans a little; the surface inside it leans a lot, and the
    // opposite way — the liquid is staying level while the glass turns under
    // it, which is the whole illusion.
    cupRotate.setValue(nextAngle * 0.1);
    waterRotate.setValue(-nextAngle * SURFACE_LEAN);
    bubbleX.setValue(ratio);
    const nextBand = Math.abs(nextAngle) < STABLE_LIMIT_DEG ? 'stable' : Math.abs(nextAngle) < WARN_LIMIT_DEG ? 'warn' : 'danger';
    if (nextBand !== bandRef.current) {
      bandRef.current = nextBand;
      setBand(nextBand);
    }
    // Everything above this line moves through Animated values or
    // setNativeProps, so the frame loop costs no React render. The footer's
    // readout is the one exception, and it only re-renders when the whole
    // degree it displays actually changes.
    const rounded = Math.round(nextAngle);
    if (rounded !== shownAngleRef.current) {
      shownAngleRef.current = rounded;
      setAngle(rounded);
    }
  }

  function beginPlay() {
    // Whatever they were holding while reading the instructions is "level" —
    // and the wobble around it, once the slow drift is detrended out, is the
    // hold-still tremor the labyrinth used to stop and ask for.
    const intro = seriesOf(introSamplesRef.current);
    baselineRef.current = intro.values.length ? intro.values.reduce((a, b) => a + b, 0) / intro.values.length : 0;
    holdStillRef.current = intro.values.length ? computeSteadinessMetrics(intro.values, intro.sampleRateHz) : null;

    playSamplesRef.current = [];
    framesRef.current = [];
    elapsedRef.current = 0;
    lastTsRef.current = 0;
    prevAngleRef.current = 0;
    bandRef.current = 'stable';
    smoother.reset(0);
    setBand('stable');
    setTimeLeft(DURATION_MS / 1000);
    setStage('play');

    if (inputModeRef.current === 'tilt') {
      if (motionSubRef.current) motionSubRef.current.remove();
      subscribeMotion(playSamplesRef, 0);
    }
    rafRef.current = requestAnimationFrame(frame);
  }

  function frame(ts) {
    if (!lastTsRef.current) lastTsRef.current = ts;
    const dt = Math.min(0.05, (ts - lastTsRef.current) / 1000);
    lastTsRef.current = ts;
    elapsedRef.current += dt;

    let next;
    if (inputModeRef.current === 'tilt') {
      const relative = (rawTiltRef.current - baselineRef.current) * signRef.current;
      next = clamp(smoother.push(relative, dt), -MAX_READ_DEG, MAX_READ_DEG);
    } else {
      next = touchAngleRef.current !== null ? touchAngleRef.current : angleRef.current;
    }

    // Angular velocity per 60fps-frame, so it stays comparable with the
    // lateral velocity the labyrinth used to record in this same field.
    const velocity = dt > 0 ? (next - prevAngleRef.current) / dt / 60 : 0;
    prevAngleRef.current = next;
    paint(next);

    framesRef.current.push({
      t: elapsedRef.current,
      ballX: next,
      target: 0,
      velocity,
      offPath: Math.abs(next) >= STABLE_LIMIT_DEG,
    });

    // Same idea as the angle readout: the timer is only shown to one decimal,
    // so it only needs a render ten times a second, not sixty.
    const remaining = Math.max(0, DURATION_MS - elapsedRef.current * 1000);
    const tenths = Math.ceil(remaining / 100);
    if (tenths !== shownTenthsRef.current) {
      shownTenthsRef.current = tenths;
      setTimeLeft(tenths / 10);
    }

    if (remaining <= 0) {
      endGame();
      return;
    }
    rafRef.current = requestAnimationFrame(frame);
  }

  function handleSkip() {
    if (finishedRef.current) return;
    finishedRef.current = true;
    stopLoop();
    onFinish({
      'tilt-labyrinth': { completed: false, skipped: true, duration: Date.now() - mountTimeRef.current, data: {} },
    });
  }

  function endGame() {
    if (finishedRef.current) return;
    finishedRef.current = true;
    stopLoop();

    const metrics = computeTiltLabyrinthMetrics(framesRef.current, elapsedRef.current);

    // TWO TREMOR READINGS, and which one is which matters.
    //
    // `tremor*` (unprefixed) is the HOLD-STILL reading, taken while they were
    // reading the instructions. That is the same thing the labyrinth's dedicated
    // steady phase measured, and `tremor_index` in the capability table is
    // calibrated against it — so it keeps that name and every session recorded
    // before this redesign stays comparable.
    //
    // `playTremor*` is the same maths run over the ten seconds of active
    // steering. The detrend removes the slow deliberate correction, leaving the
    // fast involuntary component — tremor under load rather than at rest, which
    // is new information the labyrinth never captured.
    const play = seriesOf(playSamplesRef.current);
    const isTilt = inputModeRef.current === 'tilt';
    // `residual` is the full detrended series — useful inside the function, far
    // too big to ship in an envelope that gets stored and synced.
    const strip = (m) => {
      if (!m) return {};
      const { residual, ...summary } = m;
      return summary;
    };
    const holdStill = isTilt ? strip(holdStillRef.current) : {};
    const underLoad = isTilt && play.values.length ? strip(computeSteadinessMetrics(play.values, play.sampleRateHz)) : {};

    onFinish({
      'tilt-labyrinth': {
        completed: true,
        skipped: false,
        duration: Date.now() - mountTimeRef.current,
        data: {
          ...metrics,
          ...holdStill,
          ...(underLoad.tremorAmplitude !== undefined
            ? {
                playTremorDetected: underLoad.tremorDetected,
                playTremorAmplitude: underLoad.tremorAmplitude,
                playTremorFrequencyHz: underLoad.tremorFrequencyHz,
              }
            : {}),
          holdStillSeconds: Math.round((BASELINE_SAMPLE_CAP / Math.max(1, play.sampleRateHz || 62)) * 10) / 10,
          restingTiltDeg: Math.round(baselineRef.current * 10) / 10,
          tiltSignResolved: signKnownRef.current,
          inputMode: inputModeRef.current,
          // Honest label: this reads the raw accelerometer, not a fused
          // orientation, so "accelerometer" is what the agent should weigh.
          sensorType: isTilt ? 'accelerometer' : 'touch',
        },
      },
    });
  }

  // Touch fallback for devices with no usable accelerometer: drag left/right
  // across the arena, same convention as the tilt it stands in for — finger
  // right is the same as lowering the phone's right edge.
  function angleFromPageX(pageX) {
    const half = windowDimsRef.current.width / 2;
    return clamp(((pageX - half) / half) * MAX_READ_DEG, -MAX_READ_DEG, MAX_READ_DEG);
  }

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => inputModeRef.current === 'touch',
        onMoveShouldSetPanResponder: () => inputModeRef.current === 'touch',
        onPanResponderGrant: (evt) => {
          touchAngleRef.current = angleFromPageX(evt.nativeEvent.pageX);
        },
        onPanResponderMove: (evt) => {
          touchAngleRef.current = angleFromPageX(evt.nativeEvent.pageX);
        },
      }),
    []
  );

  const bandColor = band === 'stable' ? COLORS.success : band === 'warn' ? COLORS.warning : COLORS.error;
  const bandLabel = band === 'stable' ? 'STABLE' : band === 'warn' ? 'ATTENTION' : 'DANGER';

  if (stage === 'intro') {
    return (
      <ScreenBackground>
        <TopBar label="Équilibre du verre" timerText="10.0s" onSkip={handleSkip} />
        <View style={s.introWrap}>
          <Medallion icon="local-bar" />
          <Text style={s.introText}>
            {inputMode === 'touch'
              ? 'Fais glisser ton doigt à gauche et à droite pour garder le verre stable pendant 10 secondes.'
              : 'Incline ton téléphone à gauche et à droite pour garder le verre stable pendant 10 secondes.'}
          </Text>
          {signKnown === false ? (
            <View style={s.signCheck}>
              <Text style={s.signPrompt}>Penche doucement ton téléphone vers la droite ➜</Text>
              <Text style={s.signNote}>On vérifie le sens du capteur, une seule fois.</Text>
              <View style={s.gauge}>
                <View style={s.gaugeCentre} />
                <View
                  style={[
                    s.gaugeFill,
                    signPreview >= 0
                      ? { left: '50%', width: `${Math.min(1, Math.abs(signPreview) / SIGN_CHECK_THRESHOLD_DEG) * 50}%` }
                      : { right: '50%', width: `${Math.min(1, Math.abs(signPreview) / SIGN_CHECK_THRESHOLD_DEG) * 50}%` },
                  ]}
                />
              </View>
            </View>
          ) : (
            <PrimaryButton onPress={beginPlay}>Commencer</PrimaryButton>
          )}
        </View>
      </ScreenBackground>
    );
  }

  const bubbleLeft = bubbleX.interpolate({ inputRange: [-1, 1], outputRange: [-72, 72] });
  const cupSpin = cupRotate.interpolate({ inputRange: [-45, 45], outputRange: ['-45deg', '45deg'] });
  const waterSpin = Animated.add(waterRotate, slosh.interpolate({ inputRange: [-1, 1], outputRange: [-1.6, 1.6] })).interpolate({
    inputRange: [-45, 45],
    outputRange: ['-45deg', '45deg'],
  });

  return (
    <ScreenBackground>
      <TopBar label="Équilibre du verre" timerText={`${timeLeft.toFixed(1)}s`} onSkip={handleSkip} />

      <View style={s.playWrap} {...panResponder.panHandlers}>
        <View style={[s.statusChip, { borderColor: bandColor }]}>
          <MaterialIcons name="balance" size={18} color={bandColor} />
          <Text style={[s.statusText, { color: bandColor }]}>{bandLabel}</Text>
        </View>

        <GlassCard style={s.arena} depth="veil">
          <Animated.View style={[s.cup, { transform: [{ rotate: cupSpin }] }]}>
            {/* The violet ground-glow, on its own layer because `cupInner`
                clips its children — and a clipping layer on iOS becomes
                `masksToBounds`, which erases any shadow set on it. Same reason
                the orb hangs its cast shadow on a wrapper. */}
            <View style={s.cupGlow} pointerEvents="none" />
            <View style={s.cupInner}>
              {/* The empty air above the waterline, washed with the orb's ramp
                  so the glass is lit by the same source as the liquid. Behind
                  the water, which is opaque and covers it. */}
              <LinearGradient colors={GRADIENTS.cupBody} style={StyleSheet.absoluteFill} />
              <Animated.View style={[s.waterBox, { transform: [{ rotate: waterSpin }] }]}>
                {/* The top half of this box is empty and the bottom half is
                    liquid, so the boundary runs through its centre — the point
                    the rotation above pivots around. */}
                <View style={s.waterVoid} />
                <Svg width={WATER_BOX} height={22} style={s.waterCrest}>
                  <Path
                    d={`M 0 22 L 0 12 ${crestWave()} L ${WATER_BOX} 22 Z`}
                    fill={GRADIENTS.water[0]}
                  />
                </Svg>
                <LinearGradient colors={GRADIENTS.water} locations={GRADIENTS.waterLocations} style={s.waterBody} />
              </Animated.View>

              {/* The specular streak sits ON TOP of the water: glass is in
                  front of what it holds, and a highlight the liquid covers
                  stops reading as a reflection the moment the cup fills. */}
              <LinearGradient colors={GRADIENTS.cupSheen} style={s.cupSheen} pointerEvents="none" />
            </View>
          </Animated.View>

          {/* A spirit level, and the redundant channel for the status chip
              above: position says the same thing the word does, so neither
              colour nor text is carrying it alone. */}
          <View style={s.level}>
            <View style={s.levelZone} />
            <View style={s.levelTick} />
            <Animated.View style={[s.bubble, { backgroundColor: bandColor, transform: [{ translateX: bubbleLeft }] }]} />
          </View>
        </GlassCard>

        <GlassCard style={s.helpCard}>
          <Text style={s.helpText}>Équilibre le verre pendant 10 secondes</Text>
          <View style={s.helpIcons}>
            <MaterialIcons name="screen-rotation" size={20} color={COLORS.inkMuted} />
            <MaterialIcons name="vibration" size={20} color={COLORS.inkMuted} />
          </View>
        </GlassCard>
      </View>

      <Footer label="Inclinaison" value={`${Math.round(angle)}° · ${bandLabel.toLowerCase()}`} dotColor={bandColor} />
    </ScreenBackground>
  );
}

const s = StyleSheet.create({
  introWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 18, paddingHorizontal: 28 },
  introText: { textAlign: 'center', fontSize: 14, fontWeight: '500', color: COLORS.inkBody, lineHeight: 21 },

  signCheck: { alignSelf: 'stretch', alignItems: 'center', gap: 8 },
  signPrompt: { fontSize: 15, fontWeight: '700', color: COLORS.c2, textAlign: 'center' },
  signNote: { fontSize: 12.5, color: COLORS.inkMuted, textAlign: 'center' },
  gauge: {
    width: '80%',
    height: 8,
    borderRadius: 4,
    backgroundColor: COLORS.glassSoft,
    borderWidth: 1,
    borderColor: COLORS.glassBorder,
    overflow: 'hidden',
    justifyContent: 'center',
    marginTop: 4,
  },
  gaugeCentre: { position: 'absolute', left: '50%', width: 2, height: '100%', backgroundColor: COLORS.border },
  gaugeFill: { position: 'absolute', height: '100%', backgroundColor: COLORS.c2 },

  playWrap: { flex: 1, alignItems: 'center', paddingHorizontal: 24, paddingBottom: 16, gap: 18 },
  statusChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: COLORS.glass,
    borderWidth: 1.5,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 999,
  },
  statusText: { fontSize: 12, fontWeight: '700', letterSpacing: 0.6 },

  arena: { flex: 1, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center', gap: 26, borderRadius: NaviRadii.xl },
  cup: { width: CUP_W, height: CUP_H },
  cupInner: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: 18,
    borderBottomLeftRadius: 68,
    borderBottomRightRadius: 68,
    borderWidth: 3,
    // WAS the neutral white glass every card uses — a translucent white at
    // 0.76, which measures 1.4:1 here. The orb's violet is 5.41:1 and is the
    // colour the water inside it is already made of.
    borderColor: COLORS.cupRim,
    backgroundColor: COLORS.cupBase,
    overflow: 'hidden',
  },
  cupGlow: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: 18,
    borderBottomLeftRadius: 68,
    borderBottomRightRadius: 68,
    backgroundColor: COLORS.cupBase,
    shadowColor: COLORS.cupShadow,
    shadowOpacity: 0.5,
    shadowRadius: 22,
    shadowOffset: { width: 0, height: 14 },
    elevation: 10,
  },
  // Down the left of the glass, clear of the rim. Narrow and tall, because the
  // highlight on a curved vertical surface is a streak rather than the orb's
  // single ellipse.
  cupSheen: {
    position: 'absolute',
    left: CUP_W * 0.15,
    top: CUP_H * 0.09,
    width: CUP_W * 0.1,
    height: CUP_H * 0.44,
    borderRadius: CUP_W * 0.05,
  },
  // Centred on the surface line: half the box hangs above it, half below, and
  // the rotation pivots on exactly that point.
  waterBox: {
    position: 'absolute',
    width: WATER_BOX,
    height: WATER_BOX,
    left: CUP_W / 2 - WATER_BOX / 2,
    top: WATER_LEVEL_Y - WATER_BOX / 2,
  },
  waterVoid: { height: WATER_BOX / 2 },
  waterCrest: { marginTop: -22 },
  waterBody: { flex: 1 },

  level: { width: 180, height: 22, borderRadius: 999, backgroundColor: COLORS.glassSoft, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  levelZone: { position: 'absolute', width: '20%', height: '100%', backgroundColor: COLORS.accent, opacity: 0.35 },
  levelTick: { position: 'absolute', width: 2, height: '100%', backgroundColor: COLORS.border, opacity: 0.5 },
  bubble: { position: 'absolute', width: 18, height: 18, borderRadius: 9 },

  helpCard: { alignSelf: 'stretch', paddingVertical: 14, paddingHorizontal: 16, alignItems: 'center', gap: 8, borderRadius: NaviRadii.md },
  helpText: { fontSize: 13, fontWeight: '500', color: COLORS.inkBody, textAlign: 'center' },
  helpIcons: { flexDirection: 'row', gap: 16 },
});
