/**
 * NAVI — compact status bar while the browser agent runs.
 *
 * Jobs:
 *   1. Narrate the current step in plain French.
 *   2. Keep Pause / Stop / Reprendre reachable.
 *   3. Present the pre-payment stop as success, not an error.
 *
 * Answers live in `NaviChatDock` only. A second composer here stacked on top of
 * the dock and forced two modals whenever the agent asked a question.
 *
 * WHY `awaitingUser` AND NOT `status === 'awaiting_user'`. That status is also
 * set by the pre-payment stop, where the agent is not waiting for words — it is
 * finished, and the remaining step is the user's on the page itself.
 */

import { Ionicons } from '@expo/vector-icons';
import React, { useMemo } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';

import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import { STATUS_COPY, toneColor } from '@/constants/naviAgentStatus';

/** Space reserved above the chat dock / tab bar when the dock is open. */
export const AGENT_OVERLAY_DOCK_CLEARANCE = 280;

export default function NaviAgentOverlay({
  state,
  onStop,
  onPause,
  onResume,
  onDismiss,
  /** When true, sit above the open chat dock instead of the tab bar. */
  dockOpen = false,
}) {
  const { tokens } = useNaviTheme();
  const styles = useMemo(() => makeStyles(tokens), [tokens]);

  if (!state || state.status === 'idle') return null;

  const meta = STATUS_COPY[state.status] || STATUS_COPY.running;
  const color = toneColor(meta.tone, tokens.colors);
  const awaitingAnswer = !!state.awaitingUser;
  const isLive = state.status === 'running' || state.status === 'paused' || awaitingAnswer;
  const isTerminal = !isLive;
  // Dock is forced open while the agent waits for words — lift the status bar.
  const bottom = dockOpen || awaitingAnswer ? AGENT_OVERLAY_DOCK_CLEARANCE : 72;

  return (
    <View
      style={[styles.sheet, { bottom }]}
      accessibilityRole="summary"
      accessibilityLiveRegion="polite"
    >
      <View style={styles.header}>
        <Ionicons name={meta.icon} size={20} color={color} />
        <Text style={[styles.title, { color }]}>{meta.title}</Text>
        {typeof state.steps === 'number' && state.stepBudget ? (
          <Text style={styles.steps}>
            {state.steps}/{state.stepBudget}
          </Text>
        ) : null}
      </View>

      <Text style={styles.message} numberOfLines={3}>
        {state.message || 'Navi prépare la prochaine étape…'}
      </Text>

      {state.task?.targetSite ? (
        <Text style={styles.site} numberOfLines={1}>
          {state.task.targetSite}
        </Text>
      ) : null}

      {awaitingAnswer ? (
        <Text style={styles.hint}>
          Répondez dans la conversation ci-dessous.
        </Text>
      ) : null}

      <View style={styles.actions}>
        {awaitingAnswer ? (
          <TouchableOpacity
            style={[styles.btn, styles.btnSecondary]}
            onPress={onStop}
            accessibilityRole="button"
            accessibilityLabel="Continuer moi-même"
            accessibilityHint="Navi arrête et vous laisse la page"
          >
            <Ionicons name="hand-left" size={18} color={tokens.colors.textPrimary} />
            <Text style={styles.btnSecondaryText}>Continuer moi-même</Text>
          </TouchableOpacity>
        ) : isLive ? (
          <>
            {state.status === 'paused' ? (
              <TouchableOpacity
                style={[styles.btn, styles.btnPrimary]}
                onPress={onResume}
                accessibilityRole="button"
                accessibilityLabel="Reprendre"
              >
                <Ionicons name="play" size={18} color={tokens.colors.textOnPrimary} />
                <Text style={styles.btnPrimaryText}>Reprendre</Text>
              </TouchableOpacity>
            ) : (
              <TouchableOpacity
                style={[styles.btn, styles.btnSecondary]}
                onPress={onPause}
                accessibilityRole="button"
                accessibilityLabel="Mettre en pause"
              >
                <Ionicons name="pause" size={18} color={tokens.colors.textPrimary} />
                <Text style={styles.btnSecondaryText}>Pause</Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity
              style={[styles.btn, styles.btnDanger]}
              onPress={onStop}
              accessibilityRole="button"
              accessibilityLabel="Arrêter et reprendre la main"
            >
              <Ionicons name="hand-left" size={18} color={tokens.colors.textOnPrimary} />
              <Text style={styles.btnDangerText}>Reprendre la main</Text>
            </TouchableOpacity>
          </>
        ) : null}

        {isTerminal && onDismiss ? (
          <TouchableOpacity
            style={[styles.btn, styles.btnSecondary]}
            onPress={onDismiss}
            accessibilityRole="button"
            accessibilityLabel="Fermer"
          >
            <Text style={styles.btnSecondaryText}>
              {state.status === 'awaiting_user' ? 'Continuer moi-même' : 'Fermer'}
            </Text>
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  );
}

function makeStyles(t) {
  const { colors: c, font, minTouchTarget: tap } = t;
  return StyleSheet.create({
    sheet: {
      position: 'absolute',
      left: 12,
      right: 12,
      backgroundColor: c.surface,
      borderRadius: 14,
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderWidth: 1,
      borderColor: c.cardBorder,
      shadowColor: '#000',
      shadowOpacity: 0.12,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 3 },
      elevation: 6,
      zIndex: 20,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginBottom: 4,
    },
    title: {
      flex: 1,
      fontSize: font(15),
      fontWeight: '700',
    },
    steps: {
      fontSize: font(12),
      color: c.textMuted,
      fontWeight: '600',
    },
    message: {
      fontSize: font(13),
      lineHeight: font(18),
      color: c.textSecondary,
      marginBottom: 2,
    },
    site: {
      fontSize: font(11),
      color: c.textMuted,
      marginBottom: 6,
    },
    hint: {
      fontSize: font(12),
      color: c.primary,
      fontWeight: '600',
      marginBottom: 8,
    },
    actions: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    btn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      minHeight: tap,
      paddingHorizontal: 14,
      borderRadius: 12,
    },
    btnPrimary: {
      backgroundColor: c.primary,
    },
    btnPrimaryText: {
      color: c.textOnPrimary,
      fontWeight: '700',
      fontSize: font(14),
    },
    btnSecondary: {
      backgroundColor: c.surfaceAlt,
    },
    btnSecondaryText: {
      color: c.textPrimary,
      fontWeight: '600',
      fontSize: font(14),
    },
    btnDanger: {
      backgroundColor: c.error,
    },
    btnDangerText: {
      color: c.textOnPrimary,
      fontWeight: '700',
      fontSize: font(14),
    },
  });
}
