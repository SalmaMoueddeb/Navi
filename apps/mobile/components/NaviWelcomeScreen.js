import React, { useEffect, useMemo, useRef } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, Animated, Easing,
  StatusBar, Platform,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';

import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import NaviMascot from './NaviMascot';
import naviVoice from './NaviVoice';

/**
 * The first screen anyone sees — and, since the mini-games now run before
 * login, the last one shown before we know anything about the user at all. It
 * therefore has to be readable on the accessible defaults alone.
 */
export default function NaviWelcomeScreen({ onGetStarted, onSkipToAuth }) {
  const fadeAnim = useRef(new Animated.Value(0)).current;
  const slideAnim = useRef(new Animated.Value(50)).current;
  const btnAnim = useRef(new Animated.Value(0)).current;

  const { tokens } = useNaviTheme();
  const { colors, gradients, reduceMotion, minTouchTarget } = tokens;
  const s = useMemo(() => makeStyles(tokens), [tokens]);

  useEffect(() => {
    if (reduceMotion) {
      // Land on the final state immediately. The content is the point; the
      // choreography is not, and for someone with vestibular sensitivity it is
      // actively unpleasant.
      fadeAnim.setValue(1);
      slideAnim.setValue(0);
      btnAnim.setValue(1);
    } else {
      Animated.sequence([
        Animated.parallel([
          Animated.timing(fadeAnim, { toValue: 1, duration: 1000, useNativeDriver: true }),
          Animated.timing(slideAnim, { toValue: 0, duration: 1000, easing: Easing.out(Easing.back(1.2)), useNativeDriver: true }),
        ]),
        Animated.timing(btnAnim, { toValue: 1, duration: 600, easing: Easing.out(Easing.ease), useNativeDriver: true }),
      ]).start();
    }

    const timer = setTimeout(() => {
      naviVoice.welcomeGreeting();
    }, reduceMotion ? 300 : 1200);

    return () => {
      clearTimeout(timer);
      naviVoice.stop();
    };
  }, [reduceMotion, fadeAnim, slideAnim, btnAnim]);

  const handleGetStarted = () => {
    naviVoice.stop();
    onGetStarted();
  };

  return (
    <LinearGradient colors={s.screenGradient} style={s.container}>
      <StatusBar barStyle={tokens.scheme === 'dark' ? 'light-content' : 'dark-content'} />

      <TouchableOpacity
        style={s.soundBtn}
        onPress={() => {
          const enabled = naviVoice.toggle();
          if (enabled) naviVoice.speak('Le son est activé !');
        }}
        accessibilityRole="button"
        accessibilityLabel={naviVoice.isEnabled ? 'Couper le son' : 'Activer le son'}
      >
        <Ionicons
          name={naviVoice.isEnabled ? 'volume-high-outline' : 'volume-mute-outline'}
          size={22}
          color={colors.primary}
        />
      </TouchableOpacity>

      <View style={s.deco1} />
      <View style={s.deco2} />
      <View style={s.deco3} />

      <Animated.View style={[s.content, { opacity: fadeAnim, transform: [{ translateY: slideAnim }] }]}>
        <NaviMascot size={180} mood="excited" style={{}} />

        <Text style={s.title}>Salut, moi c&apos;est Navi !</Text>
        <Text style={s.subtitle}>
          Je suis ton assistant personnel.{'\n'}
          Je rends le web accessible et adapté{'\n'}
          à tes besoins. Prêt à commencer ?
        </Text>

        <View style={s.features}>
          {[
            { emoji: '🔍', text: 'Adapte les sites web' },
            { emoji: '🎨', text: "Personnalise l'affichage" },
            { emoji: '🗣️', text: 'Guidage vocal' },
          ].map((f) => (
            <View key={f.text} style={s.featureRow}>
              <Text style={s.featureEmoji}>{f.emoji}</Text>
              <Text style={s.featureText}>{f.text}</Text>
            </View>
          ))}
        </View>
      </Animated.View>

      <Animated.View style={[s.bottomSection, { opacity: btnAnim }]}>
        <TouchableOpacity
          onPress={handleGetStarted}
          activeOpacity={0.85}
          accessibilityRole="button"
          accessibilityLabel="Commencer"
        >
          <LinearGradient
            colors={gradients.ethereal}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={[s.btn, { minHeight: minTouchTarget }]}
          >
            <Text style={s.btnText}>C&apos;est parti !</Text>
          </LinearGradient>
        </TouchableOpacity>
        {onSkipToAuth ? (
          <TouchableOpacity
            onPress={() => {
              naviVoice.stop();
              onSkipToAuth();
            }}
            style={{ marginTop: 12, minHeight: minTouchTarget, justifyContent: 'center' }}
            accessibilityRole="button"
            accessibilityLabel="Aller à la connexion"
          >
            <Text style={[s.terms, { textDecorationLine: 'underline' }]}>
              Déjà un compte ? Connexion
            </Text>
          </TouchableOpacity>
        ) : null}
        <Text style={s.terms}>Dis « Hey Navi » ou appuie pour continuer</Text>
      </Animated.View>
    </LinearGradient>
  );
}

function makeStyles(t) {
  const { colors: c, font, scheme } = t;

  return {
    // The soft wash behind the welcome. In dark it collapses towards the base
    // surface rather than inverting to a bright one.
    screenGradient:
      scheme === 'dark'
        ? [c.background, c.surface, c.surfaceAlt]
        : [c.background, c.surfaceAlt, c.surface],

    ...StyleSheet.create({
      container: { flex: 1 },
      content: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 },
      soundBtn: {
        position: 'absolute', top: Platform.OS === 'ios' ? 58 : 38, right: 20, zIndex: 10,
        width: Math.max(44, t.minTouchTarget), height: Math.max(44, t.minTouchTarget),
        borderRadius: Math.max(44, t.minTouchTarget) / 2,
        backgroundColor: c.surface,
        justifyContent: 'center', alignItems: 'center',
        borderWidth: 1, borderColor: c.cardBorder,
      },
      // Decorative only — never the sole carrier of anything, so they stay at
      // low opacity and are hidden from assistive technology by having no text.
      deco1: { position: 'absolute', top: -40, right: -40, width: 160, height: 160, borderRadius: 80, backgroundColor: c.glowPurple },
      deco2: { position: 'absolute', bottom: 100, left: -60, width: 200, height: 200, borderRadius: 100, backgroundColor: c.glowPink },
      deco3: { position: 'absolute', top: 120, left: -30, width: 80, height: 80, borderRadius: 40, backgroundColor: c.glowBlue },
      title: { fontSize: font(28), fontWeight: '700', color: c.textPrimary, marginTop: 16, textAlign: 'center' },
      subtitle: { fontSize: font(16), color: c.textSecondary, textAlign: 'center', lineHeight: font(24), marginTop: 10 },
      features: { marginTop: 32, gap: 14 },
      featureRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
      featureEmoji: { fontSize: font(20) },
      featureText: { fontSize: font(15), color: c.textSecondary, fontWeight: '500' },
      bottomSection: { paddingHorizontal: 32, paddingBottom: Platform.OS === 'ios' ? 50 : 30 },
      btn: { paddingVertical: 16, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
      btnText: { color: '#fff', fontSize: font(17), fontWeight: '600' },
      terms: { fontSize: font(12), color: c.textMuted, textAlign: 'center', marginTop: 12 },
    }),
  };
}
