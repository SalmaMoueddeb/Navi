import { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Line, Path } from 'react-native-svg';
import { computePatternDetectiveMetrics, nearestEdgeDistance, pointInPolygon } from './calculations/patternDetectiveCalculations';
import { Footer, IntroArt, MetricRow, PrimaryButton, ResultsPanel, ScreenBackground, TopBar } from './GameChrome';
import { COLORS } from './theme';

const SVG_SIZE = 260;

const ROUNDS = [
  {
    shape: 'triangle',
    label: 'Manche 1 — trouve le triangle',
    timeLimitMs: 20000,
    tolerance: 7,
    targetVerts: [{ x: 90, y: 70 }, { x: 160, y: 90 }, { x: 120, y: 150 }],
    distractorLines: [
      [{ x: 90, y: 70 }, { x: 130, y: 40 }], [{ x: 130, y: 40 }, { x: 160, y: 90 }],
      [{ x: 120, y: 150 }, { x: 60, y: 140 }], [{ x: 60, y: 140 }, { x: 90, y: 70 }],
      [{ x: 160, y: 90 }, { x: 190, y: 150 }], [{ x: 190, y: 150 }, { x: 120, y: 150 }],
      [{ x: 130, y: 40 }, { x: 190, y: 150 }], [{ x: 60, y: 140 }, { x: 190, y: 150 }],
    ],
    decoyVerts: null,
  },
  {
    shape: 'parallelogram',
    label: 'Manche 2 — trouve le parallélogramme',
    timeLimitMs: 18000,
    tolerance: 6,
    targetVerts: [{ x: 90, y: 90 }, { x: 160, y: 80 }, { x: 180, y: 150 }, { x: 110, y: 160 }],
    distractorLines: [
      [{ x: 90, y: 90 }, { x: 50, y: 50 }], [{ x: 50, y: 50 }, { x: 160, y: 80 }],
      [{ x: 160, y: 80 }, { x: 210, y: 60 }], [{ x: 210, y: 60 }, { x: 180, y: 150 }],
      [{ x: 180, y: 150 }, { x: 220, y: 190 }], [{ x: 220, y: 190 }, { x: 110, y: 160 }],
      [{ x: 110, y: 160 }, { x: 40, y: 190 }], [{ x: 40, y: 190 }, { x: 90, y: 90 }],
      [{ x: 90, y: 90 }, { x: 180, y: 150 }], [{ x: 160, y: 80 }, { x: 110, y: 160 }],
      [{ x: 135, y: 40 }, { x: 90, y: 90 }], [{ x: 135, y: 40 }, { x: 180, y: 150 }],
    ],
    decoyVerts: [{ x: 35, y: 200 }, { x: 65, y: 190 }, { x: 78, y: 225 }, { x: 45, y: 240 }],
  },
  {
    shape: 'star',
    label: "Manche 3 — trouve l'étoile",
    timeLimitMs: 16000,
    tolerance: 6,
    targetVerts: [
      { x: 135, y: 105 }, { x: 143, y: 125 }, { x: 165, y: 125 }, { x: 148, y: 138 }, { x: 154, y: 159 },
      { x: 135, y: 146 }, { x: 116, y: 159 }, { x: 122, y: 138 }, { x: 105, y: 125 }, { x: 127, y: 125 },
    ],
    distractorLines: [
      [{ x: 70, y: 60 }, { x: 200, y: 60 }], [{ x: 200, y: 60 }, { x: 220, y: 150 }],
      [{ x: 220, y: 150 }, { x: 200, y: 230 }], [{ x: 200, y: 230 }, { x: 70, y: 230 }],
      [{ x: 70, y: 230 }, { x: 50, y: 150 }], [{ x: 50, y: 150 }, { x: 70, y: 60 }],
      [{ x: 135, y: 105 }, { x: 200, y: 60 }], [{ x: 165, y: 125 }, { x: 220, y: 150 }],
      [{ x: 154, y: 159 }, { x: 200, y: 230 }], [{ x: 116, y: 159 }, { x: 70, y: 230 }],
      [{ x: 105, y: 125 }, { x: 50, y: 150 }], [{ x: 127, y: 125 }, { x: 70, y: 60 }],
      [{ x: 70, y: 60 }, { x: 200, y: 230 }], [{ x: 200, y: 60 }, { x: 70, y: 230 }],
    ],
    decoyVerts: null,
  },
  {
    shape: 'pentagon',
    label: 'Manche 4 — trouve le pentagone',
    timeLimitMs: 14000,
    tolerance: 5,
    targetVerts: [{ x: 100, y: 60 }, { x: 160, y: 70 }, { x: 175, y: 130 }, { x: 130, y: 165 }, { x: 75, y: 140 }],
    distractorLines: [
      [{ x: 100, y: 60 }, { x: 60, y: 30 }], [{ x: 60, y: 30 }, { x: 160, y: 70 }],
      [{ x: 160, y: 70 }, { x: 220, y: 50 }], [{ x: 220, y: 50 }, { x: 175, y: 130 }],
      [{ x: 175, y: 130 }, { x: 230, y: 170 }], [{ x: 230, y: 170 }, { x: 130, y: 165 }],
      [{ x: 130, y: 165 }, { x: 110, y: 225 }], [{ x: 110, y: 225 }, { x: 75, y: 140 }],
      [{ x: 75, y: 140 }, { x: 20, y: 120 }], [{ x: 20, y: 120 }, { x: 100, y: 60 }],
      [{ x: 100, y: 60 }, { x: 175, y: 130 }], [{ x: 160, y: 70 }, { x: 75, y: 140 }],
      [{ x: 60, y: 30 }, { x: 230, y: 170 }], [{ x: 20, y: 120 }, { x: 220, y: 50 }],
    ],
    decoyVerts: [{ x: 190, y: 200 }, { x: 225, y: 210 }, { x: 230, y: 240 }, { x: 200, y: 250 }, { x: 175, y: 225 }],
  },
];

function pathD(verts) {
  return `M${verts.map((p) => `${p.x},${p.y}`).join(' L')} Z`;
}

export default function PatternDetectiveGame({ onFinish }) {
  const mountTimeRef = useRef(Date.now());
  const [roundIndex, setRoundIndex] = useState(0);
  const [stage, setStage] = useState('welcome'); // welcome | preview | search | results
  const [missesDisplay, setMissesDisplay] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [elapsedText, setElapsedText] = useState('0.0s');
  const samplesRef = useRef([]);
  const roundStartRef = useRef(0);
  const missesRef = useRef(0);
  const decoyHitsRef = useRef(0);
  const timeoutRef = useRef(null);
  const tickRef = useRef(null);
  const [finalMetrics, setFinalMetrics] = useState(null);

  function clearTimers() {
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    if (tickRef.current) clearInterval(tickRef.current);
  }

  function handleSkip() {
    clearTimers();
    onFinish({ completed: false, skipped: true, duration: Date.now() - mountTimeRef.current, data: {} });
  }

  function startSearch() {
    const round = ROUNDS[roundIndex];
    missesRef.current = 0;
    decoyHitsRef.current = 0;
    setMissesDisplay(0);
    setRevealed(false);
    roundStartRef.current = Date.now();
    setStage('search');
    tickRef.current = setInterval(() => {
      setElapsedText(`${((Date.now() - roundStartRef.current) / 1000).toFixed(1)}s`);
    }, 100);
    timeoutRef.current = setTimeout(onTimeout, round.timeLimitMs);
  }

  function goToNextRound() {
    clearTimers();
    if (roundIndex + 1 < ROUNDS.length) {
      setRoundIndex(roundIndex + 1);
      setStage('preview');
    } else {
      setFinalMetrics(computePatternDetectiveMetrics(samplesRef.current, ROUNDS.length));
      setStage('results');
    }
  }

  function onTimeout() {
    const round = ROUNDS[roundIndex];
    clearTimers();
    samplesRef.current.push({ shape: round.shape, findTime: round.timeLimitMs / 1000, misses: missesRef.current, found: false, decoyHits: decoyHitsRef.current });
    setRevealed(true);
    setTimeout(goToNextRound, 1200);
  }

  function onTap(evt) {
    const round = ROUNDS[roundIndex];
    const { locationX, locationY } = evt.nativeEvent;
    const scale = 260 / SVG_SIZE;
    const x = locationX * scale;
    const y = locationY * scale;

    const inside = pointInPolygon(x, y, round.targetVerts);
    const nearEdge = nearestEdgeDistance(x, y, round.targetVerts) < round.tolerance;
    const found = inside || nearEdge;
    const hitDecoy =
      round.decoyVerts && (pointInPolygon(x, y, round.decoyVerts) || nearestEdgeDistance(x, y, round.decoyVerts) < round.tolerance);

    if (found) {
      clearTimers();
      const findTime = (Date.now() - roundStartRef.current) / 1000;
      samplesRef.current.push({ shape: round.shape, findTime, misses: missesRef.current, found: true, decoyHits: decoyHitsRef.current });
      setRevealed(true);
      setTimeout(goToNextRound, 500);
    } else {
      missesRef.current += 1;
      setMissesDisplay(missesRef.current);
      if (hitDecoy) decoyHitsRef.current += 1;
    }
  }

  function handleContinue() {
    const data = { ...finalMetrics, sensorType: 'tap' };
    onFinish({ completed: true, skipped: false, duration: Date.now() - mountTimeRef.current, data });
  }

  if (stage === 'welcome') {
    return (
      <ScreenBackground>
        <TopBar label="Détective de motifs" timerText="0.0s" onSkip={handleSkip} />
        <View style={s.centered}>
          <IntroArt source={require('../../assets/images/gameicon.svg')} kind="svg" size={140} />
          <Text style={s.prompt}>Mémorise une forme, puis retrouve-la cachée dans une figure plus dense.</Text>
          <PrimaryButton onPress={() => setStage('preview')}>Commencer</PrimaryButton>
        </View>
      </ScreenBackground>
    );
  }

  if (stage === 'results' && finalMetrics) {
    let note;
    if (finalMetrics.foundRatio === 1 && finalMetrics.avgTimeToFind && finalMetrics.avgTimeToFind < 5 && finalMetrics.missesCount <= 2) {
      note = 'Détection rapide et précise même dans des figures denses — cette interface peut proposer plus de détails visuels.';
    } else if (finalMetrics.foundRatio < 1 || (finalMetrics.avgTimeToFind && finalMetrics.avgTimeToFind > 10) || finalMetrics.missesCount >= 8) {
      note = 'La détection a pris plus de temps dans des conditions difficiles — une mise en page plus épurée peut être plus confortable.';
    } else {
      note = 'Bonne vitesse de détection avec quelques ratés sous pression — une densité standard convient.';
    }
    return (
      <ScreenBackground>
        <TopBar label="Détective de motifs" timerText="Terminé" />
        <ResultsPanel note={note}>
          <MetricRow label="Trouvées" value={`${Math.round(finalMetrics.foundRatio * ROUNDS.length)}/${ROUNDS.length}`} />
          <MetricRow label="Temps moyen" value={finalMetrics.avgTimeToFind ? `${finalMetrics.avgTimeToFind.toFixed(1)}s` : '—'} />
          <MetricRow label="Ratés totaux" value={String(finalMetrics.missesCount)} />
          <PrimaryButton onPress={handleContinue}>Continuer</PrimaryButton>
        </ResultsPanel>
      </ScreenBackground>
    );
  }

  const round = ROUNDS[roundIndex];

  return (
    <ScreenBackground>
      <TopBar label="Détective de motifs" timerText={elapsedText} onSkip={handleSkip} />
      <View style={s.arena}>
        {stage === 'preview' && (
          <View style={s.centered}>
            <Svg width={SVG_SIZE} height={SVG_SIZE} viewBox="0 0 260 260">
              <Path d={pathD(round.targetVerts)} stroke={COLORS.ink} strokeWidth={4} fill="none" strokeLinejoin="round" />
            </Svg>
            <Text style={s.prompt}>Mémorise cette forme. Elle est ensuite cachée dans une figure plus dense.</Text>
            <PrimaryButton onPress={startSearch}>Continuer</PrimaryButton>
          </View>
        )}
        {stage === 'search' && (
          <View style={s.centered}>
            <Text style={s.roundPill}>{round.label}</Text>
            <Text style={s.missPill}>Ratés : {missesDisplay}</Text>
            <Pressable onPress={onTap} style={{ width: SVG_SIZE, height: SVG_SIZE }}>
              <Svg width={SVG_SIZE} height={SVG_SIZE} viewBox="0 0 260 260">
                {round.distractorLines.map(([a, b], i) => (
                  <Line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={COLORS.ink} strokeWidth={2.5} opacity={0.85} />
                ))}
                {round.decoyVerts && (
                  <Path d={pathD(round.decoyVerts)} stroke={COLORS.ink} strokeWidth={2.5} fill="none" strokeLinejoin="round" opacity={0.85} />
                )}
                <Path
                  d={pathD(round.targetVerts)}
                  stroke={revealed ? COLORS.c3 : COLORS.ink}
                  strokeWidth={revealed ? 4.5 : 2.5}
                  fill="none"
                  strokeLinejoin="round"
                  opacity={0.85}
                />
              </Svg>
            </Pressable>
            <Text style={s.prompt}>{revealed ? 'Voilà où elle se trouvait.' : "Touche l'endroit où la forme se cache dans cette figure."}</Text>
          </View>
        )}
      </View>
      <Footer scoreLabel="Manche" scoreValue={`${roundIndex + 1}/${ROUNDS.length}`} />
    </ScreenBackground>
  );
}

const s = StyleSheet.create({
  arena: { flex: 1, marginHorizontal: 20, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.3)', alignItems: 'center', justifyContent: 'center' },
  centered: { alignItems: 'center', gap: 14, padding: 16 },
  roundPill: { fontSize: 11, fontWeight: '700', color: COLORS.ink, opacity: 0.55, textTransform: 'uppercase' },
  missPill: { fontSize: 11, fontWeight: '700', color: COLORS.ink, opacity: 0.55 },
  prompt: { fontSize: 12, color: COLORS.ink, opacity: 0.6, textAlign: 'center', paddingHorizontal: 12 },
});
