import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, PanResponder, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Path, Polyline } from 'react-native-svg';
import { NaviRadii } from '@/constants/naviDesignSystem';
import NaviOrb from '../ui/NaviOrb';
import { computeFollowPathMetrics, sampleGuidePath } from './calculations/followPathCalculations';
import { Footer, GlassCard, Medallion, PrimaryButton, ScreenBackground, TopBar } from './GameChrome';
import { COLORS } from './theme';

const VB_W = 284;
const VB_H = 320;
const START = { x: 20, y: 65 };
const FINISH = { x: 258, y: 275 };
const FINISH_RADIUS = 26;
const GRAB_RADIUS = 40;
const ON_TRACK_BAND = 16;
const RUNNER_R = 19;
// The dot the player drags IS the Navi orb — the same object that answers them
// everywhere else in the app, not a coloured circle that happens to be here.
// `NaviOrb` draws its sphere at 80% of the size it is given, so the size that
// produces a RUNNER_R-radius sphere is the radius divided by that fraction. The
// glow and the cast shadow spill past it, which is the point: they are what
// make it read as the orb rather than as a disc.
const RUNNER_ORB_SIZE = (RUNNER_R * 2) / 0.8;
const GUIDE_D = 'M 20 65 C 100 65, 60 160, 130 155 C 220 150, 190 260, 258 275';

// Checkpoints along the guide path. The user must pass near each one before the
// finish counts, so a straight shortcut from start to finish cannot produce a
// (misleadingly) low dragPrecision that would read as a motor difficulty signal.
const CHECKPOINT_FRACTIONS = [0.16, 0.33, 0.5, 0.67, 0.84];
const CHECKPOINT_RADIUS = 34;

// The SVG letterboxes its viewBox inside the arena ("xMidYMid meet"), so screen
// pixels do NOT map linearly onto viewBox units. Every touch must go through the
// same scale/offset the renderer used, or the path and the hit-testing diverge.
function makeTransform({ width, height }) {
  const scale = Math.min(width / VB_W, height / VB_H);
  return { scale, offsetX: (width - VB_W * scale) / 2, offsetY: (height - VB_H * scale) / 2 };
}

/**
 * NAVI — "Suis le chemin".
 *
 * THE GEOMETRY IS DELIBERATELY NOT THE MOCKUP'S. The glass redesign draws this
 * curve in a 300×300 box with its own control points; this keeps the 284×320
 * curve it already had. `MAX_TOLERATED_DEVIATION` in the calculations module is
 * calibrated in those units — rescaling the curve would change the deviation a
 * given wobble produces, and so would quietly move every `motor_precision`
 * reading relative to the sessions already recorded against it. The curve is
 * the same S-bend either way; only the box it is drawn in differs, and the box
 * is invisible.
 *
 * What DID change is everything above the geometry: the glass arena, the wide
 * soft track under the dashes, and the loss of the results screen — the run now
 * flows straight into the next challenge, because a screen that reported
 * "Précision du tracé 0.62" was grading the player on the measurement.
 */
export default function FollowPathGame({ onFinish }) {
  const mountTimeRef = useRef(Date.now());
  const [arenaSize, setArenaSize] = useState(null);
  const [elapsedText, setElapsedText] = useState('0.0s');
  // No live accuracy figure. A visible score turns a measurement into a test
  // the user tries to pass, which biases the very thing being measured — and
  // tells someone who is struggling that they are failing. The footer shows
  // checkpoint progress instead: orientation, not a grade.
  const [phase, setPhase] = useState('intro'); // 'intro' | 'play'
  const [trail, setTrail] = useState('');
  const [visited, setVisited] = useState([]);
  const [offTrack, setOffTrack] = useState(false);
  const [hint, setHint] = useState('Appuie sur le point de départ, puis suis la ligne sans lever le doigt.');

  const samplePoints = useMemo(() => sampleGuidePath(200), []);
  const checkpoints = useMemo(
    () => CHECKPOINT_FRACTIONS.map((f) => samplePoints[Math.round(f * (samplePoints.length - 1))]),
    [samplePoints]
  );

  const transform = useMemo(() => (arenaSize ? makeTransform(arenaSize) : null), [arenaSize]);
  const transformRef = useRef(null);
  transformRef.current = transform;

  const runnerPos = useRef(new Animated.ValueXY({ x: 0, y: 0 })).current;
  const dragging = useRef(false);
  const startTs = useRef(0);
  const deviations = useRef([]);
  const angleDeltas = useRef([]);
  const trailPoints = useRef([]);
  const visitedRef = useRef([]);
  const lastPoint = useRef(null);
  const lastAngle = useRef(null);
  const correctionsCount = useRef(0);
  const wasOffTrack = useRef(false);
  const finished = useRef(false);
  const lastPaint = useRef(0);
  const timerRef = useRef(null);

  function placeRunner(v) {
    const t = transformRef.current;
    if (!t) return;
    runnerPos.setValue({ x: v.x * t.scale + t.offsetX - RUNNER_R, y: v.y * t.scale + t.offsetY - RUNNER_R });
  }

  // Park the runner on the start dot as soon as the arena has been measured.
  useEffect(() => {
    if (transform && !dragging.current && !finished.current) placeRunner(START);
  }, [transform]);

  useEffect(() => () => clearInterval(timerRef.current), []);

  function nearestDistance(point) {
    let best = Infinity;
    for (const p of samplePoints) {
      const d = Math.hypot(p.x - point.x, p.y - point.y);
      if (d < best) best = d;
    }
    return best;
  }

  function resetRun() {
    deviations.current = [];
    angleDeltas.current = [];
    trailPoints.current = [];
    visitedRef.current = [];
    correctionsCount.current = 0;
    wasOffTrack.current = false;
    lastAngle.current = null;
    setTrail('');
    setVisited([]);
    setOffTrack(false);
  }

  function handleSkip() {
    clearInterval(timerRef.current);
    onFinish({ 'follow-path': { completed: false, skipped: true, duration: Date.now() - mountTimeRef.current, data: {} } });
  }

  function finishRound() {
    finished.current = true;
    dragging.current = false;
    clearInterval(timerRef.current);
    const metrics = computeFollowPathMetrics({
      deviations: deviations.current,
      angleDeltas: angleDeltas.current,
      correctionsCount: correctionsCount.current,
    });
    onFinish({
      'follow-path': {
        completed: true,
        skipped: false,
        duration: Date.now() - mountTimeRef.current,
        data: { ...metrics, sensorType: 'touch' },
      },
    });
  }

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => !finished.current,
        onMoveShouldSetPanResponder: () => !finished.current,
        onPanResponderGrant: (evt) => {
          const t = transformRef.current;
          if (!t) return;
          const { locationX, locationY } = evt.nativeEvent;
          const v = { x: (locationX - t.offsetX) / t.scale, y: (locationY - t.offsetY) / t.scale };
          if (Math.hypot(v.x - START.x, v.y - START.y) > GRAB_RADIUS) {
            setHint('Commence bien sur le point de départ, en haut à gauche.');
            return;
          }
          dragging.current = true;
          startTs.current = Date.now();
          resetRun();
          lastPoint.current = v;
          trailPoints.current = [v];
          setHint('Continue sans lever le doigt.');
          placeRunner(v);
          clearInterval(timerRef.current);
          timerRef.current = setInterval(() => {
            setElapsedText(`${((Date.now() - startTs.current) / 1000).toFixed(1)}s`);
          }, 100);
        },
        onPanResponderMove: (evt) => {
          const t = transformRef.current;
          if (!dragging.current || finished.current || !t) return;
          const { locationX, locationY } = evt.nativeEvent;
          const v = { x: (locationX - t.offsetX) / t.scale, y: (locationY - t.offsetY) / t.scale };
          placeRunner(v);

          const dist = nearestDistance(v);
          deviations.current.push(dist);

          const isOff = dist > ON_TRACK_BAND;
          if (!isOff && wasOffTrack.current) correctionsCount.current += 1;
          if (isOff !== wasOffTrack.current) setOffTrack(isOff);
          wasOffTrack.current = isOff;

          if (lastPoint.current) {
            const angle = Math.atan2(v.y - lastPoint.current.y, v.x - lastPoint.current.x);
            if (lastAngle.current !== null) {
              let delta = Math.abs(angle - lastAngle.current);
              if (delta > Math.PI) delta = 2 * Math.PI - delta;
              angleDeltas.current.push(delta);
            }
            lastAngle.current = angle;
          }
          lastPoint.current = v;
          trailPoints.current.push(v);

          checkpoints.forEach((cp, i) => {
            if (!visitedRef.current.includes(i) && Math.hypot(v.x - cp.x, v.y - cp.y) < CHECKPOINT_RADIUS) {
              visitedRef.current = [...visitedRef.current, i];
              setVisited(visitedRef.current);
            }
          });

          // Repaint the trail at ~20Hz; the runner itself is animated natively.
          const now = Date.now();
          if (now - lastPaint.current > 50) {
            lastPaint.current = now;
            setTrail(trailPoints.current.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' '));
          }

          if (Math.hypot(v.x - FINISH.x, v.y - FINISH.y) < FINISH_RADIUS) {
            if (visitedRef.current.length === checkpoints.length) {
              finishRound();
            } else {
              setHint('Repasse par les points de la ligne avant l’arrivée.');
            }
          }
        },
        onPanResponderRelease: () => {
          if (!dragging.current || finished.current) return;
          dragging.current = false;
          clearInterval(timerRef.current);
          setHint('Doigt levé trop tôt — reprends depuis le point de départ.');
          placeRunner(START);
          resetRun();
        },
      }),
    [checkpoints]
  );

  if (phase === 'intro') {
    return (
      <ScreenBackground>
        <TopBar label="Suis le chemin" timerText="0.0s" onSkip={handleSkip} />
        <View style={s.introWrap}>
          <Medallion icon="route" />
          <Text style={s.introText}>
            Pose ton doigt sur le point de départ et suis la ligne jusqu’à l’arrivée, en passant par tous les repères.
          </Text>
          <PrimaryButton onPress={() => setPhase('play')}>Commencer</PrimaryButton>
        </View>
      </ScreenBackground>
    );
  }

  return (
    <ScreenBackground>
      <TopBar label="Suis le chemin" timerText={elapsedText} onSkip={handleSkip} />

      <View style={s.playWrap}>
        <GlassCard style={s.hintBar}>
          <Text style={s.hintText}>Fais glisser le point le long de la ligne sans t’arrêter.</Text>
        </GlassCard>

        <GlassCard style={s.arena} depth="veil">
          <View
            style={StyleSheet.absoluteFill}
            onLayout={(e) => setArenaSize({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })}
            {...panResponder.panHandlers}
          >
            <Svg width="100%" height="100%" viewBox={`0 0 ${VB_W} ${VB_H}`} style={StyleSheet.absoluteFill} pointerEvents="none">
              {/* The wide soft backing reads as a road; the dashes on top say
                  "follow this", and together they survive being half-covered by
                  a finger in a way a single thin line does not. */}
              <Path d={GUIDE_D} stroke={COLORS.c1} strokeWidth={20} fill="none" strokeLinecap="round" opacity={0.45} />
              <Path d={GUIDE_D} stroke={COLORS.c3} strokeWidth={6} fill="none" strokeLinecap="round" strokeDasharray="1 16" />

              {trail ? (
                <Polyline
                  points={trail}
                  fill="none"
                  stroke={offTrack ? COLORS.offTrack : COLORS.c2}
                  strokeWidth={4}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  opacity={0.8}
                />
              ) : null}

              {checkpoints.map((cp, i) => (
                <Circle
                  key={i}
                  cx={cp.x}
                  cy={cp.y}
                  r={visited.includes(i) ? 6 : 4.5}
                  fill={visited.includes(i) ? COLORS.c2 : COLORS.glassDense}
                  stroke={COLORS.c2}
                  strokeWidth={visited.includes(i) ? 0 : 1.5}
                />
              ))}

              <Circle cx={START.x} cy={START.y} r={9} fill={COLORS.c3} />
              <Circle cx={FINISH.x} cy={FINISH.y} r={9} fill={COLORS.ink} />
              <Circle cx={FINISH.x} cy={FINISH.y} r={16} fill="none" stroke={COLORS.ink} strokeWidth={2} opacity={0.3} />
            </Svg>

            <Animated.View pointerEvents="none" style={[s.runner, { transform: runnerPos.getTranslateTransform() }]}>
              {/* `float={false}`: this orb's position is the measurement. Its
                  own idle drift would put a few pixels between the finger and
                  the dot in the one game built to record that distance. */}
              <NaviOrb size={RUNNER_ORB_SIZE} mode="idle" float={false} />
              {/* Off the line is still a COLOUR here, not just a shape swap —
                  the orb's gradient is fixed, so the state rides on a ring
                  around it. It remains the redundant channel: the trail turns
                  the same red and the footer says « Hors ligne » in words. */}
              {offTrack ? <View style={s.runnerAlert} /> : null}
            </Animated.View>

            <View style={s.hintFoot} pointerEvents="none">
              <Text style={s.hintFootText}>{hint}</Text>
            </View>
          </View>
        </GlassCard>
      </View>

      <Footer
        label="Statut"
        value={`${offTrack ? 'Hors ligne' : 'Sur le chemin'} · ${visited.length}/${checkpoints.length}`}
        dotColor={offTrack ? COLORS.offTrack : COLORS.c2}
      />
    </ScreenBackground>
  );
}

const s = StyleSheet.create({
  playWrap: { flex: 1, paddingHorizontal: 20, paddingBottom: 14, gap: 12 },
  hintBar: { paddingVertical: 9, paddingHorizontal: 14, borderRadius: 999 },
  hintText: { textAlign: 'center', fontSize: 13, fontWeight: '500', color: COLORS.inkBody },
  arena: { flex: 1, borderRadius: NaviRadii.xl, overflow: 'hidden' },
  // A RUNNER_R*2 box centred on the touch point, exactly as before — the orb is
  // centred inside it and allowed to overflow, so `placeRunner`'s arithmetic and
  // every hit test stay in the units the metrics were calibrated in.
  runner: {
    position: 'absolute',
    width: RUNNER_R * 2,
    height: RUNNER_R * 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  runnerAlert: {
    position: 'absolute',
    width: RUNNER_R * 2 + 10,
    height: RUNNER_R * 2 + 10,
    borderRadius: RUNNER_R + 5,
    borderWidth: 3,
    borderColor: COLORS.offTrack,
  },
  hintFoot: { position: 'absolute', bottom: 10, left: 12, right: 12 },
  hintFootText: { textAlign: 'center', fontSize: 11.5, color: COLORS.inkBody, lineHeight: 16 },
  introWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 18, paddingHorizontal: 28 },
  introText: { textAlign: 'center', fontSize: 14, fontWeight: '500', color: COLORS.inkBody, lineHeight: 21 },
});
