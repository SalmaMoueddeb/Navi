import NaviMascot from '@/components/NaviMascot';
import VoiceSettingsPanel from '@/components/VoiceSettingsPanel';
import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import { supabase } from '@/lib/supabase';
import { Ionicons } from '@expo/vector-icons';
import { useEffect, useMemo, useState } from 'react';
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

function ChoiceRow({ icon, label, hint, options, selected, onSelect, tokens, isLast }) {
  const { colors, minTouchTarget, font } = tokens;
  return (
    <View style={[s.row, !isLast && { borderBottomWidth: 1, borderBottomColor: colors.cardBorder }]}>
      <View style={s.rowHeader}>
        <Ionicons name={icon} size={20} color={colors.primary} />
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
                  fontWeight: active ? '700' : '500',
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
        <Ionicons name={icon} size={20} color={colors.primary} />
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

export default function CompteScreen() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const { tokens, preferences, setPreference } = useNaviTheme();
  const { colors, minTouchTarget, font } = tokens;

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
    <ScrollView
      style={[s.container, { backgroundColor: colors.background }]}
      contentContainerStyle={s.content}
    >
      <View style={[s.profileCard, { backgroundColor: colors.surface, borderColor: colors.cardBorder }]}>
        <NaviMascot size={70} mood="happy" bounce={!tokens.reduceMotion} style={{}} />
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

      <View style={s.section}>
        <Text style={[s.sectionTitle, { color: colors.textSecondary, fontSize: font(13) }]}>
          Préférences
        </Text>
        <View style={[s.card, { backgroundColor: colors.surface, borderColor: colors.cardBorder }]}>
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
        <Text style={[s.sectionTitle, { color: colors.textSecondary, fontSize: font(13) }]}>
          Accessibilité vocale
        </Text>
        <VoiceSettingsPanel />
      </View>

      <View style={s.section}>
        <Text style={[s.sectionTitle, { color: colors.textSecondary, fontSize: font(13) }]}>
          Adaptation
        </Text>
        <View style={[s.card, { backgroundColor: colors.surface, borderColor: colors.cardBorder }]}>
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
        <Text style={[s.sectionTitle, { color: colors.textSecondary, fontSize: font(13) }]}>
          Application
        </Text>
        <View style={[s.card, { backgroundColor: colors.surface, borderColor: colors.cardBorder }]}>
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
              <Ionicons name={item.icon} size={20} color={colors.primary} />
              <Text style={[s.rowLabel, { color: colors.textPrimary, fontSize: font(15) }]}>
                {item.label}
              </Text>
              <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
            </Pressable>
          ))}
        </View>
      </View>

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

      <Text style={[s.version, { color: colors.textMuted, fontSize: font(12) }]}>
        Navi Assistant v1.0.0
      </Text>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1 },
  content: { paddingHorizontal: 20, paddingTop: Platform.OS === 'ios' ? 70 : 50, paddingBottom: 40 },
  profileCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    borderRadius: 20,
    marginBottom: 24,
    borderWidth: 1,
  },
  profileInfo: { flex: 1, marginLeft: 14 },
  profileName: { fontWeight: '600' },
  profileEmail: { marginTop: 2 },
  section: { marginBottom: 20 },
  sectionTitle: {
    fontWeight: '600',
    marginBottom: 8,
    marginLeft: 4,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  card: { borderRadius: 16, borderWidth: 1, overflow: 'hidden' },
  row: { paddingVertical: 14, paddingHorizontal: 16, gap: 10 },
  rowHeader: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  rowLabel: { flex: 1 },
  rowHint: { lineHeight: 17 },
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
    paddingVertical: 14,
    borderRadius: 14,
    marginTop: 8,
    borderWidth: 1,
  },
  logoutText: { fontWeight: '600' },
  version: { textAlign: 'center', marginTop: 20 },
});
