import NaviMascot, { NaviMini } from '@/components/NaviMascot';
import VoiceSettingsPanel from '@/components/VoiceSettingsPanel';
import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import { supabase } from '@/lib/supabase';
import { NaviShadows, NaviShadowsDark } from '@/app/naviDesignSystem';
import { NaviFonts, naviFontFamily } from '@/constants/naviFonts';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { enqueueSync } from '@/services/naviSyncClient';
import {
  CAP_LABELS,
  DEFAULT_VALUES,
  PRESETS,
  previewAdaptation,
  syncPayloadFromValues,
} from '@/services/capabilityLab';
import { getSharedNaviUserStateAgent } from '@/services/NaviUserStateAgent';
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
  View,
} from 'react-native';

/**
 * The Préférences rows here used to be a static mockup: four labels with
 * hardcoded values ("Normal", "Auto") and a chevron that did nothing. They are
 * real controls now, backed by `user_profiles.preferences`.
 *
 * WHY THE CHOICES ARE INLINE RATHER THAN BEHIND A DETAIL SCREEN. Every option
 * in each of these lists fits on one row. Pushing a navigation stack to choose
 * between three values costs the user two extra taps and a screen transition to
 * change the thing that makes the app readable for them.
 *
 * VISUAL LANGUAGE. This screen borrows the landing page's glassy, gradient,
 * softly-rounded look (ambient glow, tinted icon badges, glow-shadowed cards).
 * Interactive fills (selected pills, switches) stay on flat `colors.primary`
 * rather than the raw ethereal gradient — the gradient's light lavender stop
 * drops white text below WCAG AA, which is exactly what `naviPalette.js`
 * exists to prevent. Gradient is only ever used decoratively, never under text.
 */

// Each option carries its own label; nothing here is derived from an enum name,
// because the stored value is English and the interface is French.
const TEXT_SIZE_OPTIONS = [
  { value: 'small', label: 'Petit' },
  { value: 'normal', label: 'Normal' },
  { value: 'large', label: 'Grand' },
  { value: 'xlarge', label: 'Très grand' },
];

const CONTRAST_OPTIONS = [
  { value: 'standard', label: 'Standard' },
  { value: 'high', label: 'Élevé' },
];

const THEME_OPTIONS = [
  { value: 'auto', label: 'Auto' },
  { value: 'light', label: 'Clair' },
  { value: 'dark', label: 'Sombre' },
];

const LANGUAGE_OPTIONS = [
  { value: 'fr', label: 'Français' },
  { value: 'en', label: 'English' },
];

const ADAPTATION_OPTIONS = [
  { value: 'ask', label: 'Me demander' },
  { value: 'auto', label: 'Automatique' },
  { value: 'off', label: 'Jamais' },
];

function RowIcon({ icon, tokens }) {
  const { colors } = tokens;
  return (
    <LinearGradient
      colors={[colors.glowBlue, colors.glowPurple]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={s.iconBadge}
    >
      <Ionicons name={icon} size={17} color={colors.primary} />
    </LinearGradient>
  );
}

function ChoiceRow({ icon, label, hint, options, selected, onSelect, tokens, isLast }) {
  const { colors, minTouchTarget, font } = tokens;
  return (
    <View style={[s.row, !isLast && { borderBottomWidth: 1, borderBottomColor: colors.cardBorder }]}>
      <View style={s.rowHeader}>
        <RowIcon icon={icon} tokens={tokens} />
        <Text style={[s.rowLabel, { color: colors.textPrimary, fontSize: font(15) }]}>{label}</Text>
      </View>
      {!!hint && (
        <Text style={[s.rowHint, { color: colors.textMuted, fontSize: font(12) }]}>{hint}</Text>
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
              accessibilityLabel={`${label} : ${option.label}`}
              style={[
                s.choice,
                {
                  minHeight: minTouchTarget,
                  borderColor: active ? colors.primary : colors.cardBorder,
                  backgroundColor: active ? colors.primary : 'transparent',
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
                  fontFamily: naviFontFamily(active ? '700' : '500'),
                  fontSize: font(13),
                }}
              >
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function ToggleRow({ icon, label, hint, value, onChange, tokens, isLast }) {
  const { colors, minTouchTarget, font } = tokens;
  return (
    <View
      style={[
        s.row,
        { minHeight: minTouchTarget },
        !isLast && { borderBottomWidth: 1, borderBottomColor: colors.cardBorder },
      ]}
    >
      <View style={s.rowHeader}>
        <RowIcon icon={icon} tokens={tokens} />
        <Text style={[s.rowLabel, { color: colors.textPrimary, fontSize: font(15) }]}>{label}</Text>
        <Switch
          value={value}
          onValueChange={onChange}
          accessibilityLabel={label}
          trackColor={{ true: colors.primary, false: colors.cardBorder }}
        />
      </View>
      {!!hint && (
        <Text style={[s.rowHint, { color: colors.textMuted, fontSize: font(12) }]}>{hint}</Text>
      )}
    </View>
  );
}

function SectionLabel({ children, tokens }) {
  const { colors, font } = tokens;
  return (
    <Text style={[s.sectionTitle, { color: colors.primary, fontSize: font(12) }]}>{children}</Text>
  );
}

export default function CompteScreen() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [labValues, setLabValues] = useState(() => ({ ...DEFAULT_VALUES }));
  const [labPreview, setLabPreview] = useState(null);
  const { tokens, preferences, setPreference, applyLocalAdaptation, proposal, respondToProposal } =
    useNaviTheme();
  const { colors, minTouchTarget, font, scheme } = tokens;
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
      Alert.alert('Erreur', 'Impossible de se déconnecter pour le moment.');
    }
  };

  const replayMiniGames = () => {
    Alert.alert(
      'Refaire les mini-jeux',
      'Tu rejoueras les quatre jeux pour que Navi mette à jour son réglage. Environ deux minutes.',
      [
        { text: 'Annuler', style: 'cancel' },
        {
          text: 'Commencer',
          onPress: async () => {
            // The startup flow decides what to show from this key, so clearing
            // it and re-entering is enough — no separate replay route to keep
            // in step with the real onboarding.
            const AsyncStorage = (await import('@react-native-async-storage/async-storage')).default;
            await AsyncStorage.removeItem('@navi/mini_games_onboarding_done');
            Alert.alert('C’est noté', 'Les jeux démarreront au prochain lancement de Navi.');
          },
        },
      ]
    );
  };

  const userName = user?.user_metadata?.full_name || user?.email?.split('@')[0] || 'Utilisateur';
  const userEmail = user?.email || 'Non renseigné';

  const appSection = useMemo(
    () => [
      { icon: 'game-controller-outline', label: 'Refaire les mini-jeux', onPress: replayMiniGames },
      { icon: 'shield-checkmark-outline', label: 'Confidentialité' },
      { icon: 'help-circle-outline', label: 'Aide & FAQ' },
    ],
    []
  );

  return (
    <View style={[s.screen, { backgroundColor: colors.background }]}>
      {/* Ambient glow — decorative only, never the sole carrier of anything,
          which is why it sits behind everything and never touches text. */}
      <View pointerEvents="none" style={[s.deco1, { backgroundColor: colors.glowPurple }]} />
      <View pointerEvents="none" style={[s.deco2, { backgroundColor: colors.glowBlue }]} />
      <View pointerEvents="none" style={[s.deco3, { backgroundColor: colors.glowPink }]} />

      <ScrollView style={s.container} contentContainerStyle={s.content}>
        <View
          style={[
            s.profileCard,
            { backgroundColor: colors.surface, borderColor: colors.cardBorder },
            cardShadow,
          ]}
        >
          <LinearGradient
            colors={tokens.gradients.ethereal}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={s.profileAccent}
          />
          <View style={s.profileBody}>
            <View style={[s.avatarWrap, orbShadow]}>
              <NaviMascot size={64} mood="happy" bounce={!tokens.reduceMotion} style={{}} />
            </View>
            {loading ? (
              <View style={[s.profileInfo, { justifyContent: 'center' }]}>
                <ActivityIndicator color={colors.primary} />
              </View>
            ) : (
              <View style={s.profileInfo}>
                <Text style={[s.profileName, { color: colors.textPrimary, fontSize: font(18) }]}>
                  {userName}
                </Text>
                <Text style={[s.profileEmail, { color: colors.textMuted, fontSize: font(13) }]}>
                  {userEmail}
                </Text>
              </View>
            )}
          </View>
        </View>

        <View style={s.section}>
          <SectionLabel tokens={tokens}>Préférences</SectionLabel>
          <View style={[s.card, { backgroundColor: colors.surface, borderColor: colors.cardBorder }, cardShadow]}>
            <ChoiceRow
              icon="text-outline"
              label="Taille du texte"
              options={TEXT_SIZE_OPTIONS}
              selected={preferences.textSize}
              onSelect={(textSize) => setPreference({ textSize })}
              tokens={tokens}
            />
            <ChoiceRow
              icon="contrast-outline"
              label="Contraste"
              options={CONTRAST_OPTIONS}
              selected={preferences.contrast}
              onSelect={(contrast) => setPreference({ contrast })}
              tokens={tokens}
            />
            <ChoiceRow
              icon="moon-outline"
              label="Mode sombre"
              options={THEME_OPTIONS}
              selected={preferences.theme}
              onSelect={(theme) => setPreference({ theme })}
              tokens={tokens}
            />
            <ChoiceRow
              icon="language-outline"
              label="Langue"
              options={LANGUAGE_OPTIONS}
              selected={preferences.language}
              onSelect={(language) => setPreference({ language })}
              tokens={tokens}
            />
            <ToggleRow
              icon="pause-circle-outline"
              label="Réduire les animations"
              hint="Par défaut, Navi suit le réglage de ton téléphone."
              value={
                typeof preferences.reduceMotion === 'boolean'
                  ? preferences.reduceMotion
                  : tokens.reduceMotion
              }
              onChange={(reduceMotion) => setPreference({ reduceMotion })}
              tokens={tokens}
              isLast
            />
          </View>
        </View>

        <View style={s.section}>
          <SectionLabel tokens={tokens}>Accessibilité vocale</SectionLabel>
          <VoiceSettingsPanel />
        </View>

        <View style={s.section}>
          <SectionLabel tokens={tokens}>Adaptation</SectionLabel>
          <View style={[s.card, { backgroundColor: colors.surface, borderColor: colors.cardBorder }, cardShadow]}>
            <ChoiceRow
              icon="color-wand-outline"
              label="Adapter l’affichage"
              hint="Quand Navi remarque que quelque chose te gêne, il peut ajuster l’affichage."
              options={ADAPTATION_OPTIONS}
              selected={preferences.adaptationMode}
              onSelect={(adaptationMode) => setPreference({ adaptationMode })}
              tokens={tokens}
            />
            <ToggleRow
              icon="pulse-outline"
              label="Détection automatique"
              hint="Navi observe comment tu utilises l’app pour repérer ce qui te gêne. Tout reste sur ton téléphone tant que tu ne synchronises pas. En désactivant, l’historique déjà collecté est supprimé."
              value={preferences.detectionConsent !== false}
              onChange={(detectionConsent) => setPreference({ detectionConsent })}
              tokens={tokens}
              isLast
            />
          </View>
        </View>

        <View style={s.section}>
          <SectionLabel tokens={tokens}>Application</SectionLabel>
          <View style={[s.card, { backgroundColor: colors.surface, borderColor: colors.cardBorder }, cardShadow]}>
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
                    borderBottomWidth: 1,
                    borderBottomColor: colors.cardBorder,
                  },
                ]}
              >
                <RowIcon icon={item.icon} tokens={tokens} />
                <Text style={[s.rowLabel, { color: colors.textPrimary, fontSize: font(15) }]}>
                  {item.label}
                </Text>
                <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
              </Pressable>
            ))}
          </View>
        </View>

        {!!proposal && (
          <View style={s.section}>
            <SectionLabel tokens={tokens}>Proposition d’adaptation</SectionLabel>
            <View style={[s.card, { backgroundColor: colors.surface, borderColor: colors.cardBorder }, cardShadow]}>
              <View style={s.row}>
                <Text style={[s.rowHint, { color: colors.textPrimary, fontSize: font(13) }]}>
                  {proposal.reason ||
                    (proposal.suggestions || []).map((x) => x.label).join(' · ') ||
                    'Adaptation proposée'}
                </Text>
                <View style={s.choices}>
                  <Pressable
                    onPress={() => respondToProposal('accepted')}
                    style={[s.choice, { backgroundColor: colors.primary, minHeight: minTouchTarget, paddingHorizontal: 16 }]}
                  >
                    <Text style={{ color: '#fff', fontFamily: NaviFonts.semibold }}>Accepter</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => respondToProposal('refused')}
                    style={[s.choice, { borderColor: colors.cardBorder, minHeight: minTouchTarget, paddingHorizontal: 16 }]}
                  >
                    <Text style={{ color: colors.textPrimary, fontFamily: NaviFonts.regular }}>Refuser</Text>
                  </Pressable>
                </View>
              </View>
            </View>
          </View>
        )}

        {showLab && (
          <View style={s.section}>
            <SectionLabel tokens={tokens}>Lab capacités (dev)</SectionLabel>
            <View style={[s.card, { backgroundColor: colors.surface, borderColor: colors.cardBorder }, cardShadow]}>
              <View style={[s.row, { borderBottomWidth: 1, borderBottomColor: colors.cardBorder }]}>
                <Text style={[s.rowHint, { color: colors.textMuted, fontSize: font(12) }]}>
                  Préréglages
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
                  <Text style={{ color: '#fff', fontFamily: NaviFonts.semibold }}>Aperçu</Text>
                </Pressable>
                <Pressable
                  onPress={applyLabLocal}
                  style={[s.choice, { borderColor: colors.cardBorder, minHeight: minTouchTarget, flex: 1 }]}
                >
                  <Text style={{ color: colors.textPrimary }}>Appliquer local</Text>
                </Pressable>
              </View>
              <View style={[s.row, { gap: 8, paddingTop: 0 }]}>
                <Pressable
                  onPress={syncLab}
                  style={[s.choice, { borderColor: colors.cardBorder, minHeight: minTouchTarget, flex: 1 }]}
                >
                  <Text style={{ color: colors.textPrimary }}>Sync API</Text>
                </Pressable>
                <Pressable
                  onPress={measureTremor}
                  style={[s.choice, { borderColor: colors.cardBorder, minHeight: minTouchTarget, flex: 1 }]}
                >
                  <Text style={{ color: colors.textPrimary }}>Mesurer tremor</Text>
                </Pressable>
              </View>
              {!!labPreview?.suggestions?.length && (
                <View style={s.row}>
                  <Text style={[s.rowHint, { color: colors.textMuted, fontSize: font(12) }]}>
                    Suggestions : {labPreview.suggestions.map((x) => x.label).join(' · ')}
                  </Text>
                </View>
              )}
            </View>
          </View>
        )}

        <Pressable
          style={[s.logoutBtn, { minHeight: minTouchTarget, borderColor: colors.error }]}
          accessibilityRole="button"
          onPress={() =>
            Alert.alert('Déconnexion', 'Tu veux te déconnecter ?', [
              { text: 'Annuler', style: 'cancel' },
              { text: 'Déconnexion', style: 'destructive', onPress: handleSignOut },
            ])
          }
        >
          <Ionicons name="log-out-outline" size={20} color={colors.error} />
          <Text style={[s.logoutText, { color: colors.error, fontSize: font(15) }]}>
            Se déconnecter
          </Text>
        </Pressable>

        <View style={s.versionRow}>
          <NaviMini size={13} />
          <Text style={[s.version, { color: colors.textMuted, fontSize: font(12) }]}>
            Navi Assistant v1.0.0
          </Text>
        </View>
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1 },
  container: { flex: 1 },
  content: { paddingHorizontal: 20, paddingTop: Platform.OS === 'ios' ? 70 : 50, paddingBottom: 40 },

  // Ambient background glow, sized and placed after the pattern already used
  // in NaviWelcomeScreen — low-alpha palette tokens, decorative only.
  deco1: { position: 'absolute', top: -50, right: -60, width: 220, height: 220, borderRadius: 110 },
  deco2: { position: 'absolute', bottom: -40, left: -70, width: 220, height: 220, borderRadius: 110 },
  deco3: { position: 'absolute', top: 260, right: -40, width: 120, height: 120, borderRadius: 60 },

  profileCard: {
    padding: 18,
    borderRadius: 26,
    marginBottom: 26,
    borderWidth: 1,
    overflow: 'hidden',
  },
  profileAccent: { height: 4, borderRadius: 4, marginBottom: 16, marginTop: -18, marginHorizontal: -18 },
  profileBody: { flexDirection: 'row', alignItems: 'center' },
  avatarWrap: { borderRadius: 36 },
  profileInfo: { flex: 1, marginLeft: 16 },
  profileName: { fontFamily: NaviFonts.bold },
  profileEmail: { marginTop: 2, fontFamily: NaviFonts.regular },
  section: { marginBottom: 22 },
  sectionTitle: {
    fontFamily: NaviFonts.bold,
    marginBottom: 10,
    marginLeft: 4,
    textTransform: 'uppercase',
    letterSpacing: 1.4,
  },
  card: { borderRadius: 22, borderWidth: 1, overflow: 'hidden' },
  row: { paddingVertical: 15, paddingHorizontal: 16, gap: 10 },
  rowHeader: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  rowLabel: { flex: 1, fontFamily: NaviFonts.regular },
  rowHint: { lineHeight: 17, fontFamily: NaviFonts.regular },
  iconBadge: {
    width: 32,
    height: 32,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  choice: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
  },
  linkRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, gap: 12 },
  logoutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 15,
    borderRadius: 18,
    marginTop: 8,
    borderWidth: 1,
  },
  logoutText: { fontFamily: NaviFonts.semibold },
  versionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 20 },
  version: { textAlign: 'center', fontFamily: NaviFonts.regular },
  labStepper: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 6 },
  labBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  labValue: { minWidth: 56, textAlign: 'center', fontFamily: NaviFonts.semibold },
});
