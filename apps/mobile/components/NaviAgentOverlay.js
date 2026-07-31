/**
 * NAVI — what the browser agent is doing, always on screen while it runs.
 *
 * Three jobs, and none of them is decoration:
 *
 *   1. Narrate the current step in plain French, so the user can follow without
 *      decoding a log.
 *   2. Keep Stop / Pause / Reprendre reachable at every moment — an agent with
 *      no visible off switch is not an assistant.
 *   3. Present the pre-payment stop as the task finishing its part, not as an
 *      error. Almost every task Agent 5 can hand over is a purchase; arriving
 *      at checkout is success.
 */

import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';

const STATUS_COPY = {
  running: { icon: 'play-circle', tone: 'active', title: 'Navi travaille' },
  paused: { icon: 'pause-circle', tone: 'idle', title: 'En pause' },
  awaiting_user: { icon: 'hand-left', tone: 'success', title: 'À vous' },
  done: { icon: 'checkmark-circle', tone: 'success', title: 'Terminé' },
  stuck: { icon: 'alert-circle', tone: 'warn', title: 'Navi n’avance plus' },
  blocked: { icon: 'shield', tone: 'warn', title: 'Navi s’est arrêté' },
  refused: { icon: 'close-circle', tone: 'warn', title: 'Non démarré' },
  error: { icon: 'cloud-offline', tone: 'warn', title: 'Problème' },
  budget: { icon: 'flag', tone: 'idle', title: 'Limite atteinte' },
  stopped: { icon: 'stop-circle', tone: 'idle', title: 'Arrêté' },
};

const TONE_COLOR = {
  active: '#7B61FF',
  success: '#16A34A',
  warn: '#D97706',
  idle: '#71717A',
};

export default function NaviAgentOverlay({
  state,
  onStop,
  onPause,
  onResume,
  onDismiss,
}) {
  if (!state || state.status === 'idle') return null;

  const meta = STATUS_COPY[state.status] || STATUS_COPY.running;
  const color = TONE_COLOR[meta.tone] || TONE_COLOR.active;
  const isLive = state.status === 'running' || state.status === 'paused';
  const isTerminal = !isLive;

  return (
    <View
      style={styles.sheet}
      accessibilityRole="summary"
      accessibilityLiveRegion="polite"
    >
      <View style={styles.header}>
        <Ionicons name={meta.icon} size={22} color={color} />
        <Text style={[styles.title, { color }]}>{meta.title}</Text>
        {typeof state.steps === 'number' && state.stepBudget ? (
          <Text style={styles.steps}>
            {state.steps}/{state.stepBudget}
          </Text>
        ) : null}
      </View>

      <Text style={styles.message}>
        {state.message || 'Navi prépare la prochaine étape…'}
      </Text>

      {state.task?.targetSite ? (
        <Text style={styles.site}>{state.task.targetSite}</Text>
      ) : null}

      <View style={styles.actions}>
        {isLive ? (
          <>
            {state.status === 'paused' ? (
              <TouchableOpacity
                style={[styles.btn, styles.btnPrimary]}
                onPress={onResume}
                accessibilityRole="button"
                accessibilityLabel="Reprendre"
              >
                <Ionicons name="play" size={18} color="#FFFFFF" />
                <Text style={styles.btnPrimaryText}>Reprendre</Text>
              </TouchableOpacity>
            ) : (
              <TouchableOpacity
                style={[styles.btn, styles.btnSecondary]}
                onPress={onPause}
                accessibilityRole="button"
                accessibilityLabel="Mettre en pause"
              >
                <Ionicons name="pause" size={18} color="#1E1B4B" />
                <Text style={styles.btnSecondaryText}>Pause</Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity
              style={[styles.btn, styles.btnDanger]}
              onPress={onStop}
              accessibilityRole="button"
              accessibilityLabel="Arrêter et reprendre la main"
            >
              <Ionicons name="hand-left" size={18} color="#FFFFFF" />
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

const styles = StyleSheet.create({
  sheet: {
    position: 'absolute',
    left: 12,
    right: 12,
    bottom: 72,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E4E4E7',
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
    zIndex: 20,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  title: {
    flex: 1,
    fontSize: 16,
    fontWeight: '700',
  },
  steps: {
    fontSize: 12,
    color: '#A1A1AA',
    fontWeight: '600',
  },
  message: {
    fontSize: 14,
    lineHeight: 20,
    color: '#3F3F46',
    marginBottom: 6,
  },
  site: {
    fontSize: 12,
    color: '#71717A',
    marginBottom: 12,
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
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 12,
  },
  btnPrimary: {
    backgroundColor: '#7B61FF',
  },
  btnPrimaryText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 14,
  },
  btnSecondary: {
    backgroundColor: '#F4F4F5',
  },
  btnSecondaryText: {
    color: '#1E1B4B',
    fontWeight: '600',
    fontSize: 14,
  },
  btnDanger: {
    backgroundColor: '#DC2626',
  },
  btnDangerText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 14,
  },
});
