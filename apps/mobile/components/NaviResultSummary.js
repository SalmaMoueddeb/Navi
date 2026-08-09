/**
 * NAVI - Result Summary Card
 *
 * Displays a sample of search results after agent completes a task.
 * Uses result_sample from getPageContext() to show what was found.
 */

import { Ionicons } from '@expo/vector-icons';
import React, { useMemo, useState } from 'react';
import {
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import { buildNaviType } from '@/constants/naviFonts';
import { NaviRadii } from '@/constants/naviDesignSystem';

/**
 * NaviResultSummary Component
 *
 * @param {Array} results - Array of result strings from result_sample
 * @param {string} taskDescription - What was searched for
 * @param {string} site - Site where results were found
 * @param {function} onClose - Callback when card is dismissed
 * @param {function} onAction - Callback for action buttons (actionId) => void
 */
export default function NaviResultSummary({
  results = [],
  taskDescription = '',
  site = '',
  onClose,
  onAction,
}) {
  const { tokens } = useNaviTheme();
  const s = useMemo(() => makeStyles(tokens), [tokens]);
  const { colors } = tokens;

  const [expanded, setExpanded] = useState(false);

  if (!results || results.length === 0) return null;

  const displayResults = expanded ? results : results.slice(0, 3);
  const hasMore = results.length > 3;

  return (
    <View style={s.card}>
      {/* Header */}
      <View style={s.header}>
        <View style={[s.iconContainer, { backgroundColor: colors.success + '15' }]}>
          <Ionicons name="checkmark-circle" size={24} color={colors.success} />
        </View>
        <View style={s.headerText}>
          <Text style={s.title}>Resultats trouves</Text>
          {taskDescription && (
            <Text style={s.subtitle} numberOfLines={1}>
              {taskDescription}
            </Text>
          )}
        </View>
        <TouchableOpacity
          onPress={onClose}
          style={s.closeBtn}
          accessibilityRole="button"
          accessibilityLabel="Fermer"
        >
          <Ionicons name="close" size={20} color={colors.textMuted} />
        </TouchableOpacity>
      </View>

      {/* Results List */}
      <ScrollView style={s.resultsList} showsVerticalScrollIndicator={false}>
        {displayResults.map((result, index) => (
          <View key={index} style={s.resultItem}>
            <View style={s.resultBullet}>
              <View style={[s.bullet, { backgroundColor: colors.primary }]} />
            </View>
            <Text style={s.resultText} numberOfLines={expanded ? undefined : 2}>
              {result}
            </Text>
          </View>
        ))}

        {hasMore && !expanded && (
          <TouchableOpacity
            style={s.expandBtn}
            onPress={() => setExpanded(true)}
            accessibilityRole="button"
            accessibilityLabel={`Voir ${results.length - 3} resultats supplementaires`}
          >
            <Text style={s.expandText}>
              Voir {results.length - 3} de plus
            </Text>
            <Ionicons name="chevron-down" size={16} color={colors.primary} />
          </TouchableOpacity>
        )}
      </ScrollView>

      {/* Actions */}
      <View style={s.actions}>
        <TouchableOpacity
          style={[s.actionBtn, s.actionBtnPrimary]}
          onPress={() => onAction?.('continue')}
          accessibilityRole="button"
          accessibilityLabel="Filtrer ou affiner"
        >
          <Ionicons name="options-outline" size={18} color={colors.textOnPrimary} />
          <Text style={s.actionBtnPrimaryText}>Filtrer</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[s.actionBtn, s.actionBtnSecondary]}
          onPress={() => onAction?.('new_search')}
          accessibilityRole="button"
          accessibilityLabel="Nouvelle recherche"
        >
          <Ionicons name="search-outline" size={18} color={colors.primary} />
          <Text style={s.actionBtnSecondaryText}>Autre recherche</Text>
        </TouchableOpacity>
      </View>

      {/* Site Badge */}
      {site && (
        <View style={s.siteBadge}>
          <Ionicons name="globe-outline" size={12} color={colors.textMuted} />
          <Text style={s.siteText}>{site}</Text>
        </View>
      )}
    </View>
  );
}

/**
 * What Navi came back with after driving a page — the design's "result" card:
 * frosted glass at 30pt, an eyebrow instead of a heavy title bar, and the site
 * it acted on kept in monospace so a URL never reads as prose.
 */
function makeStyles(t) {
  const { colors: c, surfaces: sf, font, minTouchTarget: tap, fonts: f } = t;
  const naviType = buildNaviType(f);
  return StyleSheet.create({
    card: {
      backgroundColor: sf.glass,
      borderRadius: 30,
      borderWidth: StyleSheet.hairlineWidth * 2,
      borderColor: sf.glassBorder,
      marginHorizontal: 14,
      marginVertical: 8,
      overflow: 'hidden',
      shadowColor: sf.shadow,
      shadowOpacity: 0.24,
      shadowRadius: 20,
      shadowOffset: { width: 0, height: 10 },
      elevation: 3,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      padding: 16,
      gap: 12,
      borderBottomWidth: StyleSheet.hairlineWidth * 2,
      borderBottomColor: sf.hairline,
    },
    iconContainer: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: sf.glassSoft,
    },
    headerText: {
      flex: 1,
      gap: 3,
    },
    title: {
      ...naviType.displaySm,
      fontSize: font(16),
      color: c.textPrimary,
    },
    subtitle: {
      fontFamily: f.semibold,
      fontSize: font(11.5),
      color: c.textMuted,
    },
    closeBtn: {
      width: 32,
      height: 32,
      alignItems: 'center',
      justifyContent: 'center',
    },
    resultsList: {
      maxHeight: 200,
      paddingVertical: 8,
    },
    resultItem: {
      flexDirection: 'row',
      paddingHorizontal: 16,
      paddingVertical: 8,
      gap: 10,
    },
    resultBullet: {
      paddingTop: 6,
    },
    bullet: {
      width: 6,
      height: 6,
      borderRadius: 3,
    },
    resultText: {
      flex: 1,
      fontFamily: f.regular,
      fontSize: font(14),
      color: c.textPrimary,
      lineHeight: font(20),
    },
    expandBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      paddingVertical: 10,
      marginHorizontal: 16,
      marginTop: 4,
    },
    expandText: {
      fontFamily: f.bold,
      fontSize: font(13.5),
      color: c.accent,
    },
    actions: {
      flexDirection: 'row',
      gap: 8,
      padding: 16,
      borderTopWidth: StyleSheet.hairlineWidth * 2,
      borderTopColor: sf.hairline,
    },
    actionBtn: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      minHeight: Math.max(tap, 46),
      borderRadius: NaviRadii.pill,
    },
    actionBtnPrimary: {
      backgroundColor: c.primary,
    },
    actionBtnPrimaryText: {
      color: c.textOnPrimary,
      fontSize: font(13.5),
      fontFamily: f.bold,
    },
    actionBtnSecondary: {
      backgroundColor: sf.glassSoft,
      borderWidth: StyleSheet.hairlineWidth * 2,
      borderColor: sf.glassStrongBorder,
    },
    actionBtnSecondaryText: {
      color: c.textSecondary,
      fontSize: font(13.5),
      fontFamily: f.bold,
    },
    siteBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 16,
      paddingBottom: 12,
    },
    siteText: {
      fontSize: font(11),
      color: c.textMuted,
      // Deliberately NOT Manrope: a URL read as prose invites misreading where
      // it matters most — this is the site Navi just acted on.
      fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    },
  });
}
