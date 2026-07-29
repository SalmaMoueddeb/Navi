import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';
import { aggregateSession, buildGameEnvelope, exportLocally, sendResults } from '@/services/MiniGamesResultsService';
import { createMiniGamesSessionStore } from '@/services/MiniGamesSessionStore';
import { MINI_GAMES } from '@/services/miniGamesConfig';
import { generateUuidV4 } from '@/services/uuid';
import FollowPathGame from './FollowPathGame';
import { IntroArt, PrimaryButton, ScreenBackground, SecondaryButton } from './GameChrome';
import PatternDetectiveGame from './PatternDetectiveGame';
import ReadingChallengeGame from './ReadingChallengeGame';
import TiltLabyrinthGame from './TiltLabyrinthGame';
import { COLORS } from './theme';

const sessionStore = createMiniGamesSessionStore(AsyncStorage);

const GAME_COMPONENTS = {
  'follow-path': FollowPathGame,
  'reading-challenge': ReadingChallengeGame,
  'pattern-detective': PatternDetectiveGame,
  'tilt-labyrinth': TiltLabyrinthGame,
};

export default function MiniGamesOnboarding({ userId, onSessionFinished }) {
  const sessionIdRef = useRef(generateUuidV4());
  const startedAtRef = useRef(Date.now());
  const userIdRef = useRef(userId || 'anonymous');
  const finishedRef = useRef(false);
  const aggregateRef = useRef(null);
  const [phase, setPhase] = useState('welcome'); // welcome | playing | done
  const [currentIndex, setCurrentIndex] = useState(0);
  const [games, setGames] = useState(() => MINI_GAMES.map(() => null));

  // Only persist once the user has actually started, so declining at the welcome
  // screen never leaves a phantom session behind for startup recovery to find.
  useEffect(() => {
    if (phase !== 'playing') return;
    sessionStore.save({
      sessionId: sessionIdRef.current,
      userId: userIdRef.current,
      startedAt: startedAtRef.current,
      games,
    });
  }, [games, phase]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      const leaving = nextState === 'background' || nextState === 'inactive';
      if (!leaving) return;
      if (phase === 'playing' && games.some((g) => g === null) && !finishedRef.current) {
        finalizeSession(games).then((aggregate) => onSessionFinished(aggregate));
      } else if (phase === 'done' && aggregateRef.current) {
        // Backgrounding the thank-you screen counts as acknowledging it.
        onSessionFinished(aggregateRef.current);
      }
    });
    return () => sub.remove();
  }, [games, phase]);

  async function finalizeSession(currentGames) {
    if (finishedRef.current) return aggregateRef.current;
    finishedRef.current = true;

    const filledGames = currentGames.map((g, i) => {
      if (g) return g;
      const meta = MINI_GAMES[i];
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
    await sendResults(aggregate);
    await sessionStore.clear();
    aggregateRef.current = aggregate;
    return aggregate;
  }

  async function declineAll() {
    const aggregate = await finalizeSession(MINI_GAMES.map(() => null));
    onSessionFinished(aggregate);
  }

  function handleGameFinish(index, result) {
    const meta = MINI_GAMES[index];
    const envelope = buildGameEnvelope(meta.id, meta.name, result);
    const nextGames = games.map((g, i) => (i === index ? envelope : g));
    setGames(nextGames);
    if (nextGames.every(Boolean)) {
      // Send as soon as the last game lands, so closing the thank-you screen
      // early can never lose the session.
      finalizeSession(nextGames).then(() => setPhase('done'));
    } else {
      setCurrentIndex(index + 1);
    }
  }

  if (phase === 'welcome') {
    return (
      <ScreenBackground>
        <View style={s.pageWrap}>
          <IntroArt source={require('../../assets/images/gameicon.svg')} kind="svg" size={150} />
          <Text style={s.title}>Quelques mini-jeux pour commencer</Text>
          <Text style={s.body}>
            {MINI_GAMES.length} petits jeux rapides, environ deux minutes en tout. Ils aident Navi à adapter
            l’application à ta façon de lire, de toucher l’écran et de tenir ton téléphone.
          </Text>
          <Text style={s.bodyMuted}>Tu peux passer un jeu à tout moment, ou tous les passer maintenant.</Text>
          <View style={s.actions}>
            <PrimaryButton onPress={() => setPhase('playing')}>Commencer</PrimaryButton>
            <SecondaryButton onPress={declineAll}>Passer les jeux</SecondaryButton>
          </View>
        </View>
      </ScreenBackground>
    );
  }

  if (phase === 'done') {
    const played = games.filter((g) => g?.completed).length;
    return (
      <ScreenBackground>
        <View style={s.pageWrap}>
          <IntroArt source={require('../../assets/images/gameicon.svg')} kind="svg" size={140} />
          <Text style={s.title}>Merci !</Text>
          <Text style={s.body}>
            {played === MINI_GAMES.length
              ? 'Tu as terminé les quatre jeux. Navi va s’appuyer là-dessus pour adapter l’application à toi.'
              : `Tu as terminé ${played} jeu${played > 1 ? 'x' : ''} sur ${MINI_GAMES.length}. C’est déjà utile — Navi s’adaptera avec ce qu’il a.`}
          </Text>
          <Text style={s.bodyMuted}>Tu pourras refaire ces jeux plus tard depuis ton compte.</Text>
          <View style={s.actions}>
            <PrimaryButton onPress={() => onSessionFinished(aggregateRef.current)}>Continuer vers Navi</PrimaryButton>
          </View>
        </View>
      </ScreenBackground>
    );
  }

  const meta = MINI_GAMES[currentIndex];
  const GameComponent = GAME_COMPONENTS[meta.id];

  return (
    <View style={s.container}>
      <View style={s.progress}>
        <Text style={s.progressText}>
          {currentIndex + 1} sur {MINI_GAMES.length}
        </Text>
      </View>
      <GameComponent key={meta.id} onFinish={(result) => handleGameFinish(currentIndex, result)} />
    </View>
  );
}

const s = StyleSheet.create({
  container: { flex: 1 },
  progress: { position: 'absolute', top: 0, left: 0, right: 0, alignItems: 'center', paddingTop: 6, zIndex: 10 },
  progressText: { fontSize: 11, fontWeight: '700', color: COLORS.ink, opacity: 0.5 },
  pageWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 28, gap: 14 },
  title: { fontSize: 22, fontWeight: '800', color: COLORS.ink, textAlign: 'center', marginTop: 4 },
  body: { fontSize: 14, color: COLORS.ink, opacity: 0.75, textAlign: 'center', lineHeight: 21 },
  bodyMuted: { fontSize: 12.5, color: COLORS.ink, opacity: 0.5, textAlign: 'center', lineHeight: 18 },
  actions: { marginTop: 10, gap: 10, alignSelf: 'stretch' },
});
