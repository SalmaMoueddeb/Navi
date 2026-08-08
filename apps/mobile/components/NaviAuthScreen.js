import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert,
  Animated,
  KeyboardAvoidingView, Platform, ScrollView, StatusBar,
  StyleSheet,
  Text, TextInput, TouchableOpacity,
  useWindowDimensions,
  View
} from 'react-native';
import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import { supabase } from '../lib/supabase';
import {
  isAffirmative,
  isReadyAfterTyping,
  isTypingRequest,
  looksUsable,
  nextStep,
  passwordLengthConfirm,
  readBackFor,
  spokenToEmail,
  spokenToPassword,
} from '@/services/calculations/voiceAuthFlow';
import { isNegative, markVoicePreferred } from '@/services/naviVoiceSession';
import { correctAuthField } from '@/services/voice/correctUtterance';
import { AUTH_CONTEXT_BIAS } from '@/services/voice/voxtralTranscribe';
import { buildNaviType } from '@/constants/naviFonts';
import { NaviRadii } from '@/constants/naviDesignSystem';
import NaviOrb from './ui/NaviOrb';
import NaviScreenBackground from './ui/NaviScreenBackground';
import naviVoice from './NaviVoice';

/** Voxtral first for auth dictation (email, name, oui/non). Password stays on-device. */
function authVoiceListen(extra = {}) {
  const secret = !!extra.secret;
  return {
    preferVoxtral: !secret,
    voxtralPurpose: secret ? undefined : 'auth',
    voxtralBias: secret ? undefined : AUTH_CONTEXT_BIAS,
    silenceMs: 6000,
    ...extra,
    ...(secret ? { preferVoxtral: false } : {}),
  };
}

const NaviAuthScreen = forwardRef(function NaviAuthScreen({ onLogin }, ref) {
  const { tokens } = useNaviTheme();
  const { colors, gradients } = tokens;
  const s = useMemo(() => makeStyles(tokens), [tokens]);
  const windowSize = useWindowDimensions();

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
  const [voiceGuiding, setVoiceGuiding] = useState(false);
  const voiceValues = useRef({ name: '', email: '', password: '' });
  const voiceCancelled = useRef(false);
  const authSucceeded = useRef(false);
  const passwordInputRef = useRef(null);
  const passwordLiveRef = useRef('');

  useEffect(() => {
    Animated.timing(fadeAnim, { toValue: 1, duration: 800, useNativeDriver: true }).start();
    updateNaviMessage();
    // No unsolicited greeting — wait for « Navi » or « Faire à la voix ».
  }, []);

  useEffect(() => {
    if (authSucceeded.current) return;
    updateNaviMessage();
  }, [mode, email, password, name]);

  // ── Voice-guided sign-in ───────────────────
  //
  // Consent is owned by `naviVoice.activateVoiceInteraction`. This screen only
  // runs the field-by-field guide after voice is accepted.
  //
  // THE PASSWORD IS DICTATABLE — your decision, and the reason is real: a user
  // who cannot type a long password on a phone keyboard is otherwise locked out
  // of their own account. The flow module marks it `secret`, which means the
  // recogniser is asked to stay on-device and the value is never read back,
  // never logged, and never put in an accessibility label.
  const stopVoiceGuide = useCallback(() => {
    voiceCancelled.current = true;
    setVoiceGuiding(false);
    naviVoice.stop();
    naviVoice.cancelDictation();
    naviVoice.endGuidedMicSession();
  }, []);

  const switchMode = useCallback((newMode) => {
    if (loading || authSucceeded.current) return;
    setMode(newMode);
    naviVoice.stop();
  }, [loading]);

  const submitWithValues = useCallback(
    async ({ email: e, password: p, name: n, mode: m }) => {
      if (!e || !p || (m === 'register' && !n)) {
        await naviVoice.speak('Il me manque encore des informations.');
        Alert.alert('Oups', "Remplis tous les champs s'il te plaît !");
        return;
      }

      // Stop the field guide before success TTS so it cannot retry "mot de passe".
      stopVoiceGuide();
      setLoading(true);
      try {
        if (m === 'register') {
          const { data, error } = await supabase.auth.signUp({
            email: e,
            password: p,
            options: { data: { full_name: n } },
          });
          if (error) throw error;
          authSucceeded.current = true;
          setMood('love');
          setNaviMessage('Compte créé ! Vérifie tes emails ✉️');
          await naviVoice.authSuccess();
          if (data?.session) setTimeout(() => onLogin?.(), 800);
        } else {
          const { error } = await supabase.auth.signInWithPassword({
            email: e,
            password: p,
          });
          if (error) throw error;
          authSucceeded.current = true;
          setMood('love');
          setNaviMessage("Bienvenue dans l'aventure ! 💜");
          await naviVoice.authSuccess();
          setTimeout(() => onLogin?.(), 800);
        }
      } catch (error) {
        authSucceeded.current = false;
        setMood('sleep');
        setNaviMessage('Oups, une erreur est survenue...');
        await naviVoice.speak(
          'La connexion a échoué. Vérifiez vos identifiants, ou réessayez à la voix.'
        );
        Alert.alert("Erreur d'authentification", error.message);
      } finally {
        setLoading(false);
      }
    },
    [onLogin, stopVoiceGuide]
  );

  const runFieldGuide = useCallback(async () => {
    markVoicePreferred();
    const onDeviceReady = await naviVoice.isOnDeviceAvailable();

    for (let turn = 0; turn < 16; turn += 1) {
      if (voiceCancelled.current) return;

      const step = nextStep({
        mode,
        values: voiceValues.current,
        onDeviceReady,
      });

      if (step.done) {
        await naviVoice.speak(step.say || 'Parfait, je vous connecte.');
        if (voiceCancelled.current) return;
        setVoiceGuiding(false);
        const submitEmail = voiceValues.current.email;
        const submitPassword = voiceValues.current.password;
        const submitName = voiceValues.current.name;
        if (submitEmail) setEmail(submitEmail);
        if (submitPassword) setPassword(submitPassword);
        if (submitName) setName(submitName);
        await submitWithValues({
          email: submitEmail,
          password: submitPassword,
          name: submitName,
          mode,
        });
        return;
      }

      const fieldRetries = 2;
      const isPassword = step.field === 'password';

      // Spec: never upload password audio — if on-device STT is missing, type it.
      if (isPassword && !onDeviceReady) {
        await naviVoice.speak(
          "La reconnaissance hors ligne n'est pas disponible. Tapez votre mot de passe, puis dites « prêt »."
        );
        setShowPassword(false);
        setTimeout(() => passwordInputRef.current?.focus?.(), 300);
        const ready = await naviVoice.speakThenListen({
          say: '',
          retries: 2,
          quietEmptyRetries: 1,
          emptyPrompt: "Dites « prêt » quand le mot de passe est tapé.",
          ...authVoiceListen(),
        });
        if (voiceCancelled.current) return;
        if (!isReadyAfterTyping(ready.text) && !isAffirmative(ready.text)) {
          await naviVoice.speak('On réessaie le mot de passe.');
          continue;
        }
        const livePassword = String(passwordLiveRef.current || password || '').trim();
        if (!livePassword) {
          await naviVoice.speak("Je n'ai pas trouvé de mot de passe. On réessaie.");
          continue;
        }
        voiceValues.current.password = livePassword;
        setPassword(livePassword);
        const lengthConfirm = passwordLengthConfirm(livePassword);
        const confirm = await naviVoice.speakThenListen({
          say: lengthConfirm,
          retries: 1,
          quietEmptyRetries: 1,
          emptyPrompt: 'Dites oui ou non.',
          ...authVoiceListen(),
        });
        if (voiceCancelled.current) return;
        if (!confirm.ok || isNegative(confirm.text) || !isAffirmative(confirm.text)) {
          await naviVoice.speak('D’accord, on recommence le mot de passe.');
          voiceValues.current.password = '';
          setPassword('');
          continue;
        }
        continue;
      }

      let heard = await naviVoice.speakThenListen({
        say: step.say,
        onDevice: step.onDevice,
        secret: !!step.secret,
        retries: fieldRetries,
        quietEmptyRetries: 1,
        silenceMs: isPassword ? 6000 : 6000,
        noSpeechTimeoutMs: isPassword ? 15000 : undefined,
        dictationTimeoutMs: isPassword ? 25000 : undefined,
        emptyPrompt:
          step.field === 'email'
            ? 'Je vous écoute. Épellez votre email lentement.'
            : 'Je vous écoute. Ou dites « taper » pour le clavier.',
        ...authVoiceListen({ secret: !!step.secret, onDevice: step.onDevice }),
      });
      if (voiceCancelled.current) return;

      if (
        !heard.ok &&
        (heard.reason === 'unavailable' || heard.reason === 'permission_denied')
      ) {
        await naviVoice.speak(
          heard.reason === 'permission_denied'
            ? "Navi a besoin du micro et de la reconnaissance vocale. Ouvre les réglages de l'application."
            : "La dictée vocale nécessite l'application installée, pas Expo Go."
        );
        continue;
      }

      if (!heard.ok && step.onDevice && !isPassword) {
        await naviVoice.speak(
          'Je réessaie sans le mode hors ligne. Si ça échoue, installe la reconnaissance vocale française dans les réglages du téléphone.'
        );
        heard = await naviVoice.speakThenListen({
          say: step.say,
          onDevice: false,
          secret: false,
          retries: 1,
          quietEmptyRetries: 0,
          emptyPrompt: 'Je vous écoute.',
          ...authVoiceListen({ secret: false, onDevice: false }),
        });
        if (voiceCancelled.current) return;
      }

      if (!heard.ok && isPassword && step.onDevice) {
        await naviVoice.speak(
          "Je n'ai pas entendu le mot de passe. Tapez-le au clavier, ou dites « taper »."
        );
        continue;
      }

      // Password: optional keyboard path (« taper »).
      if (step.field === 'password' && isTypingRequest(heard.text)) {
        await naviVoice.speak(
          "D'accord, tapez votre mot de passe. Dites « prêt » quand vous avez fini."
        );
        setShowPassword(false);
        setTimeout(() => passwordInputRef.current?.focus?.(), 300);
        const ready = await naviVoice.speakThenListen({
          say: '',
          retries: 2,
          quietEmptyRetries: 1,
          emptyPrompt: "Dites « prêt » quand le mot de passe est tapé.",
          ...authVoiceListen(),
        });
        if (voiceCancelled.current) return;
        if (!isReadyAfterTyping(ready.text) && !isAffirmative(ready.text)) {
          await naviVoice.speak('On réessaie le mot de passe.');
          continue;
        }
        const livePassword = String(passwordLiveRef.current || password || '').trim();
        if (!livePassword) {
          await naviVoice.speak("Je n'ai pas trouvé de mot de passe. On réessaie.");
          continue;
        }
        voiceValues.current.password = livePassword;
        setPassword(livePassword);
        const lengthConfirm = passwordLengthConfirm(livePassword);
        const confirm = await naviVoice.speakThenListen({
          say: lengthConfirm,
          retries: 1,
          quietEmptyRetries: 1,
          emptyPrompt: 'Dites oui ou non.',
          ...authVoiceListen(),
        });
        if (voiceCancelled.current) return;
        if (!confirm.ok || isNegative(confirm.text) || !isAffirmative(confirm.text)) {
          await naviVoice.speak('D’accord, on recommence le mot de passe.');
          voiceValues.current.password = '';
          setPassword('');
          continue;
        }
        continue;
      }

      // Local heuristic first, then LLM field correction (falls back to heuristic).
      let value =
        step.field === 'email'
          ? spokenToEmail(heard.text)
          : step.field === 'password'
            ? spokenToPassword(heard.text)
            : String(heard.text || '').trim();

      const isSecret = step.field === 'password';

      if (heard.ok && value && !isSecret) {
        try {
          const corrected = await correctAuthField(step.field, heard.text, {
            timeoutMs: 4000,
          });
          if (corrected) {
            if (step.field === 'email') {
              value = spokenToEmail(corrected) || value;
            } else {
              value = String(corrected).trim() || value;
            }
          }
        } catch {
          // Keep heuristic value.
        }
      }

      if (step.field === 'password') {
        value = spokenToPassword(value);
      }

      if (!heard.ok || !looksUsable(step.field, value)) {
        await naviVoice.speak(
          step.field === 'password'
            ? "Je n'ai pas bien entendu votre mot de passe. Dictez-le à nouveau, ou dites « taper » pour le clavier."
            : "Je n'ai pas bien entendu. On réessaie ce champ."
        );
        continue;
      }

      if (step.readBack) {
        const confirmation = readBackFor(step.field, value);
        const confirm = await naviVoice.speakThenListen({
          say: confirmation,
          retries: 1,
          quietEmptyRetries: 1,
          emptyPrompt: 'Dites oui ou non.',
          ...authVoiceListen(),
        });
        if (voiceCancelled.current) return;
        if (!confirm.ok || isNegative(confirm.text)) {
          await naviVoice.speak('D’accord, on recommence ce champ.');
          continue;
        }
        if (!isAffirmative(confirm.text)) {
          const again = await naviVoice.speakThenListen({
            say: 'Dites oui pour confirmer, ou non pour recommencer.',
            retries: 0,
            quietEmptyRetries: 1,
            ...authVoiceListen(),
          });
          if (voiceCancelled.current) return;
          if (!isAffirmative(again.text)) {
            await naviVoice.speak('D’accord, on recommence ce champ.');
            continue;
          }
        }
      } else if (step.confirmLength) {
        const lengthConfirm = passwordLengthConfirm(value);
        const confirm = await naviVoice.speakThenListen({
          say: lengthConfirm,
          retries: 1,
          quietEmptyRetries: 1,
          emptyPrompt: 'Dites oui ou non.',
          ...authVoiceListen(),
        });
        if (voiceCancelled.current) return;
        if (!confirm.ok || isNegative(confirm.text) || !isAffirmative(confirm.text)) {
          await naviVoice.speak('D’accord, on recommence le mot de passe.');
          continue;
        }
      }

      voiceValues.current[step.field] = value;
      if (step.field === 'name') setName(value);
      else if (step.field === 'email') setEmail(value);
      else if (step.field === 'password') {
        passwordLiveRef.current = value;
        setPassword(value);
      }
    }

    setVoiceGuiding(false);
  }, [
    loading,
    mode,
    name,
    email,
    password,
    submitWithValues,
  ]);

  const runVoiceGuide = useCallback(async () => {
    if (loading || authSucceeded.current) return;
    if (voiceGuiding) {
      stopVoiceGuide();
      return;
    }

    voiceCancelled.current = false;
    setVoiceGuiding(true);
    voiceValues.current = { name, email, password };

    const result = await naviVoice.activateVoiceInteraction({
      onAccepted: async () => {
        await naviVoice.beginGuidedMicSession();
        try {
          await runFieldGuide();
        } finally {
          naviVoice.endGuidedMicSession();
        }
      },
    });

    if (result !== 'accepted') {
      setVoiceGuiding(false);
      updateNaviMessage();
    }
  }, [
    voiceGuiding,
    stopVoiceGuide,
    loading,
    name,
    email,
    password,
    runFieldGuide,
  ]);

  useImperativeHandle(
    ref,
    () => ({
      startVoiceGuide: () => {
        if (loading || authSucceeded.current || voiceGuiding) return;
        runVoiceGuide();
      },
      stopVoiceGuide,
      isBusy: () => !!(loading || voiceGuiding || authSucceeded.current),
      switchMode: (next) => switchMode(next),
      getMode: () => mode,
    }),
    [voiceGuiding, runVoiceGuide, stopVoiceGuide, mode, switchMode, loading]
  );

  useEffect(
    () => () => {
      voiceCancelled.current = true;
      naviVoice.cancelDictation();
      naviVoice.stop();
    },
    []
  );

  const updateNaviMessage = () => {
    if (authSucceeded.current) return;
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

  const onSubmit = async () => {
    await submitWithValues({ email, password, name, mode });
  };

  return (
    <KeyboardAvoidingView style={s.container} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <StatusBar barStyle={tokens.scheme === 'dark' ? 'light-content' : 'dark-content'} />
      <NaviScreenBackground box={windowSize} />
      <View style={s.gradient}>
        <ScrollView contentContainerStyle={s.scroll} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          <Animated.View style={[s.mascotWrap, { transform: [{ scale: mascotScale }] }]}>
            {/* The orb's mode mirrors what Navi is doing in the voice guide, so
                the same status channel works here as everywhere else. */}
            <NaviOrb
              size={130}
              mode={
                voiceGuiding ? 'listening' : mood === 'thinking' ? 'thinking' : mood === 'happy' ? 'speaking' : 'idle'
              }
            />
          </Animated.View>

          {/* What Navi is saying — the same frosted bubble the chat uses, so the
              voice guide reads as the same conversation, not a form hint. */}
          <View style={s.speechBubble} accessibilityLiveRegion="polite">
            <Text style={s.speechText}>{naviMessage}</Text>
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
            {/* Voice-guided sign-in. Offered, never imposed: the fields below
                stay fully usable by typing, which also matters because
                `expo-speech-recognition` does not exist in Expo Go. */}
            <TouchableOpacity
              style={[s.voiceGuideBtn, voiceGuiding && s.voiceGuideBtnActive]}
              onPress={runVoiceGuide}
              accessibilityRole="button"
              accessibilityLabel={
                voiceGuiding
                  ? 'Arrêter la saisie vocale'
                  : 'Se connecter à la voix, ou dites Hey Navi'
              }
              accessibilityState={{ busy: voiceGuiding }}
            >
              <Ionicons
                name={voiceGuiding ? 'stop-circle' : 'mic'}
                size={20}
                color={voiceGuiding ? colors.textOnPrimary : colors.primary}
              />
              <Text style={[s.voiceGuideText, voiceGuiding && s.voiceGuideTextActive]}>
                {voiceGuiding ? 'Navi vous écoute — appuyez pour arrêter' : 'Faire à la voix'}
              </Text>
            </TouchableOpacity>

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
              <TextInput
                ref={passwordInputRef}
                style={s.input}
                placeholder="Mot de passe"
                placeholderTextColor={colors.textMuted}
                value={password}
                onChangeText={(t) => {
                  passwordLiveRef.current = t;
                  setPassword(t);
                }}
                secureTextEntry={!showPassword}
                onFocus={() => onFieldFocus('password')}
                onBlur={onFieldBlur}
                accessibilityLabel="Mot de passe"
              />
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

            {/* The same paint as a message you send in chat — `gradients.action`
                on the 135° diagonal, not the pale `ethereal` ramp this used.
                Both are "the button you press to say yes", and one of them was
                washing out: ethereal runs #EDE7FF → #7C5CFF, so white text sat
                on a near-white first stop. */}
            <TouchableOpacity onPress={onSubmit} activeOpacity={0.85} disabled={loading} style={{ marginTop: 8 }}>
              <LinearGradient
                colors={gradients.action}
                locations={gradients.actionLocations}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={s.submitBtn}
              >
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
      </View>
    </KeyboardAvoidingView>
  );
});

export default NaviAuthScreen;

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
  const { colors: c, surfaces: sf, font, minTouchTarget: tap, fonts: f } = t;
  const naviType = buildNaviType(f);

  return StyleSheet.create({
    container: { flex: 1 },
    gradient: { flex: 1 },
    scroll: {
      paddingHorizontal: 26,
      paddingTop: Platform.OS === 'ios' ? 64 : 46,
      paddingBottom: 40,
      alignItems: 'center',
    },
    mascotWrap: { marginBottom: 6 },

    // Navi's own bubble, matching the chat's: frosted glass, 26pt with the
    // corner nearest the speaker at 8pt.
    speechBubble: {
      backgroundColor: sf.glass,
      paddingHorizontal: 18,
      paddingVertical: 15,
      borderRadius: 26,
      borderBottomLeftRadius: 8,
      marginBottom: 22,
      maxWidth: '92%',
      borderWidth: StyleSheet.hairlineWidth * 2,
      borderColor: sf.glassBorder,
    },
    speechText: {
      ...naviType.body,
      fontSize: font(15),
      color: c.textPrimary,
      textAlign: 'center',
      lineHeight: font(22),
    },

    tabs: {
      flexDirection: 'row',
      gap: 6,
      backgroundColor: sf.glassSoft,
      borderRadius: 20,
      borderWidth: StyleSheet.hairlineWidth * 2,
      borderColor: sf.glassBorder,
      padding: 5,
      marginBottom: 22,
      width: '100%',
    },
    tab: {
      flex: 1,
      minHeight: Math.max(42, tap - 2),
      borderRadius: 16,
      alignItems: 'center',
      justifyContent: 'center',
    },
    tabActive: {
      backgroundColor: sf.glassStrong,
      borderWidth: StyleSheet.hairlineWidth * 2,
      borderColor: sf.glassStrongBorder,
    },
    tabText: { fontFamily: f.semibold, fontSize: font(13.5), color: c.textSecondary },
    tabTextActive: { fontFamily: f.extrabold, color: c.accent },

    form: { width: '100%', gap: 13 },
    voiceGuideBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      minHeight: tap,
      paddingHorizontal: 18,
      borderRadius: NaviRadii.pill,
      backgroundColor: sf.glass,
      borderWidth: StyleSheet.hairlineWidth * 2,
      borderColor: c.accent,
    },
    // Listening changes the icon as well as the fill, so the state is not
    // carried on colour alone.
    voiceGuideBtnActive: { backgroundColor: c.primary, borderColor: c.primary },
    voiceGuideText: { fontFamily: f.bold, color: c.accent, fontSize: font(14.5) },
    voiceGuideTextActive: { color: c.textOnPrimary },

    inputWrap: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: sf.glass,
      borderRadius: NaviRadii.lg,
      paddingHorizontal: 16,
      borderWidth: StyleSheet.hairlineWidth * 2,
      borderColor: sf.glassBorder,
      minHeight: tap + 10,
    },
    inputIcon: { marginRight: 10 },
    input: {
      flex: 1,
      fontFamily: f.medium,
      fontSize: font(15),
      color: c.textPrimary,
      paddingVertical: 14,
    },
    eyeBtn: { minWidth: tap, minHeight: tap, alignItems: 'center', justifyContent: 'center' },
    forgotBtn: { alignSelf: 'flex-end', minHeight: tap, justifyContent: 'center' },
    forgotText: { fontFamily: f.bold, fontSize: font(13), color: c.accent },

    submitBtn: {
      minHeight: Math.max(56, tap + 8),
      borderRadius: NaviRadii.pill,
      alignItems: 'center',
      justifyContent: 'center',
    },
    submitText: { color: '#fff', fontFamily: f.bold, fontSize: font(16) },

    divider: { flexDirection: 'row', alignItems: 'center', gap: 12, marginVertical: 8 },
    dividerLine: { flex: 1, height: StyleSheet.hairlineWidth * 2, backgroundColor: sf.hairline },
    dividerText: { fontFamily: f.semibold, fontSize: font(12.5), color: c.textMuted },

    socialRow: { flexDirection: 'row', justifyContent: 'center', gap: 14 },
    socialBtn: {
      width: Math.max(54, tap), height: Math.max(54, tap), borderRadius: NaviRadii.md,
      backgroundColor: sf.glass, justifyContent: 'center', alignItems: 'center',
      borderWidth: StyleSheet.hairlineWidth * 2, borderColor: sf.glassBorder,
    },
  });
}