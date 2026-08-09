import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Polygon, Rect } from 'react-native-svg';
import { computePatternDetectiveMetrics } from './calculations/patternDetectiveCalculations';
import { computeReadingChallengeMetrics } from './calculations/readingChallengeCalculations';
import { ROUNDS, VB, shapeAt } from './calculations/visualChallengeRounds';
import { Footer, GlassCard, Medallion, PrimaryButton, ScreenBackground, TopBar } from './GameChrome';
import { NaviRadii } from '@/constants/naviDesignSystem';
import { COLORS } from './theme';

// Two tiers per colour — `fill` for the shapes, `text` for the words that name
// them in the sentence. Both live in the palette, where naviPalette.check.js
// holds each to the bar its role actually answers to.
const SHAPE_COLORS = COLORS.shapes;

// The SVG letterboxes its viewBox inside the arena ("xMidYMid meet"), so screen
// pixels do NOT map linearly onto viewBox units. Same correction the path game
// makes, and for the same reason: skip it and the shapes are drawn in one place
// and hit-tested in another.
function makeTransform({ width, height }) {
  const scale = Math.min(width / VB, height / VB);
  return { scale, offsetX: (width - VB * scale) / 2, offsetY: (height - VB * scale) / 2 };
}

function sentenceOf(round) {
  return round.parts.map((p) => p.text).join('');
}

function wordCount(sentence) {
  return sentence.trim().split(/\s+/).length;
}

/**
 * NAVI — "Défi visuel".
 *
 * ONE ACTIVITY ON SCREEN, TWO MEASUREMENTS IN THE ENVELOPE. This replaces two
 * separate games — a reading comprehension quiz and a find-the-hidden-shape
 * search — because from the player's side they were the same request twice, and
 * because a relational sentence tests comprehension better than a multiple
 * choice question does: you cannot tap the right shape without having actually
 * parsed "above the red square and to the right of the green circle".
 *
 * So the reading phase is self-paced with no question at the end, and finding
 * the shape IS the comprehension check. It still reports both envelopes, with
 * the field names the backend parsers and `NaviCapabilitySync` already read:
 *
 *   readTime    ← how long they spent reading, un-hurried and un-timed
 *   hesitation  ← how long the search then took
 *   correct     ← found it without tapping anything else first
 *   findTime    ← the same search duration, from the pattern side
 *   found       ← false when the round's time limit ran out
 *   misses      ← wrong taps; `decoyHits` counts the near-miss ones
 *
 * TAPS ARE HIT-TESTED, NOT BOUND PER SHAPE. react-native-svg exposes an
 * `onPress` on each element and it does not fire reliably here — which is why
 * the pattern detective this replaces wrapped the whole canvas in a `Pressable`
 * and tested the point itself. Same approach, same geometry helpers; the only
 * addition is the letterbox transform, because unlike that game this canvas is
 * responsive rather than a fixed 260px.
 */
export default function VisualChallengeGame({ onFinish }) {
  const mountTimeRef = useRef(Date.now());
  const [stage, setStage] = useState('intro'); // intro | reading | search
  const [roundIndex, setRoundIndex] = useState(0);
  const [misses, setMisses] = useState(0);
  const [elapsedText, setElapsedText] = useState('0.0s');
  const [revealed, setRevealed] = useState(null); // null | 'found' | 'timeout'
  const [arenaSize, setArenaSize] = useState(null);

  const readStartRef = useRef(0);
  const searchStartRef = useRef(0);
  const readingTimeRef = useRef(0);
  const missesRef = useRef(0);
  const decoyHitsRef = useRef(0);
  const readingSamplesRef = useRef([]);
  const patternSamplesRef = useRef([]);
  const finishedRef = useRef(false);
  const roundIndexRef = useRef(0);
  const timeoutRef = useRef(null);
  const tickRef = useRef(null);
  const advanceRef = useRef(null);

  const round = ROUNDS[roundIndex];
  const transform = useMemo(() => (arenaSize ? makeTransform(arenaSize) : null), [arenaSize]);

  function clearTimers() {
    clearTimeout(timeoutRef.current);
    clearTimeout(advanceRef.current);
    clearInterval(tickRef.current);
  }

  useEffect(() => clearTimers, []);

  function report(completed) {
    if (finishedRef.current) return;
    finishedRef.current = true;
    clearTimers();
    const duration = Date.now() - mountTimeRef.current;

    if (!completed) {
      const skipped = { completed: false, skipped: true, duration, data: {} };
      onFinish({ 'reading-challenge': skipped, 'pattern-detective': skipped });
      return;
    }

    onFinish({
      'reading-challenge': {
        completed: true,
        skipped: false,
        duration,
        data: { ...computeReadingChallengeMetrics(readingSamplesRef.current), sensorType: 'timer+tap' },
      },
      'pattern-detective': {
        completed: true,
        skipped: false,
        duration,
        data: { ...computePatternDetectiveMetrics(patternSamplesRef.current, ROUNDS.length), sensorType: 'tap' },
      },
    });
  }

  function startRound(index) {
    clearTimers();
    missesRef.current = 0;
    decoyHitsRef.current = 0;
    roundIndexRef.current = index;
    setMisses(0);
    setRevealed(null);
    setRoundIndex(index);
    readStartRef.current = Date.now();
    setStage('reading');
  }

  function beginSearch() {
    readingTimeRef.current = (Date.now() - readStartRef.current) / 1000;
    searchStartRef.current = Date.now();
    setElapsedText('0.0s');
    setStage('search');
    tickRef.current = setInterval(() => {
      setElapsedText(`${((Date.now() - searchStartRef.current) / 1000).toFixed(1)}s`);
    }, 100);
    timeoutRef.current = setTimeout(onTimeout, ROUNDS[roundIndexRef.current].timeLimitMs);
  }

  function recordRound(found, findTime) {
    const current = ROUNDS[roundIndexRef.current];
    readingSamplesRef.current.push({
      readTime: readingTimeRef.current,
      hesitation: findTime,
      // Understanding the sentence and finding the shape are the same act here,
      // so "correct" is "went straight to it". A wrong tap first, or running
      // out of time, means the sentence had not actually been resolved.
      correct: found && missesRef.current === 0,
      wordCount: wordCount(sentenceOf(current)),
    });
    patternSamplesRef.current.push({
      shape: current.shape,
      findTime,
      misses: missesRef.current,
      found,
      decoyHits: decoyHitsRef.current,
    });
  }

  function advance() {
    const next = roundIndexRef.current + 1;
    if (next < ROUNDS.length) startRound(next);
    else report(true);
  }

  function onTimeout() {
    clearTimers();
    recordRound(false, ROUNDS[roundIndexRef.current].timeLimitMs / 1000);
    setRevealed('timeout');
    advanceRef.current = setTimeout(advance, 1400);
  }

  function onTap(evt) {
    if (stage !== 'search' || revealed || !transform) return;
    const { locationX, locationY } = evt.nativeEvent;
    const x = (locationX - transform.offsetX) / transform.scale;
    const y = (locationY - transform.offsetY) / transform.scale;

    const current = ROUNDS[roundIndexRef.current];
    const tapped = shapeAt(current, x, y);
    if (!tapped) return; // empty canvas is not a wrong answer

    if (tapped.target) {
      clearTimers();
      recordRound(true, (Date.now() - searchStartRef.current) / 1000);
      setRevealed('found');
      advanceRef.current = setTimeout(advance, 600);
      return;
    }

    missesRef.current += 1;
    if (tapped.decoy) decoyHitsRef.current += 1;
    setMisses(missesRef.current);
  }

  if (stage === 'intro') {
    return (
      <ScreenBackground>
        {/* The mockup puts "Défi visuel" in both the pill and the title here.
            The pill's job on the play screens is to say which of the two steps
            you are in, so on the intro it previews that instead of repeating
            the heading. */}
        <TopBar label="Défi visuel" timerText="2 étapes" timerIcon="visibility" onSkip={() => report(false)} />
        <View style={s.introWrap}>
          <Medallion icon="visibility" />
          <Text style={s.introText}>
            Lis la phrase à ton rythme, puis repère la forme qu’elle décrit parmi les autres et touche-la.
            {'\n\n'}
            {ROUNDS.length} manches.
          </Text>
          <PrimaryButton onPress={() => startRound(0)}>Commencer</PrimaryButton>
        </View>
      </ScreenBackground>
    );
  }

  if (stage === 'reading') {
    return (
      <ScreenBackground>
        <TopBar label="Défi visuel" timerText="Lecture" timerIcon="menu-book" onSkip={() => report(false)} />
        <View style={s.readingWrap}>
          <GlassCard style={s.sentenceCard}>
            <Text style={s.sentence}>
              {round.parts.map((part, i) => (
                <Text key={i} style={part.tone ? { color: SHAPE_COLORS[part.tone].text } : null}>
                  {part.text}
                </Text>
              ))}
            </Text>
          </GlassCard>
          <PrimaryButton onPress={beginSearch}>J’ai compris, chercher la forme</PrimaryButton>
        </View>
        <Footer label="Étape" value={`Lecture · manche ${roundIndex + 1}/${ROUNDS.length}`} />
      </ScreenBackground>
    );
  }

  return (
    <ScreenBackground>
      <TopBar label="Défi visuel" timerText={elapsedText} timerIcon="search" onSkip={() => report(false)} />

      <View style={s.searchWrap}>
        <GlassCard style={s.arena} depth="veil">
          <View style={s.arenaHeader} pointerEvents="none">
            <Text style={s.arenaMeta}>
              Manche {roundIndex + 1}/{ROUNDS.length}
            </Text>
            <Text style={s.arenaMeta}>Erreurs : {misses}</Text>
          </View>

          <Pressable
            style={s.canvas}
            onPress={onTap}
            onLayout={(e) => setArenaSize({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })}
          >
            <Svg width="100%" height="100%" viewBox={`0 0 ${VB} ${VB}`} pointerEvents="none">
              {round.shapes.map((shape) => {
                const isTarget = shape.target;
                const common = {
                  fill: SHAPE_COLORS[shape.tone].fill,
                  stroke: revealed && isTarget ? COLORS.ink : '#fff',
                  strokeWidth: revealed && isTarget ? 5 : 4,
                  opacity: revealed && !isTarget ? 0.35 : 0.92,
                };
                if (shape.type === 'circle') return <Circle key={shape.id} cx={shape.cx} cy={shape.cy} r={shape.r} {...common} />;
                if (shape.type === 'rect') {
                  return <Rect key={shape.id} x={shape.x} y={shape.y} width={shape.w} height={shape.h} rx={8} {...common} />;
                }
                return <Polygon key={shape.id} points={shape.points} {...common} />;
              })}
            </Svg>
          </Pressable>

          <Text style={s.arenaHint} pointerEvents="none">
            {revealed === 'timeout'
              ? 'Le temps est écoulé — la voilà.'
              : revealed === 'found'
                ? 'C’est bien celle-là.'
                : 'Touche la forme qui correspond à la phrase.'}
          </Text>
        </GlassCard>
      </View>

      <Footer label="Étape" value={`Recherche · ${misses} erreur${misses === 1 ? '' : 's'}`} />
    </ScreenBackground>
  );
}

const s = StyleSheet.create({
  introWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 18, paddingHorizontal: 28 },
  introText: { textAlign: 'center', fontSize: 14, fontWeight: '500', color: COLORS.inkBody, lineHeight: 21 },

  readingWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 22, paddingHorizontal: 24 },
  sentenceCard: { padding: 22, borderRadius: NaviRadii.lg },
  sentence: { fontSize: 17, lineHeight: 27, fontWeight: '600', color: COLORS.ink, textAlign: 'center' },

  searchWrap: { flex: 1, paddingHorizontal: 20, paddingBottom: 14 },
  arena: { flex: 1, borderRadius: 26, overflow: 'hidden' },
  canvas: { flex: 1, margin: 8 },
  arenaHeader: {
    position: 'absolute',
    top: 12,
    left: 14,
    right: 14,
    flexDirection: 'row',
    justifyContent: 'space-between',
    zIndex: 2,
  },
  arenaMeta: { fontSize: 10.5, fontWeight: '700', letterSpacing: 0.3, textTransform: 'uppercase', color: COLORS.inkMuted },
  arenaHint: { position: 'absolute', bottom: 10, left: 12, right: 12, textAlign: 'center', fontSize: 11.5, color: COLORS.inkBody },
});
