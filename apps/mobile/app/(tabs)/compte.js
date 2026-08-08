import { NaviRadii, NaviShadows, NaviShadowsDark } from '@/constants/naviDesignSystem';
import GlassCard from '@/components/ui/GlassCard';
import NaviScreenBackground from '@/components/ui/NaviScreenBackground';
import { NAVI_TAB_BAR_SPACE } from '@/components/ui/NaviTabBar';
import VoiceSettingsPanel from '@/components/VoiceSettingsPanel';
import { buildNaviType } from '@/constants/naviFonts';
import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import { useTranslate } from '@/hooks/useTranslate';
import { supabase } from '@/lib/supabase';
import {
  CAP_LABELS,
  DEFAULT_VALUES,
  PRESETS,
  previewAdaptation,
  syncPayloadFromValues,
} from '@/services/capabilityLab';
import { enqueueSync } from '@/services/naviSyncClient';
import { requestMiniGamesReplay } from '@/services/naviMiniGamesReplay';
import { getSharedNaviUserStateAgent } from '@/services/NaviUserStateAgent';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';

/**
 * ACCOUNT — in the design, the profile IS the settings screen.
 *
 * The spec's ordering is deliberate and is kept here: who you are, then what
 * Navi has worked out about you, then the controls that let you overrule it.
 * Putting "as I understand it" above the switches is the whole argument of the
 * screen — the adaptations are shown as claims the user can inspect and undo,
 * not as a fait accompli buried under a preferences list.
 *
 * WHAT IS SHOWN THERE IS REAL. The design mocks that card with invented
 * percentages ("Simplified language 82%"). This renders the adaptation actually
 * in force — the values from `tokens`/`adaptation` that are moving the interface
 * right now — and says so plainly when profiling has not concluded anything yet.
 * A confidence bar the app made up would be the exact opposite of the honesty
 * the card is claiming.
 *
 * WHY THE READING-SIZE CONTROL IS PILLS AND NOT THE DESIGN'S SLIDER. The stored
 * preference is one of four named sizes, and every other surface (and the
 * server) reads that enum. A continuous slider would have to invent a mapping
 * back onto it, so the card keeps the design's shape — eyebrow, live sample that
 * moves as you choose, the control beneath — with four discrete stops.
 *
 * Interactive fills stay on flat `colors.primary` rather than the brand
 * gradient: the gradient's pale pink stop drops white text below AA, and this
 * screen has many small filled controls rather than one wide centred one. The
 * gradient is decorative here — the avatar, the trait bars — never under text.
 */

// Each option carries a KEY, not a label. It used to carry the French directly,
// with a comment explaining that the stored value is English and the interface
// is French — which was true right up until the interface could also be
// English. These are module constants, evaluated once at import, so a label
// baked in here could never change language; the key is resolved at render
// instead, where `t` knows which language is current.
const TEXT_SIZE_OPTIONS = [
  { value: 'small', key: 'opt.size.small' },
  { value: 'normal', key: 'opt.size.normal' },
  { value: 'large', key: 'opt.size.large' },
  { value: 'xlarge', key: 'opt.size.xlarge' },
];

// Arrived in the merge with French labels. Converted to keys like its
// neighbours — `ChoiceRow` honours `label` as a fallback, so it would have
// worked untouched, but it would have stayed French in English mode.
const FONT_OPTIONS = [
  { value: 'system', key: 'opt.font.system' },
  { value: 'lisible', key: 'opt.font.readable' },
  { value: 'dyslexie', key: 'opt.font.dyslexia' },
];

const CONTRAST_OPTIONS = [
  { value: 'standard', key: 'opt.contrast.standard' },
  { value: 'high', key: 'opt.contrast.high' },
];

const THEME_OPTIONS = [
  { value: 'auto', key: 'opt.theme.auto' },
  { value: 'light', key: 'opt.theme.light' },
  { value: 'dark', key: 'opt.theme.dark' },
];

// The one list that does NOT translate. A language is always named in its own
// language: someone looking for French looks for « Français », and "French" is
// the single label they may be unable to read.
const LANGUAGE_OPTIONS = [
  { value: 'fr', key: 'compte.lang.fr' },
  { value: 'en', key: 'compte.lang.en' },
];

const ADAPTATION_OPTIONS = [
  { value: 'ask', key: 'opt.adaptation.ask' },
  { value: 'auto', key: 'opt.adaptation.auto' },
  { value: 'off', key: 'opt.adaptation.off' },
];

/** The design's uppercase accent eyebrow, above every card. */
function Eyebrow({ children, tone = 'accent', tokens, style }) {
  const { colors } = tokens;
  const naviType = useMemo(() => buildNaviType(tokens.fonts), [tokens.fonts]);
  return (
    <Text
      style={[
        naviType.eyebrow,
        { color: tone === 'accent' ? colors.accent : colors.textMuted },
        style,
      ]}
    >
      {children}
    </Text>
  );
}

function ChoiceRow({ label, hint, options, selected, onSelect, tokens, isLast }) {
  const { colors, surfaces, minTouchTarget, font, fonts: f } = tokens;
  const s = useMemo(() => makeStyles(tokens), [tokens]);
  const t = useTranslate();
  // `key` is the translated path; `label` is still honoured for any caller that
  // passes a literal (the traits list below builds its own labels from data).
  const textOf = (option) => (option.key ? t(option.key) : option.label);
  return (
    <View
      style={[
        s.row,
        !isLast && { borderBottomWidth: StyleSheet.hairlineWidth * 2, borderBottomColor: surfaces.hairline },
      ]}
    >
      <Text style={[s.rowLabel, { color: colors.textPrimary, fontSize: font(14) }]}>{label}</Text>
      {!!hint && (
        <Text style={[s.rowHint, { color: colors.textMuted, fontSize: font(11.5) }]}>{hint}</Text>
      )}
      <View style={s.choices}>
        {options.map((option) => {
          const active = option.value === selected;
          return (
            <Pressable
              key={option.value}
              onPress={() => onSelect(option.value)}
              accessibilityRole="radio"
              accessibilityState={{ selected: active }}
              accessibilityLabel={`${label} : ${textOf(option)}`}
              style={[
                s.choice,
                {
                  minHeight: Math.max(38, minTouchTarget - 6),
                  borderColor: active ? colors.primary : surfaces.glassSoftBorder,
                  backgroundColor: active ? colors.primary : surfaces.glassSoft,
                },
              ]}
            >
              {/* The checkmark is what makes the selection readable without
                  colour — a filled pill and an empty one are the same pill to
                  someone who cannot see the fill. */}
              {active && <Ionicons name="checkmark" size={14} color={colors.textOnPrimary} />}
              <Text
                style={{
                  color: active ? colors.textOnPrimary : colors.textSecondary,
                  fontFamily: active ? f.bold : f.semibold,
                  fontSize: font(13),
                }}
              >
                {textOf(option)}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function ToggleRow({ label, hint, value, onChange, tokens, isLast }) {
  const { colors, surfaces, minTouchTarget, font } = tokens;
  const s = useMemo(() => makeStyles(tokens), [tokens]);
  return (
    <View
      style={[
        s.row,
        { minHeight: minTouchTarget },
        !isLast && { borderBottomWidth: StyleSheet.hairlineWidth * 2, borderBottomColor: surfaces.hairline },
      ]}
    >
      <View style={s.toggleHeader}>
        <Text style={[s.rowLabel, { flex: 1, color: colors.textPrimary, fontSize: font(14) }]}>
          {label}
        </Text>
        <Switch
          value={value}
          onValueChange={onChange}
          accessibilityLabel={label}
          trackColor={{ true: colors.primary, false: surfaces.switchOff }}
        />
      </View>
      {!!hint && (
        <Text style={[s.rowHint, { color: colors.textMuted, fontSize: font(11.5) }]}>{hint}</Text>
      )}
    </View>
  );
}

/**
 * One labelled bar in the "as I understand it" card. `ratio` is 0..1 and is
 * always accompanied by `valueLabel` — the bar is the redundant channel, the
 * number is the information.
 */
function TraitBar({ name, valueLabel, ratio, tokens }) {
  const { colors, surfaces, gradients, font } = tokens;
  const s = useMemo(() => makeStyles(tokens), [tokens]);
  return (
    <View>
      <View style={s.traitHead}>
        <Text style={[s.traitName, { color: colors.textPrimary, fontSize: font(13.5) }]}>{name}</Text>
        <Text style={[s.traitValue, { color: colors.textMuted, fontSize: font(11.5) }]}>
          {valueLabel}
        </Text>
      </View>
      <View style={[s.traitTrack, { backgroundColor: surfaces.trackIdle }]}>
        <LinearGradient
          colors={gradients.action}
          locations={gradients.actionLocations}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={{ height: '100%', borderRadius: 999, width: `${Math.round(ratio * 100)}%` }}
        />
      </View>
    </View>
  );
}

export default function CompteScreen() {
  const t = useTranslate();
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  // Lab testing state (from origin/mobile logic)
  const [labValues, setLabValues] = useState(() => ({ ...DEFAULT_VALUES }));
  const [labPreview, setLabPreview] = useState(null);

  // Theme & Adaptation Hooks (Combined UI tokens + Mobile logic)
  const {
    tokens,
    preferences,
    setPreference,
    adaptation,
    applyLocalAdaptation,
    proposal,
    respondToProposal,
  } = useNaviTheme();

  // Token destructuring (UI design system + theme scheme)
  const { colors, surfaces, gradients, minTouchTarget, font, scheme, fonts: f } = tokens;
  const window = useWindowDimensions();
  const s = useMemo(() => makeStyles(tokens), [tokens]);
  const naviType = useMemo(() => buildNaviType(tokens.fonts), [tokens.fonts]);

  // Dynamic Shadows for redesign cards
  const cardShadow = scheme === 'dark' ? NaviShadowsDark.cardGlass : NaviShadows.cardGlass;
  const orbShadow = scheme === 'dark' ? NaviShadowsDark.etherealOrb : NaviShadows.etherealOrb;

  const showLab = typeof __DEV__ !== 'undefined' && __DEV__;

  const bumpLab = useCallback((name, delta) => {
    setLabValues((prev) => {
      const next = { ...prev };
      if (name === 'reaction_time_ms') {
        next[name] = Math.max(0, Math.min(3000, Math.round((prev[name] || 0) + delta)));
      } else {
        next[name] = Math.round(Math.max(0, Math.min(1, (prev[name] || 0) + delta)) * 100) / 100;
      }
      return next;
    });
  }, []);

  const runLabPreview = useCallback(() => {
    const preview = previewAdaptation(labValues);
    setLabPreview(preview);
    return preview;
  }, [labValues]);

  const applyLabLocal = useCallback(async () => {
    const preview = previewAdaptation(labValues);
    setLabPreview(preview);
    if (!preview.proposed) {
      Alert.alert('Lab', 'Aucune adaptation dérivée de ces valeurs.');
      return;
    }
    await applyLocalAdaptation(preview.capabilities);
    Alert.alert(
      'Adaptation locale',
      (preview.suggestions || []).map((s) => s.label).join('\n') || preview.proposed.reason
    );
  }, [labValues, applyLocalAdaptation]);

  const syncLab = useCallback(() => {
    const payload = syncPayloadFromValues(labValues, 'capability_lab');
    enqueueSync({
      path: '/api/v1/capabilities/sync',
      method: 'POST',
      body: payload,
      dedupeKey: 'capability_lab:sync',
    });
    const preview = previewAdaptation(labValues);
    setLabPreview(preview);
    Alert.alert(
      'Sync envoyée',
      `${payload.capabilities.length} capacités en file. Suggestions : ${
        (preview.suggestions || []).map((s) => s.label).join(', ') || 'aucune'
      }`
    );
  }, [labValues]);

  const measureTremor = useCallback(async () => {
    try {
      await getSharedNaviUserStateAgent().measureTremorNow();
      const stats = getSharedNaviUserStateAgent().getStats?.();
      Alert.alert(
        'Tremblement',
        stats?.lastTremorDebug
          ? JSON.stringify(stats.lastTremorDebug)
          : 'Mesure lancée — regarde les logs.'
      );
    } catch (e) {
      Alert.alert('Tremblement', e?.message || String(e));
    }
  }, []);

  useEffect(() => {
    async function loadUserData() {
      try {
        const { data: { user: currentUser } } = await supabase.auth.getUser();
        setUser(currentUser);
      } catch (error) {
        console.error('Error loading user profile:', error);
      } finally {
        setLoading(false);
      }
    }

    loadUserData();
  }, []);

  const handleSignOut = async () => {
    try {
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
    } catch {
      Alert.alert(t('common.error'), t('compte.logout.failed'));
    }
  };

  const replayMiniGames = useCallback(() => {
    Alert.alert(
      t('compte.games.replay'),
      t('compte.replay.body'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('compte.replay.start'),
          onPress: async () => {
            // The startup flow decides what to show from this key, so clearing
            // it and re-entering is enough — no separate replay route to keep
            // in step with the real onboarding.
            const AsyncStorage = (await import('@react-native-async-storage/async-storage')).default;
            await AsyncStorage.removeItem('@navi/mini_games_onboarding_done');

            // AND START THEM, rather than promising them for next launch. The
            // root layout owns the step machine and is not in this screen's
            // tree, so it is asked over the bus. Clearing the key first means a
            // request that somehow goes unheard still degrades to the old
            // behaviour instead of losing the intent entirely.
            requestMiniGamesReplay();
          },
        },
      ]
    );
  }, [t]);

  const userName = user?.user_metadata?.full_name || user?.email?.split('@')[0] || t('compte.user.fallback');
  const userEmail = user?.email || t('compte.email.none');
  const initials = userName
    .split(/[\s._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('');

  /**
   * What Navi has actually changed, read off the live tokens rather than
   * invented. `MAX_FONT_SCALE` is 1.6 and the touch-target floor is 44pt, so
   * both bars are shown as a fraction of the range the adaptation can move
   * within — a full bar means "as far as Navi will go".
   */
  const traits = useMemo(() => {
    const list = [];
    if (tokens.fontScale && Math.abs(tokens.fontScale - 1) > 0.001) {
      list.push({
        name: t('compte.trait.textSize'),
        valueLabel: `${Math.round(tokens.fontScale * 100)} %`,
        ratio: Math.min(1, (tokens.fontScale - 0.9) / (1.6 - 0.9)),
      });
    }
    if (tokens.minTouchTarget > 44) {
      list.push({
        name: t('compte.trait.touchTargets'),
        valueLabel: `${Math.round(tokens.minTouchTarget)} pt`,
        ratio: Math.min(1, (tokens.minTouchTarget - 44) / 28),
      });
    }
    if (tokens.highContrast) {
      list.push({ name: t('compte.trait.contrast'), valueLabel: t('compte.trait.on'), ratio: 1 });
    }
    if (tokens.reduceMotion) {
      list.push({ name: t('compte.trait.motion'), valueLabel: t('compte.trait.on'), ratio: 1 });
    }
    return list;
    // `t` is a dependency, not noise: without it this list keeps the labels it
    // was built with and the traits stay in the old language after a switch.
  }, [tokens.fontScale, tokens.minTouchTarget, tokens.highContrast, tokens.reduceMotion, t]);

  const appSection = useMemo(
    () => [
      { icon: 'game-controller-outline', label: t('compte.games.replay'), onPress: replayMiniGames },
      { icon: 'shield-checkmark-outline', label: t('compte.link.privacy') },
      { icon: 'help-circle-outline', label: t('compte.link.help') },
    ],
    // Same reason as above — an empty array here froze these three labels in
    // whichever language happened to be current when the screen first mounted.
    [t, replayMiniGames]
  );

  return (
    <View style={s.screen}>
      <NaviScreenBackground box={window} />

      <ScrollView style={s.container} contentContainerStyle={s.content}>
        {/* Profile header — no card, just the avatar and the two lines, sitting
            straight on the ambient ground the way the design has it. */}
        <View style={s.profile}>
          <LinearGradient
            colors={gradients.ethereal}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={[s.avatar, orbShadow]}
          >
            <Text style={[s.avatarText, { color: colors.textOnPrimary }]}>{initials || 'N'}</Text>
          </LinearGradient>
          {loading ? (
            <View style={[s.profileInfo, { justifyContent: 'center' }]}>
              <ActivityIndicator color={colors.primary} />
            </View>
          ) : (
            <View style={s.profileInfo}>
              <Text
                numberOfLines={1}
                style={[naviType.displayMd, { color: colors.textPrimary, fontSize: font(21) }]}
              >
                {userName}
              </Text>
              <Text
                numberOfLines={1}
                style={[s.profileEmail, { color: colors.textSecondary, fontSize: font(12.5) }]}
              >
                {userEmail}
              </Text>
            </View>
          )}
        </View>

        {/* "Your profile, as I understand it" */}
        <GlassCard depth="base" radius={32} style={s.cardShell} contentStyle={s.cardPad}>
          <Eyebrow tokens={tokens} style={{ marginBottom: 14 }}>
            Ton profil, tel que je le comprends
          </Eyebrow>
          {traits.length ? (
            <View style={{ gap: 14 }}>
              {traits.map((trait) => (
                <TraitBar key={trait.name} {...trait} tokens={tokens} />
              ))}
            </View>
          ) : (
            <Text style={[s.emptyTrait, { color: colors.textSecondary, fontSize: font(13.5) }]}>
              Je n’ai encore rien changé pour toi. Continue à utiliser Navi — dès que je remarque
              quelque chose, je te le proposerai ici.
            </Text>
          )}
          {adaptation?.profile_id || adaptation?.profileId ? (
            <Text style={[s.traitFoot, { color: colors.textMuted, fontSize: font(11) }]}>
              Tu peux tout annuler ci-dessous, à tout moment.
            </Text>
          ) : null}
        </GlassCard>

        {/* Reading size — the design's live-sample card. */}
        <GlassCard depth="base" radius={32} style={s.cardShell} contentStyle={s.cardPad}>
          <Eyebrow tokens={tokens}>{t('compte.readingSize')}</Eyebrow>
          <Text style={[s.cardSub, { color: colors.textSecondary, fontSize: font(12.5) }]}>
            Choisis-en une. Tout bouge avec toi, tout de suite.
          </Text>
          <View
            style={[
              s.sample,
              { backgroundColor: surfaces.glassSoft, borderColor: surfaces.glassSoftBorder },
            ]}
          >
            <Text style={{ ...naviType.body, fontSize: font(15), lineHeight: font(22.5), color: colors.textPrimary }}>
              Ton rendez-vous est confirmé pour mardi à 14h20.
            </Text>
          </View>
          <View style={s.choices}>
            {TEXT_SIZE_OPTIONS.map((option) => {
              const active = option.value === preferences.textSize;
              return (
                <Pressable
                  key={option.value}
                  onPress={() => setPreference({ textSize: option.value })}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: active }}
                  accessibilityLabel={`${t('compte.row.textSize')} : ${t(option.key)}`}
                  style={[
                    s.choice,
                    {
                      minHeight: Math.max(38, minTouchTarget - 6),
                      borderColor: active ? colors.primary : surfaces.glassSoftBorder,
                      backgroundColor: active ? colors.primary : surfaces.glassSoft,
                    },
                  ]}
                >
                  {active && <Ionicons name="checkmark" size={14} color={colors.textOnPrimary} />}
                  <Text
                    style={{
                      color: active ? colors.textOnPrimary : colors.textSecondary,
                      fontFamily: active ? f.bold : f.semibold,
                      fontSize: font(13),
                    }}
                  >
                    {t(option.key)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </GlassCard>

        {/* Appearance */}
        <GlassCard depth="base" radius={32} style={s.cardShell} contentStyle={s.listPad}>
          {/* Both sides of the merge wanted something here: upstream added this
              Police row, and this branch translated the Contraste label below
              it. Neither replaces the other. */}
          <ChoiceRow
            label={t('compte.row.font')}
            hint={t('compte.row.font.hint')}
            options={FONT_OPTIONS}
            selected={preferences.fontFamily || 'system'}
            onSelect={(fontFamily) => setPreference({ fontFamily })}
            tokens={tokens}
          />
          <ChoiceRow
            label={t('compte.row.contrast')}
            options={CONTRAST_OPTIONS}
            selected={preferences.contrast}
            onSelect={(contrast) => setPreference({ contrast })}
            tokens={tokens}
          />
          <ChoiceRow
            label={t('compte.row.theme')}
            options={THEME_OPTIONS}
            selected={preferences.theme}
            onSelect={(theme) => setPreference({ theme })}
            tokens={tokens}
          />
          <ChoiceRow
            label={t('compte.row.language')}
            options={LANGUAGE_OPTIONS}
            selected={preferences.language}
            onSelect={(language) => setPreference({ language })}
            tokens={tokens}
          />
          <ToggleRow
            label={t('compte.row.reduceMotion')}
            hint={t('compte.row.reduceMotion.hint')}
            value={
              typeof preferences.reduceMotion === 'boolean'
                ? preferences.reduceMotion
                : tokens.reduceMotion
            }
            onChange={(reduceMotion) => setPreference({ reduceMotion })}
            tokens={tokens}
            isLast
          />
        </GlassCard>

        <Eyebrow tokens={tokens} tone="muted" style={s.sectionLabel}>
          Accessibilité vocale
        </Eyebrow>
        <View style={s.cardShell}>
          <VoiceSettingsPanel />
        </View>

        <Eyebrow tokens={tokens} tone="muted" style={s.sectionLabel}>
          Adaptation
        </Eyebrow>
        <GlassCard depth="base" radius={32} style={s.cardShell} contentStyle={s.listPad}>
          <ChoiceRow
            label={t('compte.row.adaptDisplay')}
            hint="Quand Navi remarque que quelque chose te gêne, il peut ajuster l’affichage."
            options={ADAPTATION_OPTIONS}
            selected={preferences.adaptationMode}
            onSelect={(adaptationMode) => setPreference({ adaptationMode })}
            tokens={tokens}
          />
          <ToggleRow
            label={t('compte.row.autoDetect')}
            hint="Navi observe comment tu utilises l’app pour repérer ce qui te gêne. Tout reste sur ton téléphone tant que tu ne synchronises pas. En désactivant, l’historique déjà collecté est supprimé."
            value={preferences.detectionConsent !== false}
            onChange={(detectionConsent) => setPreference({ detectionConsent })}
            tokens={tokens}
            isLast
          />
        </GlassCard>

        <Eyebrow tokens={tokens} tone="muted" style={s.sectionLabel}>
          Application
        </Eyebrow>
        <GlassCard depth="base" radius={32} style={s.cardShell} contentStyle={s.listPad}>
          {appSection.map((item, i) => (
            <Pressable
              key={item.label}
              onPress={item.onPress}
              accessibilityRole="button"
              accessibilityLabel={item.label}
              style={[
                s.linkRow,
                { minHeight: minTouchTarget },
                i < appSection.length - 1 && {
                  borderBottomWidth: StyleSheet.hairlineWidth * 2,
                  borderBottomColor: surfaces.hairline,
                },
              ]}
            >
              <Ionicons name={item.icon} size={18} color={colors.accent} />
              <Text style={[s.rowLabel, { flex: 1, color: colors.textPrimary, fontSize: font(14) }]}>
                {item.label}
              </Text>
              <Ionicons name="chevron-forward" size={15} color={colors.textMuted} />
            </Pressable>
          ))}
        </GlassCard>

        {!!proposal && (
          <View style={s.section}>
            <Eyebrow tokens={tokens} tone="muted" style={s.sectionLabel}>
              Proposition d’adaptation
            </Eyebrow>
            <View style={[s.card, { backgroundColor: colors.surface, borderColor: colors.cardBorder }, cardShadow]}>
              <View style={s.row}>
                <Text style={[s.rowHint, { color: colors.textPrimary, fontSize: font(13) }]}>
                  {proposal.reason ||
                    (proposal.suggestions || []).map((x) => x.label).join(' · ') ||
                    t('compte.adaptation.proposed')}
                </Text>
                <View style={s.choices}>
                  <Pressable
                    onPress={() => respondToProposal('accepted')}
                    style={[s.choice, { backgroundColor: colors.primary, minHeight: minTouchTarget, paddingHorizontal: 16 }]}
                  >
                    <Text style={{ color: '#fff', fontFamily: f.semibold }}>{t('compte.prompt.accept')}</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => respondToProposal('refused')}
                    style={[s.choice, { borderColor: colors.cardBorder, minHeight: minTouchTarget, paddingHorizontal: 16 }]}
                  >
                    <Text style={{ color: colors.textPrimary, fontFamily: f.regular }}>{t('compte.prompt.decline')}</Text>
                  </Pressable>
                </View>
              </View>
            </View>
          </View>
        )}

        {showLab && (
          <View style={s.section}>
            <Eyebrow tokens={tokens} tone="muted" style={s.sectionLabel}>
              {t('compte.section.lab')}
            </Eyebrow>
            {/* The same glass as every other section on this screen. It used to
                be an opaque `colors.surface` card, on the reasoning recorded in
                the styles below — that the lab's own dense content needs a
                readable panel. In practice it just read as the one solid block
                on a page of glass. `depth="base"` is the tier the rest of the
                screen uses, so it now matches exactly rather than approximately. */}
            <GlassCard depth="base" radius={32} contentStyle={s.listPad}>
              <View style={[s.row, { borderBottomWidth: 1, borderBottomColor: colors.cardBorder }]}>
                <Text style={[s.rowHint, { color: colors.textMuted, fontSize: font(12) }]}>
                  {t('compte.lab.presets')}
                </Text>
                <View style={s.choices}>
                  {Object.entries(PRESETS).map(([key, preset]) => (
                    <Pressable
                      key={key}
                      onPress={() => {
                        setLabValues({ ...preset.values });
                        setLabPreview(null);
                      }}
                      style={[
                        s.choice,
                        {
                          borderColor: colors.cardBorder,
                          minHeight: 36,
                          paddingVertical: 6,
                        },
                      ]}
                    >
                      <Text style={{ color: colors.textPrimary, fontSize: font(12) }}>
                        {preset.label}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>
              {Object.keys(CAP_LABELS).map((name, i, arr) => (
                <View
                  key={name}
                  style={[
                    s.row,
                    i < arr.length - 1 && {
                      borderBottomWidth: 1,
                      borderBottomColor: colors.cardBorder,
                    },
                  ]}
                >
                  <Text style={[s.rowLabel, { color: colors.textPrimary, fontSize: font(13) }]}>
                    {CAP_LABELS[name]}
                  </Text>
                  <View style={s.labStepper}>
                    <Pressable
                      onPress={() =>
                        bumpLab(name, name === 'reaction_time_ms' ? -100 : -0.05)
                      }
                      style={[s.labBtn, { borderColor: colors.cardBorder }]}
                    >
                      <Text style={{ color: colors.textPrimary }}>−</Text>
                    </Pressable>
                    <Text style={[s.labValue, { color: colors.textPrimary, fontSize: font(13) }]}>
                      {labValues[name]}
                    </Text>
                    <Pressable
                      onPress={() =>
                        bumpLab(name, name === 'reaction_time_ms' ? 100 : 0.05)
                      }
                      style={[s.labBtn, { borderColor: colors.cardBorder }]}
                    >
                      <Text style={{ color: colors.textPrimary }}>+</Text>
                    </Pressable>
                  </View>
                </View>
              ))}
              <View style={[s.row, { gap: 8 }]}>
                <Pressable
                  onPress={runLabPreview}
                  style={[s.choice, { backgroundColor: colors.primary, minHeight: minTouchTarget, flex: 1 }]}
                >
                  <Text style={{ color: '#fff', fontFamily: f.semibold }}>{t('compte.lab.preview')}</Text>
                </Pressable>
                <Pressable
                  onPress={applyLabLocal}
                  style={[s.choice, { borderColor: colors.cardBorder, minHeight: minTouchTarget, flex: 1 }]}
                >
                  <Text style={{ color: colors.textPrimary }}>{t('compte.lab.applyLocal')}</Text>
                </Pressable>
              </View>
              <View style={[s.row, { gap: 8, paddingTop: 0 }]}>
                <Pressable
                  onPress={syncLab}
                  style={[s.choice, { borderColor: colors.cardBorder, minHeight: minTouchTarget, flex: 1 }]}
                >
                  <Text style={{ color: colors.textPrimary }}>{t('compte.lab.syncApi')}</Text>
                </Pressable>
                <Pressable
                  onPress={measureTremor}
                  style={[s.choice, { borderColor: colors.cardBorder, minHeight: minTouchTarget, flex: 1 }]}
                >
                  <Text style={{ color: colors.textPrimary }}>{t('compte.lab.measureTremor')}</Text>
                </Pressable>
              </View>
              {!!labPreview?.suggestions?.length && (
                <View style={s.row}>
                  <Text style={[s.rowHint, { color: colors.textMuted, fontSize: font(12) }]}>
                    Suggestions : {labPreview.suggestions.map((x) => x.label).join(' · ')}
                  </Text>
                </View>
              )}
            </GlassCard>
          </View>
        )}

        <Pressable
          style={[s.logoutBtn, { minHeight: minTouchTarget, borderColor: colors.error }]}
          accessibilityRole="button"
          onPress={() =>
            Alert.alert(t('compte.logout.confirm.title'), t('compte.logout.confirm.body'), [
              { text: 'Annuler', style: 'cancel' },
              { text: t('compte.logout'), style: 'destructive', onPress: handleSignOut },
            ])
          }
        >
          <Ionicons name="log-out-outline" size={20} color={colors.error} />
          <Text style={[s.logoutText, { color: colors.error, fontSize: font(15) }]}>
            Se déconnecter
          </Text>
        </Pressable>

        <Text style={[s.version, { color: colors.textMuted, fontSize: font(12) }]}>
          Navi Assistant v1.0.0
        </Text>
      </ScrollView>
    </View>
  );
}

function makeStyles(t) {
  const { fonts: f } = t;
  const naviType = buildNaviType(f);
  return StyleSheet.create({
  screen: { flex: 1 },
  container: { flex: 1 },
  content: {
    paddingHorizontal: 18,
    paddingTop: Platform.OS === 'ios' ? 62 : 46,
    // Clears the floating tab bar the content scrolls underneath.
    paddingBottom: NAVI_TAB_BAR_SPACE + 24,
  },

  profile: { flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 20 },
  avatar: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontFamily: naviType.displayMd.fontFamily, fontSize: 20 },
  profileInfo: { flex: 1 },
  profileEmail: { marginTop: 2, fontFamily: f.semibold },

  cardShell: { marginBottom: 14 },
  cardPad: { padding: 20 },
  // The proposal and dev-lab blocks are opaque surface cards rather than
  // GlassCards: both can appear over the lab's own dense content, where a
  // translucent panel stops being readable. `card` therefore carries the
  // horizontal padding that GlassCard's `contentStyle` supplies elsewhere.
  section: { marginBottom: 14 },
  card: {
    borderRadius: 32,
    borderWidth: StyleSheet.hairlineWidth * 2,
    overflow: 'hidden',
    paddingHorizontal: 20,
  },
  listPad: { paddingHorizontal: 20 },
  cardSub: { marginTop: 6, marginBottom: 14, fontFamily: f.regular },
  sectionLabel: { marginLeft: 4, marginBottom: 10, marginTop: 6 },

  sample: {
    padding: 16,
    borderRadius: NaviRadii.lg,
    borderWidth: StyleSheet.hairlineWidth * 2,
    marginBottom: 14,
  },

  traitHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 6 },
  traitName: { fontFamily: f.bold, flex: 1 },
  traitValue: { fontFamily: f.bold },
  traitTrack: { height: 7, borderRadius: 999, overflow: 'hidden' },
  traitFoot: { marginTop: 14, fontFamily: f.regular },
  emptyTrait: { fontFamily: f.regular, lineHeight: 20 },

  row: { paddingVertical: 15, gap: 10 },
  toggleHeader: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  rowLabel: { fontFamily: f.bold },
  rowHint: { lineHeight: 17, fontFamily: f.regular },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  choice: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 15,
    borderRadius: NaviRadii.pill,
    borderWidth: StyleSheet.hairlineWidth * 2,
  },

  linkRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },

  logoutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 15,
    borderRadius: NaviRadii.pill,
    marginTop: 10,
    borderWidth: StyleSheet.hairlineWidth * 2,
  },
  logoutText: { fontFamily: f.bold },
  versionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 20 },
  version: { textAlign: 'center', fontFamily: f.regular },
  labStepper: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 6 },
  labBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  labValue: { minWidth: 56, textAlign: 'center', fontFamily: f.semibold },
  });
}