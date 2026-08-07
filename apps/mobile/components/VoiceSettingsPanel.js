/**
 * PMR voice settings — toggles + verbosity (no external slider dependency).
 */

import { Ionicons } from '@expo/vector-icons';
import { useEffect, useMemo, useState } from 'react';
import { Linking, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import { buildNaviType } from '@/constants/naviFonts';
import { NaviRadii } from '@/constants/naviDesignSystem';
import naviNarrator from '@/services/NaviNarrator';
import {
  collectVoiceDiagnostics,
  formatDiagnosticsSummary,
} from '@/services/voice/voiceDiagnostics';
import { messageForDictationError } from '@/services/voice/voiceMicHandler';
import {
  getVoicePreferences,
  loadVoicePreferences,
  saveVoicePreferences,
  subscribeVoicePreferences,
} from '@/services/voice/voicePreferences';
import naviVoice from './NaviVoice';

const RATE_STEPS = [0.7, 0.85, 0.95, 1.05, 1.2];
const PITCH_STEPS = [0.8, 1.0, 1.1, 1.3, 1.5];
const VERBOSITY = [
  { value: 'minimal', label: 'Minimal' },
  { value: 'normal', label: 'Normal' },
  { value: 'detailed', label: 'Détaillé' },
];

function nearest(steps, value) {
  return steps.reduce((best, s) =>
    Math.abs(s - value) < Math.abs(best - value) ? s : best
  );
}

export default function VoiceSettingsPanel() {
  const { tokens } = useNaviTheme();
  const { colors, surfaces, font, minTouchTarget, fonts: f } = tokens;
  const s = useMemo(() => makeStyles(tokens), [tokens]);
  const [prefs, setPrefs] = useState(getVoicePreferences());
  const [diag, setDiag] = useState(null);
  const [micTest, setMicTest] = useState(null);
  const [micTesting, setMicTesting] = useState(false);

  useEffect(() => {
    loadVoicePreferences().then(setPrefs);
    return subscribeVoicePreferences(setPrefs);
  }, []);

  useEffect(() => {
    collectVoiceDiagnostics().then(setDiag).catch(() => {});
  }, []);

  const update = async (partial) => {
    const next = await saveVoicePreferences(partial);
    setPrefs(next);
    naviVoice.isEnabled = next.voiceEnabled !== false;
    naviVoice.setSpeechConfig?.({
      rate: next.speechRate,
      pitch: next.speechPitch,
    });
    naviNarrator.applyPreferences(next);
  };

  return (
    <View style={[s.card, { backgroundColor: surfaces.glass, borderColor: surfaces.glassBorder }]}>
      <View style={s.header}>
        <Ionicons name="mic" size={19} color={colors.accent} />
        <Text style={[s.title, { color: colors.textPrimary, fontSize: font(16) }]}>
          Paramètres vocaux
        </Text>
      </View>

      <Toggle
        label="Mode vocal"
        hint="Active la synthèse et l'écoute."
        value={prefs.voiceEnabled !== false}
        onChange={(voiceEnabled) => update({ voiceEnabled })}
        colors={colors}
        surfaces={surfaces}
        font={font}
        fonts={f}
        minTouchTarget={minTouchTarget}
      />
      <Toggle
        label="Narrateur"
        hint="Navi décrit à voix haute ce qu'il fait sur la page."
        value={prefs.narratorEnabled !== false}
        onChange={(narratorEnabled) => update({ narratorEnabled })}
        colors={colors}
        surfaces={surfaces}
        font={font}
        fonts={f}
        minTouchTarget={minTouchTarget}
      />
      <Toggle
        label="Conversation après Hey Navi"
        hint="Reste à l'écoute après le mot d'activation."
        value={prefs.autoConversation !== false}
        onChange={(autoConversation) => update({ autoConversation })}
        colors={colors}
        surfaces={surfaces}
        font={font}
        fonts={f}
        minTouchTarget={minTouchTarget}
        isLast={false}
      />

      <View
        style={{
          minHeight: minTouchTarget,
          paddingVertical: 13,
          borderBottomWidth: StyleSheet.hairlineWidth * 2,
          borderBottomColor: surfaces.hairline,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
        }}
      >
        <View style={{ flex: 1 }}>
          <Text style={{ color: colors.textPrimary, fontFamily: f.bold, fontSize: font(14) }}>
            Consentement vocal
          </Text>
          <Text style={{ color: colors.textMuted, fontFamily: f.regular, fontSize: font(12), marginTop: 4 }}>
            {prefs.voiceConsent === 'accepted'
              ? 'Accepté — Navi démarre sans redemander.'
              : prefs.voiceConsent === 'declined'
                ? 'Refusé — un prochain « Navi » redemandera.'
                : 'Non choisi — Navi demandera au prochain réveil.'}
          </Text>
        </View>
        <Pressable
          onPress={() => update({ voiceConsent: 'unknown' })}
          accessibilityRole="button"
          accessibilityLabel="Réinitialiser le consentement vocal"
          style={{
            paddingHorizontal: 12,
            paddingVertical: 8,
            borderRadius: NaviRadii.md,
            backgroundColor: surfaces.glassSoft,
          }}
        >
          <Text style={{ color: colors.primary, fontFamily: f.semibold, fontSize: font(12) }}>
            Réinit.
          </Text>
        </Pressable>
      </View>
      <Text style={[s.sectionLabel, { color: colors.accent }]}>
        Niveau de détail du narrateur
      </Text>
      <View style={s.choices}>
        {VERBOSITY.map((opt) => {
          const active = prefs.verbosity === opt.value;
          return (
            <Pressable
              key={opt.value}
              onPress={() => update({ verbosity: opt.value })}
              style={[
                s.choice,
                {
                  minHeight: minTouchTarget,
                  borderColor: active ? colors.primary : surfaces.glassSoftBorder,
                  backgroundColor: active ? colors.primary : surfaces.glassSoft,
                },
              ]}
              accessibilityRole="radio"
              accessibilityState={{ selected: active }}
            >
              <Text
                style={{
                  color: active ? colors.textOnPrimary : colors.textSecondary,
                  fontFamily: active ? f.bold : f.semibold,
                  fontSize: font(13),
                }}
              >
                {opt.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <Text style={[s.sectionLabel, { color: colors.accent }]}>
        Vitesse de parole
      </Text>
      <View style={s.choices}>
        {RATE_STEPS.map((rate) => {
          const active = nearest(RATE_STEPS, prefs.speechRate) === rate;
          return (
            <Pressable
              key={rate}
              onPress={() => update({ speechRate: rate })}
              style={[
                s.choice,
                {
                  minHeight: minTouchTarget,
                  borderColor: active ? colors.primary : surfaces.glassSoftBorder,
                  backgroundColor: active ? colors.primary : surfaces.glassSoft,
                },
              ]}
            >
              <Text
                style={{
                  color: active ? colors.textOnPrimary : colors.textSecondary,
                  fontSize: font(13),
                  fontFamily: active ? f.bold : f.semibold,
                }}
              >
                {rate.toFixed(2)}x
              </Text>
            </Pressable>
          );
        })}
      </View>

      <Text style={[s.sectionLabel, { color: colors.accent }]}>
        Hauteur de voix
      </Text>
      <View style={s.choices}>
        {PITCH_STEPS.map((pitch) => {
          const active = nearest(PITCH_STEPS, prefs.speechPitch) === pitch;
          return (
            <Pressable
              key={pitch}
              onPress={() => update({ speechPitch: pitch })}
              style={[
                s.choice,
                {
                  minHeight: minTouchTarget,
                  borderColor: active ? colors.primary : surfaces.glassSoftBorder,
                  backgroundColor: active ? colors.primary : surfaces.glassSoft,
                },
              ]}
            >
              <Text
                style={{
                  color: active ? colors.textOnPrimary : colors.textSecondary,
                  fontSize: font(13),
                  fontFamily: active ? f.bold : f.semibold,
                }}
              >
                {pitch.toFixed(1)}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <Pressable
        style={[s.testBtn, { backgroundColor: colors.primary, minHeight: minTouchTarget }]}
        onPress={() => {
          naviVoice.setSpeechConfig?.({
            rate: prefs.speechRate,
            pitch: prefs.speechPitch,
          });
          naviVoice.speak('Bonjour, ceci est un test de la voix de Navi.');
        }}
        accessibilityRole="button"
        accessibilityLabel="Tester la voix"
      >
        <Text style={{ color: colors.textOnPrimary, fontFamily: f.bold, fontSize: font(15) }}>
          Tester la voix
        </Text>
      </Pressable>

      <Text style={[s.sectionLabel, { color: colors.accent }]}>État du micro</Text>
      {diag ? (
        <Text style={[s.diagText, { color: colors.textSecondary, fontSize: font(12) }]}>
          {formatDiagnosticsSummary(diag)}
        </Text>
      ) : (
        <Text style={[s.diagText, { color: colors.textMuted, fontSize: font(12) }]}>
          Chargement…
        </Text>
      )}

      <Pressable
        style={[s.testBtn, { backgroundColor: surfaces.glassSoft, minHeight: minTouchTarget, marginTop: 10 }]}
        onPress={async () => {
          setMicTesting(true);
          setMicTest(null);
          naviVoice.clearListenFailure();
          const started = await naviVoice.startDictation({
            onFinal: (text) => {
              const trimmed = String(text || '').trim();
              if (trimmed) {
                setMicTest(`Entendu : « ${trimmed} »`);
              } else {
                const failure = naviVoice.lastListenFailure || 'empty';
                setMicTest(messageForDictationError(failure));
              }
              naviVoice.clearListenFailure();
              setMicTesting(false);
            },
            onError: (code) => {
              setMicTest(messageForDictationError(code));
              naviVoice.clearListenFailure();
              setMicTesting(false);
            },
          });
          if (!started) {
            setMicTest(messageForDictationError(naviVoice.lastListenFailure || 'unavailable'));
            naviVoice.clearListenFailure();
            setMicTesting(false);
          }
        }}
        disabled={micTesting}
        accessibilityRole="button"
        accessibilityLabel="Tester le micro"
      >
        <Text style={{ color: colors.textPrimary, fontFamily: f.bold, fontSize: font(15) }}>
          {micTesting ? 'Écoute…' : 'Tester le micro'}
        </Text>
      </Pressable>

      {micTest ? (
        <Text style={[s.diagText, { color: colors.textPrimary, fontSize: font(13), marginTop: 8 }]}>
          {micTest}
        </Text>
      ) : null}

      <Pressable
        style={[s.linkBtn, { minHeight: minTouchTarget }]}
        onPress={() => Linking.openSettings()}
        accessibilityRole="button"
        accessibilityLabel="Ouvrir les réglages système"
      >
        <Text style={{ color: colors.accent, fontFamily: f.semibold, fontSize: font(14) }}>
          Ouvrir les réglages
        </Text>
      </Pressable>
    </View>
  );
}

function Toggle({ label, hint, value, onChange, colors, surfaces, font, minTouchTarget, fonts: f, isLast = false }) {
  return (
    <View
      style={[
        {
          minHeight: minTouchTarget,
          paddingVertical: 13,
          borderBottomWidth: isLast ? 0 : StyleSheet.hairlineWidth * 2,
          borderBottomColor: surfaces.hairline,
        },
      ]}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text
          style={{
            color: colors.textPrimary,
            fontFamily: f.bold,
            fontSize: font(14),
            flex: 1,
            paddingRight: 12,
          }}
        >
          {label}
        </Text>
        <Switch
          value={value}
          onValueChange={onChange}
          accessibilityLabel={label}
          trackColor={{ true: colors.primary, false: surfaces.switchOff }}
        />
      </View>
      {!!hint && (
        <Text
          style={{
            color: colors.textMuted,
            fontFamily: f.regular,
            fontSize: font(11.5),
            marginTop: 3,
          }}
        >
          {hint}
        </Text>
      )}
    </View>
  );
}

/**
 * Rendered inside the Account screen, between two of its glass cards, so it
 * takes the same 32pt frosted panel and the same choice pills. It used to draw
 * an opaque `surface` card at 16pt, which read as a component from a different
 * app wedged into the middle of the settings list.
 */
function makeStyles(t) {
  const naviType = buildNaviType(t.fonts);
  return StyleSheet.create({
    card: {
      borderRadius: 32,
      borderWidth: StyleSheet.hairlineWidth * 2,
      padding: 20,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 9,
      marginBottom: 8,
    },
    title: { fontFamily: naviType.displaySm.fontFamily },
    sectionLabel: {
      ...naviType.eyebrow,
      marginTop: 18,
      marginBottom: 9,
    },
    choices: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    choice: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 15,
      borderRadius: NaviRadii.pill,
      borderWidth: StyleSheet.hairlineWidth * 2,
    },
    testBtn: {
      marginTop: 20,
      borderRadius: NaviRadii.pill,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 16,
    },
    diagText: {
      fontFamily: naviType.body.fontFamily,
      lineHeight: 18,
    },
    linkBtn: {
      marginTop: 12,
      alignItems: 'center',
      justifyContent: 'center',
    },
  });
}
