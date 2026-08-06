import AsyncStorage from '@react-native-async-storage/async-storage';
import { MaterialIcons } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';
import { aggregateSession, buildGameEnvelope, exportLocally, sendResults } from '@/services/MiniGamesResultsService';
import { createMiniGamesSessionStore } from '@/services/MiniGamesSessionStore';
import { CHALLENGES, MINI_GAMES } from '@/services/miniGamesConfig';
import { generateUuidV4 } from '@/services/uuid';
import FollowPathGame from './FollowPathGame';
import { GlassCard, Medallion, PrimaryButton, ScreenBackground, SecondaryButton } from './GameChrome';
import GlassBalanceGame from './GlassBalanceGame';
import VisualChallengeGame from './VisualChallengeGame';
import { COLORS } from './theme';

const sessionStore = createMiniGamesSessionStore(AsyncStorage);

/**
 * One component per CHALLENGE, not per game.
 *
 * `VisualChallengeGame` is the reason this indirection exists: it is a single
 * activity on screen that produces two envelopes. Every challenge component
 * therefore reports with `onFinish(resultsByGameId)` — a map, even when it has
 * only one key — so the orchestrator never has to know which shape to expect.
 */
const CHALLENGE_COMPONENTS = {
  'follow-path': FollowPathGame,
  'glass-balance': GlassBalanceGame,
  visual: VisualChallengeGame,
};

export default function MiniGamesOnboarding({ userId, onSessionFinished }) {
  const sessionIdRef = useRef(generateUuidV4());
  const startedAtRef = useRef(Date.now());
  const userIdRef = useRef(userId || 'anonymous');
  const finishedRef = useRef(false);
  const aggregateRef = useRef(null);
  const [phase, setPhase] = useState('welcome'); // welcome | playing | done
  const [currentIndex, setCurrentIndex] = useState(0);
  // Keyed by gameId rather than positional, because one challenge fills more
  // than one slot and a challenge index no longer maps onto an envelope index.
  const [results, setResults] = useState({});

  // Only persist once the user has actually started, so declining at the welcome
  // screen never leaves a phantom session behind for startup recovery to find.
  useEffect(() => {
    if (phase !== 'playing') return;
    sessionStore.save({
      sessionId: sessionIdRef.current,
      userId: userIdRef.current,
      startedAt: startedAtRef.current,
      games: MINI_GAMES.map((meta) => results[meta.id] || null),
    });
  }, [results, phase]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      const leaving = nextState === 'background' || nextState === 'inactive';
      if (!leaving) return;
      const incomplete = MINI_GAMES.some((meta) => !results[meta.id]);
      if (phase === 'playing' && incomplete && !finishedRef.current) {
        finalizeSession(results).then((aggregate) => onSessionFinished(aggregate));
      } else if (phase === 'done' && aggregateRef.current) {
        // Backgrounding the thank-you screen counts as acknowledging it.
        onSessionFinished(aggregateRef.current);
      }
    });
    return () => sub.remove();
  }, [results, phase]);

  async function finalizeSession(currentResults) {
    if (finishedRef.current) return aggregateRef.current;
    finishedRef.current = true;

    const filledGames = MINI_GAMES.map((meta) => {
      const existing = currentResults[meta.id];
      if (existing) return existing;
      return buildGameEnvelope(meta.id, meta.name, { completed: false, skipped: true, duration: 0, data: {} });
    });

    const aggregate = aggregateSession({
      sessionId: sessionIdRef.current,
      userId: userIdRef.current,
      startedAt: startedAtRef.current,
      completedAt: Date.now(),
      games: filledGames,
    });

    if (__DEV__) exportLocally(aggregate);
    // NOTHING HERE MAY STRAND THE PLAYER. The caller advances the UI in this
    // function's `.then`, so a rejection anywhere in it leaves the last game's
    // screen frozen with no way forward and no error — the session is finished
    // and the app simply never says so. `sendResults` swallows its own failures
    // already; the local clear did not, and an AsyncStorage error there is
    // entirely possible on a full or restricted device.
    //
    // Both are best-effort by nature: the queue retries the send on its own,
    // and a stale stored session is re-sent rather than lost. Neither is worth
    // a dead end.
    try {
      await sendResults(aggregate);
      await sessionStore.clear();
    } catch (e) {
      console.debug('Navi mini-games finalize error:', e?.message);
    }
    aggregateRef.current = aggregate;
    return aggregate;
  }

  async function declineAll() {
    const aggregate = await finalizeSession({});
    onSessionFinished(aggregate);
  }

  function handleChallengeFinish(index, resultsByGameId) {
    const challenge = CHALLENGES[index];
    const next = { ...results };
    for (const gameId of challenge.games) {
      const meta = MINI_GAMES.find((g) => g.id === gameId);
      const result = resultsByGameId[gameId] || { completed: false, skipped: true, duration: 0, data: {} };
      next[gameId] = buildGameEnvelope(meta.id, meta.name, result);
    }
    setResults(next);

    if (index + 1 < CHALLENGES.length) {
      setCurrentIndex(index + 1);
      return;
    }
    // Send as soon as the last challenge lands, so closing the closing screen
    // early can never lose the session. `finalizeSession` is written not to
    // reject, and the `catch` is the belt to that braces: the closing screen
    // must appear whatever the storage layer did.
    finalizeSession(next)
      .catch(() => null)
      .then(() => setPhase('done'));
  }

  if (phase === 'welcome') {
    return (
      <ScreenBackground>
        <View style={s.pageWrap}>
          <View style={s.medallionWrap}>
            <Medallion icon="psychology" size={128} radius={48} iconSize={56} />
            <View style={s.badge}>
              <MaterialIcons name="bolt" size={14} color={COLORS.onAccent} />
              <Text style={s.badgeText}>1 min</Text>
            </View>
          </View>
          <Text style={s.heroTitle}>Bienvenue dans l’univers Navi</Text>
          <Text style={s.heroBody}>
            Trois petites expériences pour adapter Navi à ta façon de toucher l’écran, de tenir ton téléphone et de
            lire.
          </Text>
        </View>
        <View style={s.actions}>
          <PrimaryButton onPress={() => setPhase('playing')} icon="play-arrow" stretch>
            Commencer l’aventure
          </PrimaryButton>
          <SecondaryButton onPress={declineAll} stretch>
            Plus tard
          </SecondaryButton>
        </View>
      </ScreenBackground>
    );
  }

  if (phase === 'done') {
    const played = CHALLENGES.filter((c) => c.games.every((id) => results[id]?.completed)).length;
    // The design's closing screen congratulates the player on finishing all
    // three. It only says that when it is true: telling someone who skipped
    // everything that they completed it is the kind of small lie that makes a
    // user distrust everything else on the screen.
    const headline =
      played === CHALLENGES.length
        ? 'Tu as terminé les trois défis.'
        : played === 0
          ? 'Tu as passé les défis, pas de souci.'
          : `Tu as terminé ${played} défi${played > 1 ? 's' : ''} sur ${CHALLENGES.length}.`;
    const body =
      played === 0
        ? 'Navi démarre avec ses réglages par défaut. Tu peux faire ces défis plus tard depuis ton compte, quand tu veux.'
        : 'Grâce à tes réponses, Navi est désormais mieux configuré pour s’adapter à ta façon de lire, de toucher l’écran et de tenir ton téléphone.';

    return (
      <ScreenBackground>
        <View style={s.pageWrap}>
          <View style={s.trophyWrap}>
            <View style={s.trophyDisc}>
              <MaterialIcons name="emoji-events" size={50} color={COLORS.c2} />
            </View>
            <MaterialIcons name="star" size={20} color={COLORS.c2} style={[s.sparkle, { top: -14, left: -24 }]} />
            <MaterialIcons name="star" size={20} color={COLORS.c4} style={[s.sparkle, { top: 16, right: -26 }]} />
            <MaterialIcons name="star" size={18} color={COLORS.c3} style={[s.sparkle, { bottom: -6, left: -8 }]} />
          </View>
          <GlassCard style={s.doneCard}>
            <Text style={s.doneTitle}>Félicitations !</Text>
            <Text style={s.doneSubtitle}>{headline}</Text>
            <Text style={s.doneBody}>{body}</Text>
          </GlassCard>
        </View>
        <View style={s.actions}>
          <PrimaryButton onPress={() => onSessionFinished(aggregateRef.current)} icon="chevron-right" stretch>
            Accéder à Navi
          </PrimaryButton>
        </View>
      </ScreenBackground>
    );
  }

  const challenge = CHALLENGES[currentIndex];
  const ChallengeComponent = CHALLENGE_COMPONENTS[challenge.id];

  return (
    <ChallengeComponent
      key={challenge.id}
      onFinish={(resultsByGameId) => handleChallengeFinish(currentIndex, resultsByGameId)}
    />
  );
}

const s = StyleSheet.create({
  pageWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24, gap: 14 },

  medallionWrap: { marginBottom: 18 },
  badge: {
    position: 'absolute',
    top: -10,
    right: -14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: COLORS.accent,
    borderWidth: 1,
    borderColor: COLORS.glassBorder,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    transform: [{ rotate: '6deg' }],
  },
  badgeText: { fontSize: 11, fontWeight: '700', color: COLORS.onAccent },

  heroTitle: { fontSize: 30, lineHeight: 35, fontWeight: '800', color: COLORS.c2, textAlign: 'center', maxWidth: 300 },
  heroBody: { fontSize: 16, lineHeight: 24, fontWeight: '500', color: COLORS.inkBody, textAlign: 'center', maxWidth: 290 },

  trophyWrap: { marginBottom: 10 },
  trophyDisc: {
    width: 110,
    height: 110,
    borderRadius: 55,
    backgroundColor: COLORS.glassDense,
    borderWidth: 1,
    borderColor: COLORS.glassBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sparkle: { position: 'absolute', opacity: 0.85 },

  doneCard: { padding: 24, gap: 12, alignItems: 'center' },
  doneTitle: { fontSize: 30, fontWeight: '700', color: COLORS.c2, letterSpacing: -0.5 },
  doneSubtitle: { fontSize: 18, fontWeight: '600', color: COLORS.ink, textAlign: 'center' },
  doneBody: { fontSize: 14, lineHeight: 21, color: COLORS.inkBody, textAlign: 'center' },

  actions: { paddingHorizontal: 24, paddingBottom: 24, paddingTop: 12, gap: 12 },
});
