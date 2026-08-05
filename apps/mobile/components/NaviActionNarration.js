/**
 * NAVI — Action Narration Component
 *
 * Displays what Navi is doing with animated progress visualization.
 * The narration matters: "Navi remplit « Où allez-vous ? »" instead of just "3/6".
 */

import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import React, { useEffect, useMemo, useRef } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import { NaviFonts, NaviType } from '@/constants/naviFonts';
import NaviOrb from './ui/NaviOrb';

/** Above this many steps the segment row is bucketed rather than one-per-step. */
const SEGMENT_CAP = 8;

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

  const running = agentState.status === 'running';

  /**
   * The design draws progress as discrete segments rather than one sliding
   * bar — you can see how many moves are left, not just roughly how far along
   * Navi is. Budgets bigger than SEGMENT_CAP are bucketed into that many
   * segments so the row never turns into a row of slivers.
   */
  const segmentCount = showStepCounter ? Math.min(agentState.stepBudget, SEGMENT_CAP) : 0;
  const segmentsFilled = Math.round(ratio * segmentCount);

  return (
    <View style={s.container}>
      <View style={s.statusRow}>
        {/* The orb while Navi is actually working; the specific action icon
            whenever it is paused, asking or finished — those states need to be
            distinguishable from each other, and one orb cannot do that. */}
        {running ? (
          <NaviOrb size={34} mode="thinking" />
        ) : (
          <Animated.View style={[s.iconContainer, { backgroundColor: tokens.surfaces.glassSoft }]}>
            <Ionicons name={actionIcon} size={19} color={statusColor} />
          </Animated.View>
        )}

        <View style={s.textContainer}>
          <Text style={s.narration} numberOfLines={2}>
            {agentState.currentAction || agentState.message || 'Navi réfléchit…'}
          </Text>

          {showStepCounter && (
            <View style={s.segments}>
              {Array.from({ length: segmentCount }).map((_, i) =>
                i < segmentsFilled ? (
                  <LinearGradient
                    key={i}
                    colors={tokens.gradients.action}
                    locations={tokens.gradients.actionLocations}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 0 }}
                    style={s.segment}
                  />
                ) : (
                  <View key={i} style={[s.segment, { backgroundColor: tokens.surfaces.barIdle }]} />
                )
              )}
            </View>
          )}
        </View>

        {showStepCounter && (
          <Text style={s.stepCounter}>
            {agentState.steps} / {agentState.stepBudget}
          </Text>
        )}
      </View>
    </View>
  );
}

function makeStyles(t) {
  const { colors: c, font } = t;
  return StyleSheet.create({
    container: {
      paddingHorizontal: 14,
      paddingVertical: 10,
    },
    statusRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
    },
    iconContainer: {
      width: 34,
      height: 34,
      borderRadius: 17,
      alignItems: 'center',
      justifyContent: 'center',
    },
    textContainer: {
      flex: 1,
      minWidth: 0,
      gap: 7,
    },
    narration: {
      fontFamily: NaviFonts.bold,
      fontSize: font(13),
      color: c.textPrimary,
      lineHeight: font(17),
    },
    segments: {
      flexDirection: 'row',
      gap: 4,
    },
    segment: {
      flex: 1,
      height: 3,
      borderRadius: 999,
    },
    stepCounter: {
      ...NaviType.eyebrow,
      color: c.accent,
    },
  });
}
