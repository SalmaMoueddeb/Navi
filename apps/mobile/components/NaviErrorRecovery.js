/**
 * NAVI — Error Recovery UI Component
 *
 * Provides contextual error recovery options with clear narration.
 * Replaces generic error messages with actionable guidance.
 */

import { Ionicons } from '@expo/vector-icons';
import React, { useMemo } from 'react';
import {
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import { NaviFonts, NaviType } from '@/constants/naviFonts';
import { NaviRadii } from '@/constants/naviDesignSystem';
import NaviScreenBackground from './ui/NaviScreenBackground';

/**
 * Error classification and recovery strategies
 */
const ERROR_STRATEGIES = {
  http_403: {
    icon: 'shield-outline',
    title: 'Site protege contre les robots',
    description:
      'Ce site detecte les acces automatises et les bloque. Vous pouvez continuer manuellement.',
    actions: [
      { id: 'manual', label: 'Continuer moi-meme', icon: 'hand-left', primary: true },
      { id: 'home', label: "Retour a l'accueil", icon: 'home' },
    ],
  },
  http_404: {
    icon: 'search-outline',
    title: 'Page introuvable',
    description: "Cette page n'existe pas ou a ete deplacee.",
    actions: [
      { id: 'back', label: 'Retour', icon: 'arrow-back', primary: true },
      { id: 'home', label: 'Accueil', icon: 'home' },
    ],
  },
  http_500: {
    icon: 'warning-outline',
    title: 'Erreur du serveur',
    description: 'Le site rencontre un probleme technique. Reessayez dans quelques instants.',
    actions: [
      { id: 'retry', label: 'Reessayer', icon: 'refresh', primary: true },
      { id: 'home', label: 'Accueil', icon: 'home' },
    ],
  },
  network: {
    icon: 'cloud-offline-outline',
    title: 'Pas de connexion',
    description: 'Verifiez votre connexion internet et reessayez.',
    actions: [
      { id: 'retry', label: 'Reessayer', icon: 'refresh', primary: true },
      { id: 'home', label: 'Accueil', icon: 'home' },
    ],
  },
  generic: {
    icon: 'alert-circle-outline',
    title: 'Impossible de charger',
    description: "Une erreur est survenue. Reessayez ou revenez a l'accueil.",
    actions: [
      { id: 'retry', label: 'Reessayer', icon: 'refresh', primary: true },
      { id: 'back', label: 'Retour', icon: 'arrow-back' },
      { id: 'home', label: 'Accueil', icon: 'home' },
    ],
  },
};

/**
 * Get error strategy based on error info
 */
function getErrorStrategy(errorInfo) {
  if (!errorInfo) return ERROR_STRATEGIES.generic;

  if (errorInfo.type === 'http') {
    if (errorInfo.code === 403) return ERROR_STRATEGIES.http_403;
    if (errorInfo.code === 404) return ERROR_STRATEGIES.http_404;
    if (errorInfo.code >= 500) return ERROR_STRATEGIES.http_500;
  }

  if (errorInfo.type === 'error') {
    return ERROR_STRATEGIES.network;
  }

  return ERROR_STRATEGIES.generic;
}

/** Compact actions for the banner that sits over a still-mounted WebView. */
const BANNER_ACTIONS = {
  http_403: [
    { id: 'retry', label: 'Réessayer', icon: 'refresh', primary: true },
    { id: 'manual', label: 'Continuer sans Navi', icon: 'hand-left' },
    { id: 'dismiss', label: 'Masquer', icon: 'close' },
  ],
  http_404: [
    { id: 'back', label: 'Retour', icon: 'arrow-back', primary: true },
    { id: 'dismiss', label: 'Masquer', icon: 'close' },
  ],
  http_500: [
    { id: 'retry', label: 'Réessayer', icon: 'refresh', primary: true },
    { id: 'dismiss', label: 'Masquer', icon: 'close' },
  ],
  network: [
    { id: 'retry', label: 'Réessayer', icon: 'refresh', primary: true },
    { id: 'dismiss', label: 'Masquer', icon: 'close' },
  ],
  generic: [
    { id: 'retry', label: 'Réessayer', icon: 'refresh', primary: true },
    { id: 'dismiss', label: 'Masquer', icon: 'close' },
  ],
};

/**
 * NaviErrorRecovery Component
 *
 * @param {object} errorInfo - Error information { type, code, description, botBlocked }
 * @param {function} onAction - Callback for action buttons (actionId) => void
 * @param {boolean} canGoBack - Whether back navigation is possible
 * @param {'full'|'banner'} variant - Full-screen (legacy) or thin overlay over live WebView
 */
export default function NaviErrorRecovery({
  errorInfo,
  onAction,
  canGoBack = false,
  variant = 'full',
}) {
  const { tokens } = useNaviTheme();
  const s = useMemo(() => makeStyles(tokens), [tokens]);
  const { colors } = tokens;

  const strategy = useMemo(() => getErrorStrategy(errorInfo), [errorInfo]);
  const strategyKey = useMemo(() => {
    if (!errorInfo) return 'generic';
    if (errorInfo.type === 'http') {
      if (errorInfo.code === 403) return 'http_403';
      if (errorInfo.code === 404) return 'http_404';
      if (errorInfo.code >= 500) return 'http_500';
    }
    if (errorInfo.type === 'error') return 'network';
    return 'generic';
  }, [errorInfo]);

  const actionSource =
    variant === 'banner' ? BANNER_ACTIONS[strategyKey] || BANNER_ACTIONS.generic : strategy.actions;

  const availableActions = useMemo(() => {
    return actionSource.filter((action) => {
      if (action.id === 'back' && !canGoBack) return false;
      return true;
    });
  }, [actionSource, canGoBack]);

  if (variant === 'banner') {
    return (
      <View style={s.banner} accessibilityRole="alert">
        <View style={s.bannerRow}>
          <Ionicons name={strategy.icon} size={18} color={colors.error} />
          <Text style={s.bannerTitle} numberOfLines={2}>
            {errorInfo?.description || strategy.title}
          </Text>
          {errorInfo?.code ? (
            <Text style={s.bannerCode}>{errorInfo.code}</Text>
          ) : null}
        </View>
        <View style={s.bannerActions}>
          {availableActions.map((action) => (
            <TouchableOpacity
              key={action.id}
              style={[
                s.bannerBtn,
                action.primary ? s.bannerBtnPrimary : s.bannerBtnSecondary,
              ]}
              onPress={() => onAction?.(action.id)}
              accessibilityRole="button"
              accessibilityLabel={action.label}
            >
              <Ionicons
                name={action.icon}
                size={14}
                color={action.primary ? colors.textOnPrimary : colors.textPrimary}
              />
              <Text
                style={
                  action.primary ? s.bannerBtnPrimaryText : s.bannerBtnSecondaryText
                }
                numberOfLines={1}
              >
                {action.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>
    );
  }

  return (
    <View style={s.container}>
      {/* The full-screen variant owns its own ground — it replaces a screen
          rather than floating over one, so nothing else is drawing it. */}
      <NaviScreenBackground />
      <View style={s.content}>
        <View style={s.iconContainer}>
          <Ionicons name={strategy.icon} size={48} color={colors.error} />
        </View>

        <Text style={s.title}>{strategy.title}</Text>
        <Text style={s.description}>{strategy.description}</Text>

        {errorInfo?.description &&
          errorInfo.description !== strategy.description && (
            <Text style={s.technicalDetail}>{errorInfo.description}</Text>
          )}

        <View style={s.actions}>
          {availableActions.map((action) => (
            <TouchableOpacity
              key={action.id}
              style={[
                s.actionButton,
                action.primary ? s.actionButtonPrimary : s.actionButtonSecondary,
              ]}
              onPress={() => onAction?.(action.id)}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel={action.label}
            >
              <Ionicons
                name={action.icon}
                size={20}
                color={action.primary ? colors.textOnPrimary : colors.textPrimary}
              />
              <Text
                style={
                  action.primary ? s.actionButtonPrimaryText : s.actionButtonSecondaryText
                }
              >
                {action.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {errorInfo?.code && (
          <Text style={s.errorCode} accessibilityLabel={`Code d'erreur ${errorInfo.code}`}>
            Code: {errorInfo.code}
          </Text>
        )}
      </View>
    </View>
  );
}

/**
 * Two shapes, one visual language.
 *
 * `banner` sits between the address bar and a live page, so it is glass over
 * content — the same material as the address bar directly above it, floating
 * rather than a full-width strip.
 *
 * The full-screen variant is the ambient ground with the message centred on it.
 * Error codes and technical detail stay monospace throughout: they are strings
 * to be copied or read back, not sentences.
 */
function makeStyles(t) {
  const { colors: c, surfaces: sf, font, minTouchTarget: tap } = t;
  const mono = Platform.OS === 'ios' ? 'Menlo' : 'monospace';

  return StyleSheet.create({
    banner: {
      backgroundColor: sf.glassStrong,
      borderRadius: 22,
      borderWidth: StyleSheet.hairlineWidth * 2,
      borderColor: c.error,
      marginHorizontal: 14,
      marginBottom: 8,
      paddingHorizontal: 14,
      paddingVertical: 12,
      gap: 10,
      zIndex: 20,
      shadowColor: sf.shadow,
      shadowOpacity: 0.3,
      shadowRadius: 18,
      shadowOffset: { width: 0, height: 8 },
      elevation: 6,
    },
    bannerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    bannerTitle: {
      flex: 1,
      fontFamily: NaviFonts.bold,
      fontSize: font(13),
      color: c.textPrimary,
    },
    bannerCode: {
      fontSize: font(11),
      color: c.textMuted,
      fontFamily: mono,
    },
    bannerActions: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    bannerBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 15,
      paddingVertical: 8,
      borderRadius: NaviRadii.pill,
      minHeight: Math.min(tap, 40),
    },
    bannerBtnPrimary: {
      backgroundColor: c.primary,
    },
    bannerBtnSecondary: {
      backgroundColor: sf.glassSoft,
      borderWidth: StyleSheet.hairlineWidth * 2,
      borderColor: sf.glassSoftBorder,
    },
    bannerBtnPrimaryText: {
      color: c.textOnPrimary,
      fontSize: font(12),
      fontFamily: NaviFonts.bold,
    },
    bannerBtnSecondaryText: {
      color: c.textPrimary,
      fontSize: font(12),
      fontFamily: NaviFonts.semibold,
    },

    container: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
      padding: 26,
    },
    content: {
      width: '100%',
      maxWidth: 400,
      alignItems: 'center',
    },
    iconContainer: {
      width: 96,
      height: 96,
      borderRadius: 48,
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: 24,
      backgroundColor: sf.glass,
      borderWidth: StyleSheet.hairlineWidth * 2,
      borderColor: sf.glassBorder,
    },
    title: {
      ...NaviType.displayLg,
      fontSize: font(24),
      lineHeight: font(28),
      color: c.textPrimary,
      textAlign: 'center',
      marginBottom: 12,
    },
    description: {
      fontFamily: NaviFonts.regular,
      fontSize: font(15),
      color: c.textSecondary,
      textAlign: 'center',
      lineHeight: font(23),
      marginBottom: 16,
    },
    technicalDetail: {
      fontSize: font(13),
      color: c.textMuted,
      textAlign: 'center',
      marginBottom: 16,
      paddingHorizontal: 16,
      paddingVertical: 10,
      backgroundColor: sf.glassSoft,
      borderRadius: NaviRadii.md,
      overflow: 'hidden',
      fontFamily: mono,
    },
    actions: {
      width: '100%',
      gap: 10,
      marginTop: 8,
    },
    actionButton: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 10,
      minHeight: Math.max(tap, 56),
      paddingHorizontal: 24,
      borderRadius: NaviRadii.pill,
    },
    actionButtonPrimary: {
      backgroundColor: c.primary,
      shadowColor: sf.shadow,
      shadowOpacity: 0.4,
      shadowRadius: 18,
      shadowOffset: { width: 0, height: 12 },
      elevation: 4,
    },
    actionButtonPrimaryText: {
      color: c.textOnPrimary,
      fontSize: font(16),
      fontFamily: NaviFonts.bold,
    },
    actionButtonSecondary: {
      backgroundColor: sf.glass,
      borderWidth: StyleSheet.hairlineWidth * 2,
      borderColor: sf.glassStrongBorder,
    },
    actionButtonSecondaryText: {
      color: c.textSecondary,
      fontSize: font(16),
      fontFamily: NaviFonts.bold,
    },
    errorCode: {
      fontSize: font(12),
      color: c.textMuted,
      marginTop: 24,
      fontFamily: mono,
    },
  });
}
