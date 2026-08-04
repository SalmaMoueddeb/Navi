/**
 * PMR voice settings — toggles + verbosity (no external slider dependency).
 */

import { Ionicons } from '@expo/vector-icons';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import naviNarrator from '@/services/NaviNarrator';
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
  const { colors, font, minTouchTarget } = tokens;
  const s = useMemo(() => makeStyles(tokens), [tokens]);
  const [prefs, setPrefs] = useState(getVoicePreferences());

  useEffect(() => {
    loadVoicePreferences().then(setPrefs);
    return subscribeVoicePreferences(setPrefs);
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
    <View style={[s.card, { backgroundColor: colors.surface, borderColor: colors.cardBorder }]}>
      <View style={s.header}>
        <Ionicons name="mic-outline" size={20} color={colors.primary} />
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
        font={font}
        minTouchTarget={minTouchTarget}
      />
      <Toggle
        label="Narrateur"
        hint="Navi décrit à voix haute ce qu'il fait sur la page."
        value={prefs.narratorEnabled !== false}
        onChange={(narratorEnabled) => update({ narratorEnabled })}
        colors={colors}
        font={font}
        minTouchTarget={minTouchTarget}
      />
      <Toggle
        label="Conversation après Hey Navi"
        hint="Reste à l'écoute après le mot d'activation."
        value={prefs.autoConversation !== false}
        onChange={(autoConversation) => update({ autoConversation })}
        colors={colors}
        font={font}
        minTouchTarget={minTouchTarget}
        isLast={false}
      />

      <Text style={[s.sectionLabel, { color: colors.textSecondary, fontSize: font(13) }]}>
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
                  borderColor: active ? colors.primary : colors.cardBorder,
                  backgroundColor: active ? colors.primary : 'transparent',
                },
              ]}
              accessibilityRole="radio"
              accessibilityState={{ selected: active }}
            >
              <Text
                style={{
                  color: active ? colors.textOnPrimary : colors.textSecondary,
                  fontWeight: active ? '700' : '500',
                  fontSize: font(13),
                }}
              >
                {opt.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <Text style={[s.sectionLabel, { color: colors.textSecondary, fontSize: font(13) }]}>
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
                  borderColor: active ? colors.primary : colors.cardBorder,
                  backgroundColor: active ? colors.primary : 'transparent',
                },
              ]}
            >
              <Text
                style={{
                  color: active ? colors.textOnPrimary : colors.textSecondary,
                  fontSize: font(13),
                  fontWeight: active ? '700' : '500',
                }}
              >
                {rate.toFixed(2)}x
              </Text>
            </Pressable>
          );
        })}
      </View>

      <Text style={[s.sectionLabel, { color: colors.textSecondary, fontSize: font(13) }]}>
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
                  borderColor: active ? colors.primary : colors.cardBorder,
                  backgroundColor: active ? colors.primary : 'transparent',
                },
              ]}
            >
              <Text
                style={{
                  color: active ? colors.textOnPrimary : colors.textSecondary,
                  fontSize: font(13),
                  fontWeight: active ? '700' : '500',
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
        <Text style={{ color: colors.textOnPrimary, fontWeight: '700', fontSize: font(15) }}>
          Tester la voix
        </Text>
      </Pressable>
    </View>
  );
}

function Toggle({ label, hint, value, onChange, colors, font, minTouchTarget, isLast = false }) {
  return (
    <View
      style={[
        {
          minHeight: minTouchTarget,
          paddingVertical: 12,
          borderBottomWidth: isLast ? 0 : 1,
          borderBottomColor: colors.cardBorder,
        },
      ]}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text style={{ color: colors.textPrimary, fontSize: font(15), flex: 1, paddingRight: 12 }}>
          {label}
        </Text>
        <Switch
          value={value}
          onValueChange={onChange}
          accessibilityLabel={label}
          trackColor={{ true: colors.primary, false: colors.cardBorder }}
        />
      </View>
      {!!hint && (
        <Text style={{ color: colors.textMuted, fontSize: font(12), marginTop: 4 }}>{hint}</Text>
      )}
    </View>
  );
}

function makeStyles(t) {
  return StyleSheet.create({
    card: {
      borderRadius: 16,
      borderWidth: 1,
      padding: 16,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginBottom: 8,
    },
    title: { fontWeight: '700' },
    sectionLabel: {
      marginTop: 16,
      marginBottom: 8,
      fontWeight: '600',
      textTransform: 'uppercase',
      letterSpacing: 0.4,
    },
    choices: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    choice: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 12,
      borderRadius: 999,
      borderWidth: 1.5,
    },
    testBtn: {
      marginTop: 20,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 16,
    },
  });
}
