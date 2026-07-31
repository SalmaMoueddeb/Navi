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
import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';

import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import { isBusy, subscribeBusy } from '@/lib/naviBusy';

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
      duration: tokens.reduceMotion ? 0 : 260,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [visible, slide, tokens.reduceMotion]);

  if (!shouldOffer) return null;

  const { colors, minTouchTarget, font } = tokens;

  const answer = (decision) => {
    setVisible(false);
    respondToProposal(decision);
  };

  return (
    <Animated.View
      style={[
        s.wrap,
        {
          transform: [{ translateY: slide }],
          backgroundColor: colors.surface,
          borderColor: colors.cardBorder,
        },
      ]}
      accessibilityViewIsModal={false}
      accessibilityLiveRegion="polite"
    >
      <View style={s.header}>
        <Ionicons name="color-wand-outline" size={20} color={colors.primary} />
        <Text style={[s.title, { color: colors.textPrimary, fontSize: font(15) }]}>
          Navi peut adapter l’affichage
        </Text>
      </View>

      {!!proposal.reason && (
        <Text style={[s.reason, { color: colors.textSecondary, fontSize: font(13) }]}>
          {proposal.reason}
        </Text>
      )}

      {/* The preview: agreeing to a change you cannot see is a guess, not
          consent. Each row is rendered at the size it is proposing. */}
      <View style={[s.preview, { backgroundColor: colors.surfaceAlt, borderColor: colors.cardBorder }]}>
        {changes.map((change) => (
          <View key={change.token} style={s.previewRow}>
            <Ionicons name="checkmark-circle" size={16} color={colors.success} />
            <Text
              style={{
                color: colors.textPrimary,
                fontSize:
                  change.token === 'fontScale' && Number.isFinite(change.value)
                    ? Math.round(13 * change.value)
                    : font(13),
                flexShrink: 1,
              }}
            >
              {change.text}
            </Text>
          </View>
        ))}
      </View>

      <View style={s.actions}>
        <Pressable
          onPress={() => answer('accepted')}
          style={[s.primary, { backgroundColor: colors.primary, minHeight: minTouchTarget }]}
          accessibilityRole="button"
          accessibilityLabel="Accepter l’adaptation proposée"
        >
          <Text style={[s.primaryText, { color: colors.textOnPrimary, fontSize: font(14) }]}>
            Accepter
          </Text>
        </Pressable>

        <Pressable
          onPress={() => setVisible(false)}
          style={[s.secondary, { borderColor: colors.cardBorder, minHeight: minTouchTarget }]}
          accessibilityRole="button"
          accessibilityLabel="Ne pas adapter maintenant"
        >
          <Text style={[s.secondaryText, { color: colors.textSecondary, fontSize: font(14) }]}>
            Pas maintenant
          </Text>
        </Pressable>
      </View>

      {/* A refusal is a decision the system needs, not just a dismissal — it is
          what stops the same proposal coming back. */}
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
    </Animated.View>
  );
}

const s = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 12,
    right: 12,
    bottom: 90,
    borderRadius: 18,
    borderWidth: 1,
    padding: 16,
    gap: 10,
    zIndex: 50,
    shadowColor: '#000',
    shadowOpacity: 0.15,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
    elevation: 8,
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { fontWeight: '700', flexShrink: 1 },
  reason: { lineHeight: 19 },
  preview: { borderRadius: 12, borderWidth: 1, padding: 12, gap: 8 },
  previewRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  actions: { flexDirection: 'row', gap: 10, marginTop: 2 },
  primary: { flex: 1, borderRadius: 999, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  primaryText: { fontWeight: '700' },
  secondary: {
    flex: 1,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  secondaryText: { fontWeight: '600' },
  tertiary: { alignItems: 'center', justifyContent: 'center' },
  tertiaryText: { fontWeight: '600', textDecorationLine: 'underline' },
});
