/**
 * NAVI — Action Narration Component
 *
 * Displays what Navi is doing with animated progress visualization.
 * The narration matters: "Navi remplit « Où allez-vous ? »" instead of just "3/6".
 */

import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useMemo, useRef } from 'react';
import { Animated, Platform, StyleSheet, Text, View } from 'react-native';
import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import { toneColor } from '@/constants/naviAgentStatus';

/**
 * Get icon for current action type
 */
function getActionIcon(actionType) {
  switch (actionType) {
    case 'type':
      return 'create-outline';
    case 'click':
      return 'hand-left-outline';
    case 'select':
    case 'openAndPick':
      return 'list-outline';
    case 'scroll':
    case 'scrollTo':
      return 'arrow-down-circle-outline';
    case 'navigate':
      return 'compass-outline';
    case 'submit':
      return 'checkmark-circle-outline';
    case 'wait':
      return 'time-outline';
    case 'ask':
      return 'help-circle-outline';
    default:
      return 'settings-outline';
  }
}

/**
 * NaviActionNarration Component
 *
 * @param {object} agentState - Current agent state with narration
 * @param {object} meta - Status metadata with icon and tone
 * @param {string} statusColor - Color for status indicators
 */
export default function NaviActionNarration({ agentState, meta, statusColor }) {
  const { tokens } = useNaviTheme();
  const s = useMemo(() => makeStyles(tokens), [tokens]);
  const { colors } = tokens;

  // Animated progress bar
  const progress = useRef(new Animated.Value(0)).current;
  const ratio =
    agentState?.stepBudget > 0
      ? Math.min(1, (agentState.steps || 0) / agentState.stepBudget)
      : 0;

  useEffect(() => {
    Animated.spring(progress, {
      toValue: ratio,
      friction: 9,
      tension: 50,
      useNativeDriver: false,
    }).start();
  }, [ratio, progress]);

  // Pulse animation for active state
  const pulseAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (agentState?.status === 'running') {
      const pulse = Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 1.15,
          duration: 800,
          useNativeDriver: true,
        }),
        Animated.timing(pulseAnim, {
          toValue: 1,
          duration: 800,
          useNativeDriver: true,
        }),
      ]);

      Animated.loop(pulse).start();
    } else {
      pulseAnim.setValue(1);
    }
  }, [agentState?.status, pulseAnim]);

  if (!agentState) return null;

  const showStepCounter =
    (agentState.status === 'running' || agentState.status === 'paused') &&
    typeof agentState.steps === 'number' &&
    agentState.stepBudget;

  const actionIcon = agentState.currentActionType
    ? getActionIcon(agentState.currentActionType)
    : meta?.icon || 'settings-outline';

  return (
    <View style={s.container}>
      {/* Status Row with Icon and Narration */}
      <View style={s.statusRow}>
        <Animated.View
          style={[
            s.iconContainer,
            { backgroundColor: statusColor + '15' },
            agentState.status === 'running' && {
              transform: [{ scale: pulseAnim }],
            },
          ]}
        >
          <Ionicons name={actionIcon} size={20} color={statusColor} />
        </Animated.View>

        <View style={s.textContainer}>
          {/* Main Narration */}
          <Text style={s.narration} numberOfLines={2}>
            {agentState.currentAction || agentState.message || 'Navi réfléchit…'}
          </Text>

          {/* Step Counter */}
          {showStepCounter && (
            <Text style={s.stepCounter}>
              Étape {agentState.steps} sur {agentState.stepBudget}
            </Text>
          )}
        </View>
      </View>

      {/* Animated Progress Bar */}
      {showStepCounter && (
        <View style={s.progressTrack}>
          <Animated.View
            style={[
              s.progressFill,
              {
                backgroundColor: statusColor,
                width: progress.interpolate({
                  inputRange: [0, 1],
                  outputRange: ['0%', '100%'],
                }),
              },
            ]}
          />
        </View>
      )}
    </View>
  );
}

function makeStyles(t) {
  const { colors: c, font } = t;
  return StyleSheet.create({
    container: {
      paddingHorizontal: 14,
      paddingVertical: 8,
    },
    statusRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 12,
    },
    iconContainer: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: 2,
    },
    textContainer: {
      flex: 1,
      gap: 4,
    },
    narration: {
      fontSize: font(15),
      fontWeight: '600',
      color: c.textPrimary,
      lineHeight: font(21),
    },
    stepCounter: {
      fontSize: font(13),
      fontWeight: '500',
      color: c.textMuted,
    },
    progressTrack: {
      height: 4,
      marginTop: 10,
      marginHorizontal: 4,
      borderRadius: 2,
      backgroundColor: c.surfaceAlt,
      overflow: 'hidden',
    },
    progressFill: {
      height: '100%',
      borderRadius: 2,
    },
  });
}
