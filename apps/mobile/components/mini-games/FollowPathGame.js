import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, PanResponder, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Defs, LinearGradient as SvgLinearGradient, Path, Polyline, Stop } from 'react-native-svg';
import { computeFollowPathMetrics, sampleGuidePath } from './calculations/followPathCalculations';
import { Footer, IntroArt, MetricRow, PrimaryButton, ResultsPanel, ScreenBackground, TopBar } from './GameChrome';
import { COLORS } from './theme';

const VB_W = 284;
const VB_H = 320;
const START = { x: 20, y: 65 };
const FINISH = { x: 258, y: 275 };
const FINISH_RADIUS = 26;
const GRAB_RADIUS = 40;
const ON_TRACK_BAND = 16;
const RUNNER_R = 19;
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

export default function FollowPathGame({ onFinish }) {
  const mountTimeRef = useRef(Date.now());
  const [arenaSize, setArenaSize] = useState(null);
  const [elapsedText, setElapsedText] = useState('0.0s');
  // No live accuracy figure. A visible score turns a measurement into a test
  // the user tries to pass, which biases the very thing being measured — and
  // tells someone who is struggling that they are failing. The footer shows
  // checkpoint progress instead: orientation, not a grade.
  const [phase, setPhase] = useState('intro'); // 'intro' | 'play' | 'results'
  const [result, setResult] = useState(null);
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
    onFinish({ completed: false, skipped: true, duration: Date.now() - mountTimeRef.current, data: {} });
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
    setResult({ metrics, elapsed: (Date.now() - startTs.current) / 1000 });
    setPhase('results');
  }

  function handleContinue() {
    const data = { ...result.metrics, sensorType: 'touch' };
    onFinish({ completed: true, skipped: false, duration: Date.now() - mountTimeRef.current, data });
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
          <IntroArt source={require('../../assets/images/path.svg')} kind="svg" size={160} />
          <Text style={s.introText}>
            Pose ton doigt sur le point de départ et suis la ligne jusqu’à l’arrivée, en passant par tous les repères.
          </Text>
          <PrimaryButton onPress={() => setPhase('play')}>Commencer</PrimaryButton>
        </View>
      </ScreenBackground>
    );
  }

  if (phase === 'results' && result) {
    const { metrics, elapsed } = result;
    let note;
    if (metrics.dragPrecision > 0.75 && metrics.correctionsCount <= 2) {
      note = 'Tracé stable et précis — les cibles tactiles par défaut devraient bien fonctionner.';
    } else if (metrics.dragPrecision < 0.5 || metrics.correctionsCount >= 6) {
      note = 'La déviation et les corrections suggèrent que la précision fine est plus difficile ici.';
    } else {
      note = 'Un peu de dérive détectée — des cibles légèrement plus grandes peuvent aider.';
    }
    return (
      <ScreenBackground>
        <TopBar label="Suis le chemin" timerText={`${elapsed.toFixed(1)}s`} />
        <ResultsPanel note={note}>
          <MetricRow label="Précision du tracé" value={metrics.dragPrecision.toFixed(2)} />
          <MetricRow label="Corrections" value={String(metrics.correctionsCount)} />
          <MetricRow label="Fluidité" value={metrics.movementSmoothness.toFixed(2)} />
          <PrimaryButton onPress={handleContinue}>Continuer</PrimaryButton>
        </ResultsPanel>
      </ScreenBackground>
    );
  }

  return (
    <ScreenBackground>
      <TopBar label="Suis le chemin" timerText={elapsedText} onSkip={handleSkip} />
      <View
        style={s.arena}
        onLayout={(e) => setArenaSize({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })}
        {...panResponder.panHandlers}
      >
        <Svg width="100%" height="100%" viewBox={`0 0 ${VB_W} ${VB_H}`} style={StyleSheet.absoluteFill} pointerEvents="none">
          <Defs>
            <SvgLinearGradient id="pathGrad" x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0%" stopColor={COLORS.c3} />
              <Stop offset="100%" stopColor={COLORS.c4} />
            </SvgLinearGradient>
          </Defs>

          <Path d={GUIDE_D} stroke="url(#pathGrad)" strokeWidth={6} fill="none" strokeLinecap="round" strokeDasharray="2 14" />

          {trail ? (
            <Polyline
              points={trail}
              fill="none"
              stroke={offTrack ? COLORS.offTrack : COLORS.c2}
              strokeWidth={3}
              strokeLinecap="round"
              strokeLinejoin="round"
              opacity={0.75}
            />
          ) : null}

          {checkpoints.map((cp, i) => (
            <Circle
              key={i}
              cx={cp.x}
              cy={cp.y}
              r={visited.includes(i) ? 6 : 4.5}
              fill={visited.includes(i) ? COLORS.c2 : 'rgba(255,255,255,0.85)'}
              stroke={COLORS.c3}
              strokeWidth={visited.includes(i) ? 0 : 1.5}
            />
          ))}

          <Circle cx={START.x} cy={START.y} r={9} fill={COLORS.c3} />
          <Circle cx={FINISH.x} cy={FINISH.y} r={9} fill={COLORS.c2} />
          <Circle cx={FINISH.x} cy={FINISH.y} r={16} fill="none" stroke={COLORS.c2} strokeWidth={2} opacity={0.35} />
        </Svg>

        <Animated.View
          pointerEvents="none"
          style={[s.runner, { transform: runnerPos.getTranslateTransform() }, offTrack && s.runnerOff]}
        >
          <LinearGradient
            colors={offTrack ? [COLORS.offTrackSoft, COLORS.offTrack] : [COLORS.c2, COLORS.c3, COLORS.c4]}
            style={s.runnerFill}
          />
        </Animated.View>

        <View style={s.hintBar} pointerEvents="none">
          <Text style={s.hintText}>{hint}</Text>
        </View>
      </View>
      <Footer
        label={offTrack ? 'Hors ligne' : 'Sur le chemin'}
        value={`${visited.length}/${checkpoints.length}`}
      />
    </ScreenBackground>
  );
}

const s = StyleSheet.create({
  arena: { flex: 1, marginHorizontal: 20, borderRadius: 22, overflow: 'hidden', backgroundColor: 'rgba(255,255,255,0.34)' },
  runner: {
    position: 'absolute',
    width: RUNNER_R * 2,
    height: RUNNER_R * 2,
    borderRadius: RUNNER_R,
    shadowColor: COLORS.trackShadow,
    shadowOpacity: 0.35,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    elevation: 5,
  },
  runnerOff: { shadowColor: COLORS.offTrack, shadowOpacity: 0.55 },
  runnerFill: { flex: 1, borderRadius: RUNNER_R },
  hintBar: { position: 'absolute', bottom: 10, left: 12, right: 12 },
  hintText: { textAlign: 'center', fontSize: 11.5, color: COLORS.inkMuted, lineHeight: 16 },
  introWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 18, paddingHorizontal: 24 },
  introText: { textAlign: 'center', fontSize: 13, color: COLORS.inkMuted, lineHeight: 19 },
});
