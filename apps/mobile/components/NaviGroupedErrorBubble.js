/**
 * NAVI - Grouped Error Bubble
 *
 * Displays collapsed/expanded view of multiple similar errors.
 * Prevents UI clutter from stacked error messages.
 */

import { Ionicons } from '@expo/vector-icons';
import React, { useMemo, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import { buildNaviType } from '@/constants/naviFonts';
import { expandGroupedError } from '@/services/calculations/errorGrouping';

/**
 * Get icon for error type
 */
function getErrorIcon(errorType) {
  switch (errorType) {
    case 'blocked':
      return 'ban-outline';
    case 'not_found':
      return 'search-outline';
    case 'timeout':
      return 'time-outline';
    case 'stuck':
      return 'alert-circle-outline';
    case 'server_error':
      return 'server-outline';
    default:
      return 'warning-outline';
  }
}

/**
 * NaviGroupedErrorBubble Component
 *
 * @param {object} message - Grouped error message
 * @param {function} onExpand - Optional callback when expanded
 */
export default function NaviGroupedErrorBubble({ message, onExpand }) {
  const { tokens } = useNaviTheme();
  const s = useMemo(() => makeStyles(tokens), [tokens]);
  const { colors } = tokens;

  const [expanded, setExpanded] = useState(false);

  if (!message || !message.grouped) return null;

  const count = message.groupCount || 1;
  const errorType = message.groupType || 'unknown';
  const icon = getErrorIcon(errorType);
  const individualErrors = expandGroupedError(message);

  const handleToggle = () => {
    const newExpanded = !expanded;
    setExpanded(newExpanded);
    if (newExpanded && onExpand) {
      onExpand(individualErrors);
    }
  };

  return (
    <View style={s.container}>
      {/* Collapsed Summary */}
      <TouchableOpacity
        style={[s.summary, expanded && s.summaryExpanded]}
        onPress={handleToggle}
        activeOpacity={0.7}
        accessibilityRole="button"
        accessibilityLabel={
          expanded
            ? 'Reduire les erreurs groupees'
            : `Voir ${count} erreurs similaires`
        }
        accessibilityState={{ expanded }}
      >
        <View style={[s.iconContainer, { backgroundColor: colors.error + '15' }]}>
          <Ionicons name={icon} size={20} color={colors.error} />
        </View>

        <View style={s.summaryText}>
          <Text style={s.count}>{count} erreurs similaires</Text>
          <Text style={s.preview} numberOfLines={expanded ? undefined : 2}>
            {message.text}
          </Text>
        </View>

        <Ionicons
          name={expanded ? 'chevron-up' : 'chevron-down'}
          size={20}
          color={colors.textMuted}
        />
      </TouchableOpacity>

      {/* Expanded Details */}
      {expanded && (
        <View style={s.details}>
          {individualErrors.map((error, index) => (
            <View key={index} style={s.errorItem}>
              <View style={s.errorBullet}>
                <View style={[s.bullet, { backgroundColor: colors.error }]} />
              </View>
              <Text style={s.errorText}>{error.text}</Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

/**
 * Shaped like one of Navi's own message bubbles — same 26pt radius with the 8pt
 * corner on Navi's side, same frosted glass — because that is what it is: Navi
 * reporting a problem, in the run of the conversation. The only difference is
 * the error-tinted border, which is a hint and not the message; the count and
 * the icon carry that.
 */
function makeStyles(t) {
  const { colors: c, surfaces: sf, font, fonts: f } = t;
  const naviType = buildNaviType(f);
  return StyleSheet.create({
    container: {
      backgroundColor: sf.glass,
      borderRadius: 26,
      borderBottomLeftRadius: 8,
      borderWidth: StyleSheet.hairlineWidth * 2,
      borderColor: c.error,
      marginVertical: 4,
      overflow: 'hidden',
    },
    summary: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingVertical: 14,
      gap: 12,
    },
    summaryExpanded: {
      borderBottomWidth: StyleSheet.hairlineWidth * 2,
      borderBottomColor: sf.hairline,
    },
    iconContainer: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.listeningBg,
    },
    summaryText: {
      flex: 1,
      gap: 4,
    },
    count: {
      ...naviType.eyebrow,
      color: c.error,
    },
    preview: {
      fontFamily: f.semibold,
      fontSize: font(14),
      color: c.textPrimary,
      lineHeight: font(20),
    },
    details: {
      paddingHorizontal: 16,
      paddingVertical: 10,
      gap: 8,
    },
    errorItem: {
      flexDirection: 'row',
      gap: 10,
      paddingVertical: 4,
    },
    errorBullet: {
      paddingTop: 6,
    },
    bullet: {
      width: 6,
      height: 6,
      borderRadius: 3,
    },
    errorText: {
      flex: 1,
      fontFamily: f.regular,
      fontSize: font(13),
      color: c.textSecondary,
      lineHeight: font(19),
    },
  });
}
