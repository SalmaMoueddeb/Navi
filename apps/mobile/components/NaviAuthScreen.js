import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert,
  Animated,
  KeyboardAvoidingView, Platform, ScrollView, StatusBar,
  StyleSheet,
  Text, TextInput, TouchableOpacity,
  View
} from 'react-native';
import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import { supabase } from '../lib/supabase';
import NaviMascot from './NaviMascot';
import naviVoice from './NaviVoice';

export default function NaviAuthScreen({ onLogin }) {
  const { tokens } = useNaviTheme();
  const { colors, gradients } = tokens;
  const s = useMemo(() => makeStyles(tokens), [tokens]);

  const [mode, setMode] = useState('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [mood, setMood] = useState('happy');
  const [naviMessage, setNaviMessage] = useState('');
  const [loading, setLoading] = useState(false); // 👈 Loading state

  const fadeAnim = useRef(new Animated.Value(0)).current;
  const mascotScale = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    Animated.timing(fadeAnim, { toValue: 1, duration: 800, useNativeDriver: true }).start();
    updateNaviMessage();
    const timer = setTimeout(() => {
      naviVoice.authGreeting(mode);
    }, 500);
    return () => { clearTimeout(timer); naviVoice.stop(); };
  }, []);

  useEffect(() => {
    updateNaviMessage();
  }, [mode, email, password, name]);

  const updateNaviMessage = () => {
    if (mode === 'register' && !name && !email) {
      setNaviMessage("Enchanté ! Dis-moi ton prénom 😊");
      setMood('happy');
    } else if (mode === 'register' && name && !email) {
      setNaviMessage(`Super ${name} ! Maintenant ton email ✉️`);
      setMood('excited');
    } else if (mode === 'login' && !email) {
      setNaviMessage("Content de te revoir ! 👋");
      setMood('happy');
    } else if (email && !password) {
      setNaviMessage("Parfait ! Ton mot de passe maintenant 🔒");
      setMood('encouraging');
    } else if (email && password) {
      setNaviMessage("Tout est prêt, on y va ! 🚀");
      setMood('excited');
    } else {
      setNaviMessage(mode === 'login' ? "Connecte-toi pour commencer !" : "Crée ton compte Navi !");
      setMood('happy');
    }
  };

  const onFieldFocus = (field) => {
    naviVoice.authFieldFocus(field);
    if (field === 'password') {
      setMood('sleep');
      setNaviMessage("Je ne regarde pas, promis ! 🙈");
      Animated.sequence([
        Animated.timing(mascotScale, { toValue: 0.9, duration: 200, useNativeDriver: true }),
        Animated.timing(mascotScale, { toValue: 1, duration: 200, useNativeDriver: true }),
      ]).start();
    }
  };

  const onFieldBlur = () => {
    updateNaviMessage();
  };

  // 👈 Integrated real Supabase auth logic
  const onSubmit = async () => {
    if (!email || !password || (mode === 'register' && !name)) {
      Alert.alert("Oups", "Remplis tous les champs s'il te plaît !");
      return;
    }

    setLoading(true);

    try {
      if (mode === 'register') {
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: {
            data: { full_name: name },
          },
        });

        if (error) throw error;

        setMood('love');
        setNaviMessage("Compte créé ! Vérifie tes emails ✉️");
        naviVoice.authSuccess();
        
        if (data?.session) {
          setTimeout(() => onLogin?.(), 1500);
        }
      } else {
        const { data, error } = await supabase.auth.signInWithPassword({
          email,
          password,
        });

        if (error) throw error;

        setMood('love');
        setNaviMessage("Bienvenue dans l'aventure ! 💜");
        naviVoice.authSuccess();
        setTimeout(() => onLogin?.(), 1500);
      }
    } catch (error) {
      setMood('sleep');
      setNaviMessage("Oups, une erreur est survenue...");
      Alert.alert("Erreur d'authentification", error.message);
    } finally {
      setLoading(false);
    }
  };

  const switchMode = (newMode) => {
    setMode(newMode);
    naviVoice.stop();
    setTimeout(() => naviVoice.authGreeting(newMode), 300);
  };

  return (
    <KeyboardAvoidingView style={s.container} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <StatusBar barStyle={tokens.scheme === 'dark' ? 'light-content' : 'dark-content'} />
      <LinearGradient
        colors={[colors.background, colors.surfaceAlt, colors.surface]}
        style={s.gradient}
      >
        <ScrollView contentContainerStyle={s.scroll} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          <Animated.View style={[s.mascotWrap, { transform: [{ scale: mascotScale }] }]}>
            <NaviMascot size={120} mood={mood} style={{}} />
          </Animated.View>

          {/* Speech bubble */}
          <View style={s.speechBubble}>
            <Text style={s.speechText}>{naviMessage}</Text>
            <View style={s.speechArrow} />
          </View>

          {/* Tabs */}
          <View style={s.tabs}>
            <TouchableOpacity style={[s.tab, mode === 'login' && s.tabActive]} onPress={() => switchMode('login')}>
              <Text style={[s.tabText, mode === 'login' && s.tabTextActive]}>Connexion</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[s.tab, mode === 'register' && s.tabActive]} onPress={() => switchMode('register')}>
              <Text style={[s.tabText, mode === 'register' && s.tabTextActive]}>Inscription</Text>
            </TouchableOpacity>
          </View>

          {/* Form */}
          <View style={s.form}>
            {mode === 'register' && (
              <View style={s.inputWrap}>
                <Ionicons name="person-outline" size={18} color={colors.primary} style={s.inputIcon} />
                <TextInput style={s.input} placeholder="Ton prénom" placeholderTextColor={colors.textMuted} value={name} onChangeText={setName} autoCapitalize="words" onFocus={() => onFieldFocus('name')} onBlur={onFieldBlur} accessibilityLabel="Ton prénom" />
              </View>
            )}
            <View style={s.inputWrap}>
              <Ionicons name="mail-outline" size={18} color={colors.primary} style={s.inputIcon} />
              <TextInput style={s.input} placeholder="Email" placeholderTextColor={colors.textMuted} value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoComplete="email" onFocus={() => onFieldFocus('email')} onBlur={onFieldBlur} accessibilityLabel="Adresse email" />
            </View>
            <View style={s.inputWrap}>
              <Ionicons name="lock-closed-outline" size={18} color={colors.primary} style={s.inputIcon} />
              <TextInput style={s.input} placeholder="Mot de passe" placeholderTextColor={colors.textMuted} value={password} onChangeText={setPassword} secureTextEntry={!showPassword} onFocus={() => onFieldFocus('password')} onBlur={onFieldBlur} accessibilityLabel="Mot de passe" />
              <TouchableOpacity
                onPress={() => setShowPassword(!showPassword)}
                style={s.eyeBtn}
                accessibilityRole="button"
                accessibilityLabel={showPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
              >
                <Ionicons name={showPassword ? 'eye-outline' : 'eye-off-outline'} size={18} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            {mode === 'login' && (
              <TouchableOpacity style={s.forgotBtn}><Text style={s.forgotText}>Mot de passe oublié ?</Text></TouchableOpacity>
            )}

            <TouchableOpacity onPress={onSubmit} activeOpacity={0.85} disabled={loading} style={{ marginTop: 8 }}>
              <LinearGradient colors={gradients.ethereal} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={s.submitBtn}>
                {loading ? (
                  <ActivityIndicator color="#fff" />
                ) : (
                  <Text style={s.submitText}>{mode === 'login' ? 'Se connecter' : 'Créer mon compte'}</Text>
                )}
              </LinearGradient>
            </TouchableOpacity>

            <View style={s.divider}>
              <View style={s.dividerLine} /><Text style={s.dividerText}>ou</Text><View style={s.dividerLine} />
            </View>

            <View style={s.socialRow}>
              <TouchableOpacity style={s.socialBtn} accessibilityRole="button" accessibilityLabel="Continuer avec Google">
                <Ionicons name="logo-google" size={20} color={colors.textSecondary} />
              </TouchableOpacity>
              <TouchableOpacity style={s.socialBtn} accessibilityRole="button" accessibilityLabel="Continuer avec Apple">
                <Ionicons name="logo-apple" size={20} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>
          </View>
        </ScrollView>
      </LinearGradient>
    </KeyboardAvoidingView>
  );
}

/**
 * This is the screen the mini-games exist to improve.
 *
 * It has the most typing and the smallest targets in the app, and it is now
 * shown AFTER the games, so by the time a user reaches it their measured
 * touch-target and text-size adaptation is already active. Every control here
 * therefore sizes from `minTouchTarget` rather than from a fixed number —
 * hardcoding 44 would throw away the whole point of measuring.
 */
function makeStyles(t) {
  const { colors: c, font, minTouchTarget: tap } = t;

  return StyleSheet.create({
    container: { flex: 1 },
    gradient: { flex: 1 },
    scroll: { paddingHorizontal: 28, paddingTop: Platform.OS === 'ios' ? 70 : 50, paddingBottom: 40, alignItems: 'center' },
    mascotWrap: { marginBottom: 8 },
    speechBubble: {
      backgroundColor: c.surface, paddingHorizontal: 20, paddingVertical: 12, borderRadius: 20,
      marginBottom: 24, maxWidth: '85%', borderWidth: 1, borderColor: c.cardBorder,
    },
    speechText: { fontSize: font(15), color: c.textPrimary, textAlign: 'center', lineHeight: font(21) },
    speechArrow: {
      position: 'absolute', top: -8, alignSelf: 'center', width: 0, height: 0,
      borderLeftWidth: 8, borderRightWidth: 8, borderBottomWidth: 8,
      borderLeftColor: 'transparent', borderRightColor: 'transparent', borderBottomColor: c.surface,
    },
    tabs: {
      flexDirection: 'row', backgroundColor: c.surfaceAlt, borderRadius: 14,
      padding: 4, marginBottom: 24, width: '100%',
    },
    tab: { flex: 1, minHeight: tap, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
    tabActive: { backgroundColor: c.surface, borderWidth: 1, borderColor: c.cardBorder },
    tabText: { fontSize: font(14), fontWeight: '500', color: c.textSecondary },
    tabTextActive: { color: c.primary, fontWeight: '700' },
    form: { width: '100%', gap: 14 },
    inputWrap: {
      flexDirection: 'row', alignItems: 'center', backgroundColor: c.surface, borderRadius: 14,
      paddingHorizontal: 14, borderWidth: 1, borderColor: c.cardBorder, minHeight: tap + 8,
    },
    inputIcon: { marginRight: 10 },
    input: { flex: 1, fontSize: font(15), color: c.textPrimary, paddingVertical: 14 },
    eyeBtn: { minWidth: tap, minHeight: tap, alignItems: 'center', justifyContent: 'center' },
    forgotBtn: { alignSelf: 'flex-end', minHeight: tap, justifyContent: 'center' },
    forgotText: { fontSize: font(13), color: c.primary, fontWeight: '600' },
    submitBtn: { minHeight: tap + 8, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
    submitText: { color: '#fff', fontSize: font(16), fontWeight: '600' },
    divider: { flexDirection: 'row', alignItems: 'center', gap: 12, marginVertical: 8 },
    dividerLine: { flex: 1, height: 1, backgroundColor: c.cardBorder },
    dividerText: { fontSize: font(13), color: c.textMuted },
    socialRow: { flexDirection: 'row', justifyContent: 'center', gap: 16 },
    socialBtn: {
      width: Math.max(52, tap), height: Math.max(52, tap), borderRadius: 14,
      backgroundColor: c.surface, justifyContent: 'center', alignItems: 'center',
      borderWidth: 1, borderColor: c.cardBorder,
    },
  });
}