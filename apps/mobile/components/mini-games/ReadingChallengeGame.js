import { Ionicons } from '@expo/vector-icons';
import { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { computeReadingChallengeMetrics } from './calculations/readingChallengeCalculations';
import { Footer, IntroArt, PrimaryButton, ResultsPanel, ScreenBackground, TopBar } from './GameChrome';
import { COLORS } from './theme';

const ROUNDS = [
  {
    sentence: "Le chat dormait tranquillement sur le rebord de la fenêtre chaude tout l'après-midi.",
    question: 'Où dormait le chat ?',
    options: ['Sur le rebord de la fenêtre', 'Sous la table', 'Dans le jardin'],
    correct: 0,
  },
  {
    sentence: 'Comme le pont était fermé pour travaux, les automobilistes devaient emprunter un chemin plus long à travers la vieille ville.',
    question: 'Pourquoi les automobilistes ont-ils pris un chemin plus long ?',
    options: ['Le pont était fermé', 'Il y avait un festival', 'La vieille ville était plus proche'],
    correct: 0,
  },
  {
    sentence: "Bien que la météo annonçait de la pluie, les bénévoles ont continué à planter des arbres, s'arrêtant seulement quand le vent est devenu trop fort pour tenir les jeunes plants.",
    question: 'Quand les bénévoles se sont-ils arrêtés ?',
    options: ["Quand le vent s'est levé", 'Quand la pluie a commencé', "Quand ils ont manqué d'arbres"],
    correct: 0,
  },
];

function wordCount(sentence) {
  return sentence.trim().split(/\s+/).length;
}

export default function ReadingChallengeGame({ onFinish }) {
  const mountTimeRef = useRef(Date.now());
  const [roundIndex, setRoundIndex] = useState(0);
  const [stage, setStage] = useState('welcome'); // welcome | roundIntro | sentence | question | results
  const [selected, setSelected] = useState(null);
  const readStartRef = useRef(0);
  const questionStartRef = useRef(0);
  const samplesRef = useRef([]);
  const [finalMetrics, setFinalMetrics] = useState(null);

  function handleSkip() {
    onFinish({ completed: false, skipped: true, duration: Date.now() - mountTimeRef.current, data: {} });
  }

  function startSentence() {
    readStartRef.current = Date.now();
    setStage('sentence');
  }

  function finishReading() {
    questionStartRef.current = Date.now();
    setStage('question');
  }

  function selectOption(i) {
    if (selected !== null) return;
    setSelected(i);
    const round = ROUNDS[roundIndex];
    const readTime = (questionStartRef.current - readStartRef.current) / 1000;
    const hesitation = (Date.now() - questionStartRef.current) / 1000;
    samplesRef.current.push({ readTime, hesitation, correct: i === round.correct, wordCount: wordCount(round.sentence) });
    setTimeout(() => {
      setSelected(null);
      if (roundIndex + 1 < ROUNDS.length) {
        setRoundIndex(roundIndex + 1);
        setStage('roundIntro');
      } else {
        setFinalMetrics(computeReadingChallengeMetrics(samplesRef.current));
        setStage('results');
      }
    }, 700);
  }

  function handleContinue() {
    const data = { ...finalMetrics, sensorType: 'timer+tap' };
    onFinish({ completed: true, skipped: false, duration: Date.now() - mountTimeRef.current, data });
  }

  if (stage === 'welcome') {
    return (
      <ScreenBackground>
        <TopBar label="Défi de lecture" timerText="0.0s" onSkip={handleSkip} />
        <View style={s.welcomeWrap}>
          <IntroArt source={require('../../assets/images/reading.svg')} kind="svg" size={150} />
          <Text style={s.prompt}>Tu vas lire {ROUNDS.length} courtes phrases, puis répondre à une question sur chacune.</Text>
          <PrimaryButton onPress={() => setStage('roundIntro')}>Commencer</PrimaryButton>
        </View>
      </ScreenBackground>
    );
  }

  if (stage === 'results' && finalMetrics) {
    let note;
    if (finalMetrics.accuracy >= 0.9 && finalMetrics.avgHesitation < 3) {
      note = 'La lecture semble confortable avec les réglages par défaut.';
    } else if (finalMetrics.accuracy < 0.7 || finalMetrics.avgHesitation > 5) {
      note = 'Ce profil suggère une tension de lecture — un texte plus grand ou un mode simplifié peut aider.';
    } else {
      note = "Un peu d'hésitation détectée — un espacement légèrement plus grand peut aider.";
    }
    return (
      <ScreenBackground>
        <TopBar label="Défi de lecture" timerText="Terminé" />
        {/* The readouts that were here — précision 33 %, temps de lecture,
            hésitation — were a report card. They graded the user on the thing
            we were trying to measure, which both biases the measurement and
            tells a struggling reader they read badly. The note stays, because
            it says what Navi will DO; the numbers go. Everything measured is
            still recorded in full and still reaches `capabilities`. */}
        <ResultsPanel note={note}>
          <PrimaryButton onPress={handleContinue}>Continuer</PrimaryButton>
        </ResultsPanel>
      </ScreenBackground>
    );
  }

  const round = ROUNDS[roundIndex];

  return (
    <ScreenBackground>
      <TopBar label="Défi de lecture" timerText={stage === 'roundIntro' ? '0.0s' : '...'} onSkip={handleSkip} />
      <View style={s.arena}>
        <Text style={s.roundPill}>
          Manche {roundIndex + 1} sur {ROUNDS.length}
        </Text>
        {stage === 'roundIntro' && (
          <>
            <Text style={s.prompt}>Lis la phrase à ton rythme, puis continue.</Text>
            <PrimaryButton onPress={startSentence}>Afficher la phrase</PrimaryButton>
          </>
        )}
        {stage === 'sentence' && (
          <>
            <Text style={s.sentence}>{round.sentence}</Text>
            <PrimaryButton onPress={finishReading}>J’ai fini de lire</PrimaryButton>
          </>
        )}
        {stage === 'question' && (
          <>
            <Text style={s.question}>{round.question}</Text>
            <View style={s.options}>
              {round.options.map((opt, i) => {
                const isSelected = selected === i;
                const isCorrectOpt = i === round.correct;
                const showState = selected !== null && (isSelected || isCorrectOpt);
                const isWrongPick = showState && isSelected && !isCorrectOpt;
                return (
                  <Pressable
                    key={i}
                    onPress={() => selectOption(i)}
                    style={[s.option, showState && isCorrectOpt && s.optionCorrect, isWrongPick && s.optionWrong]}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isSelected }}
                    accessibilityLabel={
                      showState
                        ? `${opt} — ${isCorrectOpt ? 'bonne réponse' : 'réponse incorrecte'}`
                        : opt
                    }
                  >
                    <View style={s.optionRow}>
                      {/* A green panel and a pink panel are the same panel to a
                          deuteranopic player. The icon is what actually carries
                          right-vs-wrong; the tint is the redundant channel. */}
                      {showState && (
                        <Ionicons
                          name={isCorrectOpt ? 'checkmark-circle' : 'close-circle'}
                          size={18}
                          color={isCorrectOpt ? COLORS.correctBorder : COLORS.wrongBorder}
                        />
                      )}
                      <Text style={s.optionText}>{opt}</Text>
                    </View>
                  </Pressable>
                );
              })}
            </View>
          </>
        )}
      </View>
      <Footer label="Manches" value={`${roundIndex + 1}/${ROUNDS.length}`} />
    </ScreenBackground>
  );
}

const s = StyleSheet.create({
  arena: { flex: 1, marginHorizontal: 20, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.3)', padding: 22, justifyContent: 'center', gap: 16 },
  roundPill: { position: 'absolute', top: 12, left: 16, fontSize: 11, fontWeight: '700', color: COLORS.inkMuted, textTransform: 'uppercase' },
  prompt: { fontSize: 13, color: COLORS.inkMuted, textAlign: 'center' },
  sentence: { fontSize: 19, lineHeight: 28, color: COLORS.ink, fontWeight: '600', textAlign: 'center' },
  question: { fontSize: 15, fontWeight: '600', color: COLORS.ink, textAlign: 'center' },
  options: { gap: 10 },
  option: { borderWidth: 1.5, borderColor: 'rgba(139,156,240,0.35)', backgroundColor: 'rgba(255,255,255,0.6)', borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12 },
  optionRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  optionCorrect: { backgroundColor: COLORS.correctFill, borderColor: COLORS.correctBorder, borderWidth: 2 },
  optionWrong: { backgroundColor: COLORS.wrongFill, borderColor: COLORS.wrongBorder, borderWidth: 2 },
  optionText: { fontSize: 14, color: COLORS.ink, fontWeight: '600' },
  welcomeWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 18, paddingHorizontal: 24 },
});
