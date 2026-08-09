/**
 * NAVI — "may I change this?"
 *
 * Profiling proposes; the user disposes. An interface that quietly rearranges
 * itself is disorienting for exactly the people this app is for — the ones who
 * have already learned where everything is and would have to learn it again.
 *
 * Three rules this component exists to keep:
 *
 * IT SHOWS WHY, NOT JUST WHAT. The reason comes from computeTrend, which
 * already produces a human-readable sentence. "Navi a remarqué…" is a claim the
 * user can disagree with; a silent resize is not.
 *
 * IT PREVIEWS THE CHANGE. Agreeing to "des cibles plus grandes" without seeing
 * what that means is not consent, it is a guess.
 *
 * IT NEVER INTERRUPTS. It waits for `isBusy()` to clear, so it cannot land on
 * top of a streaming chat reply, and it is dismissible without answering.
 * "Pas maintenant" is a real option, not a delayed yes.
 */

import { Ionicons } from '@expo/vector-icons';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';

import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import { isBusy, subscribeBusy } from '@/lib/naviBusy';
import { buildNaviType } from '@/constants/naviFonts';
import { NaviRadii } from '@/constants/naviDesignSystem';
import GlassCard from './ui/GlassCard';
import GradientButton from './ui/GradientButton';
import NaviOrb from './ui/NaviOrb';

// Long enough that the prompt is not the first thing a returning user sees, and
// that a burst of activity has settled before we interrupt.
const QUIET_DELAY_MS = 1500;

const CHANGE_LABELS = {
  fontScale: 'Texte plus grand',
  minTouchTarget: 'Boutons plus grands',
  contrast: 'Contraste renforcé',
  reduceMotion: 'Moins d’animations',
  spacing: 'Plus d’espace',
};

function describeChange(token, value) {
  const label = CHANGE_LABELS[token] || token;
  if (token === 'fontScale' && Number.isFinite(value)) {
    return `${label} (${Math.round(value * 100)} %)`;
  }
  if (token === 'minTouchTarget' && Number.isFinite(value)) {
    return `${label} (${Math.round(value)} pt)`;
  }
  return label;
}

/**
 * Normalise the two shapes a proposal can arrive in: the server's explicit
 * `changes: [{ token, from, to }]`, or a bare set of tokens.
 */
function changeList(proposal) {
  if (!proposal) return [];
  if (Array.isArray(proposal.changes) && proposal.changes.length) {
    return proposal.changes.map((change) => ({
      token: change.token,
      value: change.to,
      text: describeChange(change.token, change.to),
    }));
  }
  return Object.keys(CHANGE_LABELS)
    .filter((token) => proposal[token] !== undefined && proposal[token] !== null)
    .map((token) => ({
      token,
      value: proposal[token],
      text: describeChange(token, proposal[token]),
    }));
}

export default function NaviAdaptationPrompt() {
  const { proposal, preferences, respondToProposal, tokens } = useNaviTheme();
  const s = useMemo(() => makeStyles(tokens), [tokens]);
  const naviType = useMemo(() => buildNaviType(tokens.fonts), [tokens.fonts]);
  const [visible, setVisible] = useState(false);
  const slide = useRef(new Animated.Value(120)).current;

  const mode = preferences?.adaptationMode || 'ask';
  const changes = changeList(proposal);
  // Nothing to show is not something to ask about.
  const shouldOffer = !!proposal && mode === 'ask' && changes.length > 0;

  // Wait for a quiet moment rather than landing on top of whatever the user is
  // doing right now.
  useEffect(() => {
    if (!shouldOffer) {
      setVisible(false);
      return undefined;
    }

    let timer = null;
    const schedule = () => {
      clearTimeout(timer);
      if (isBusy()) return;
      timer = setTimeout(() => setVisible(true), QUIET_DELAY_MS);
    };

    schedule();
    const unsubscribe = subscribeBusy((busy) => {
      if (busy) {
        clearTimeout(timer);
      } else {
        schedule();
      }
    });

    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, [shouldOffer]);

  useEffect(() => {
    Animated.timing(slide, {
      toValue: visible ? 0 : 120,
      // A card about reducing motion should not itself fly across the screen.
      duration: tokens.reduceMotion ? 0 : 420,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [visible, slide, tokens.reduceMotion]);

  if (!shouldOffer) return null;

  const { colors, surfaces, minTouchTarget, font } = tokens;

  const answer = (decision) => {
    setVisible(false);
    respondToProposal(decision);
  };

  /**
   * The design's "adaptive moment": a scrim, then a tall bottom sheet with the
   * orb speaking at the top of it. It is the only full-screen interruption in
   * the app, and it is earned — it appears after Navi has just done something
   * for the user, never before.
   *
   * The scrim is not tappable-to-dismiss. Every other modal surface in the app
   * is, but this one asks a question whose answer the profiling system needs;
   * a stray tap outside the sheet must not be recorded as an opinion. The two
   * explicit ways out are both below.
   */
  return (
    <View style={s.overlay} accessibilityViewIsModal accessibilityLiveRegion="polite">
      <View style={[StyleSheet.absoluteFill, { backgroundColor: surfaces.scrimDark }]} />
      <Animated.View style={[s.sheetWrap, { transform: [{ translateY: slide }] }]}>
        <GlassCard depth="strong" radius={40} overContent contentStyle={s.sheet}>
          <View style={s.orbRow}>
            <NaviOrb size={86} mode="speaking" />
          </View>

          <Text style={[naviType.eyebrow, s.eyebrow, { color: colors.accent }]}>
            Navi peut adapter l’affichage
          </Text>

          <Text
            style={[
              naviType.displayMd,
              s.title,
              { color: colors.textPrimary, fontSize: font(20), lineHeight: font(26) },
            ]}
          >
            J’ai remarqué quelque chose.
          </Text>

          {!!proposal.reason && (
            <Text style={[s.reason, { color: colors.textSecondary, fontSize: font(14.5), lineHeight: font(22) }]}>
              {proposal.reason}
            </Text>
          )}

          {/* The preview: agreeing to a change you cannot see is a guess, not
              consent. Each row is rendered at the size it is proposing. */}
          <View
            style={[
              s.preview,
              { backgroundColor: surfaces.glassSoft, borderColor: surfaces.glassSoftBorder },
            ]}
          >
            {changes.map((change) => (
              <View key={change.token} style={s.previewRow}>
                <Ionicons name="checkmark-circle" size={16} color={colors.success} />
                <Text
                  style={{
                    color: colors.textPrimary,
                    fontFamily: tokens.fonts.semibold,
                    fontSize:
                      change.token === 'fontScale' && Number.isFinite(change.value)
                        ? Math.round(13.5 * change.value)
                        : font(13.5),
                    flexShrink: 1,
                  }}
                >
                  {change.text}
                </Text>
              </View>
            ))}
          </View>

          <GradientButton
            label="Oui — fais-le pour moi"
            onPress={() => answer('accepted')}
            accessibilityHint="Applique tout de suite les changements listés ci-dessus"
            style={s.accept}
          />

          <GradientButton
            label="Pas maintenant"
            variant="ghost"
            height={46}
            onPress={() => setVisible(false)}
            accessibilityHint="Ferme sans changer l’affichage ; Navi pourra reproposer plus tard"
          />

          {/* A refusal is a decision the system needs, not just a dismissal — it
              is what stops the same proposal coming back. */}
          <Pressable
            onPress={() => answer('refused')}
            style={[s.tertiary, { minHeight: minTouchTarget }]}
            accessibilityRole="button"
            accessibilityLabel="Ne plus proposer d’adaptation"
          >
            <Text style={[s.tertiaryText, { color: colors.textMuted, fontSize: font(12) }]}>
              Ne plus proposer
            </Text>
          </Pressable>
        </GlassCard>
      </Animated.View>
    </View>
  );
}

function makeStyles(t) {
  const { fonts: f } = t;
  return StyleSheet.create({
    overlay: {
      ...StyleSheet.absoluteFillObject,
      justifyContent: 'flex-end',
      zIndex: 50,
    },
    sheetWrap: { padding: 14 },
    sheet: { paddingHorizontal: 24, paddingTop: 26, paddingBottom: 18 },
    orbRow: { alignItems: 'center', marginBottom: 14 },
    eyebrow: { textAlign: 'center', marginBottom: 8 },
    title: { textAlign: 'center', marginBottom: 10 },
    reason: { textAlign: 'center', fontFamily: f.regular, marginBottom: 16 },
    preview: {
      borderRadius: NaviRadii.lg,
      borderWidth: StyleSheet.hairlineWidth * 2,
      padding: 14,
      gap: 9,
      marginBottom: 18,
    },
    previewRow: { flexDirection: 'row', alignItems: 'center', gap: 9 },
    accept: { marginBottom: 4 },
    tertiary: { alignItems: 'center', justifyContent: 'center' },
    tertiaryText: { fontFamily: f.bold, textDecorationLine: 'underline' },
  });
}
