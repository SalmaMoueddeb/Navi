import React, { useEffect, useMemo, useRef } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, Animated, Easing,
  StatusBar, Platform, useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import { buildNaviType } from '@/constants/naviFonts';
import GradientButton from './ui/GradientButton';
import NaviOrb from './ui/NaviOrb';
import NaviScreenBackground from './ui/NaviScreenBackground';
import naviVoice from './NaviVoice';

/**
 * The first screen anyone sees — and, since the mini-games now run before
 * login, the last one shown before we know anything about the user at all. It
 * therefore has to be readable on the accessible defaults alone.
 *
 * This is the design's first onboarding beat: the orb at its largest, the
 * product introducing itself in the first person, and exactly one thing to
 * press. Nothing asks the user to classify themselves — that is the whole
 * argument of the product, and putting a disability picker here would
 * contradict the sentence directly underneath it.
 */
export default function NaviWelcomeScreen({ onGetStarted, onSkipToAuth }) {
  const fadeAnim = useRef(new Animated.Value(0)).current;
  const slideAnim = useRef(new Animated.Value(50)).current;
  const btnAnim = useRef(new Animated.Value(0)).current;

  const { tokens } = useNaviTheme();
  const { colors, reduceMotion } = tokens;
  const s = useMemo(() => makeStyles(tokens), [tokens]);
  const window = useWindowDimensions();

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
      // No unsolicited greeting — wait for « Navi » or the mic.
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
    <View style={s.container}>
      <NaviScreenBackground box={window} />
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
          name={naviVoice.isEnabled ? 'volume-high' : 'volume-mute'}
          size={20}
          color={colors.accent}
        />
      </TouchableOpacity>

      {/* The design's step indicator. Three beats: hello, the mini-games, then
          the account. This is the first. */}
      <View style={s.dots}>
        {[0, 1, 2].map((i) => (
          <View key={i} style={[s.dot, i === 0 ? s.dotActive : null]} />
        ))}
      </View>

      <Animated.View style={[s.content, { opacity: fadeAnim, transform: [{ translateY: slideAnim }] }]}>
        <NaviOrb size={188} mode="idle" />

        <Text style={s.title}>Salut, moi c&apos;est Navi !</Text>
        <Text style={s.subtitle}>
          Je ne vais pas te demander de choisir un handicap, ni de fouiller dans un menu de
          réglages. Je regarde simplement comment tu aimes te servir des choses — et je réorganise
          le web autour de ça.
        </Text>

        <View style={s.features}>
          {[
            { icon: 'globe-outline', text: 'Adapte les sites web' },
            { icon: 'color-palette-outline', text: "Personnalise l'affichage" },
            { icon: 'mic-outline', text: 'Guidage vocal' },
          ].map((f) => (
            <View key={f.text} style={s.featureRow}>
              <Ionicons name={f.icon} size={17} color={colors.accent} />
              <Text style={s.featureText}>{f.text}</Text>
            </View>
          ))}
        </View>
      </Animated.View>

      <Animated.View style={[s.bottomSection, { opacity: btnAnim }]}>
        <GradientButton
          label="C'est parti !"
          onPress={handleGetStarted}
          accessibilityHint="Commence les quatre mini-jeux, environ deux minutes"
        />
        {onSkipToAuth ? (
          <TouchableOpacity
            onPress={() => {
              naviVoice.stop();
              onSkipToAuth();
            }}
            style={s.skip}
            accessibilityRole="button"
            accessibilityLabel="Aller à la connexion"
          >
            <Text style={s.skipText}>Déjà un compte ? Connexion</Text>
          </TouchableOpacity>
        ) : null}
        <Text style={s.terms}>Dis « Hey Navi » ou appuie pour continuer</Text>
      </Animated.View>
    </View>
  );
}

function makeStyles(t) {
  const { colors: c, surfaces: sf, font, minTouchTarget: tap, fonts: f } = t;
  const naviType = buildNaviType(f);

  return StyleSheet.create({
    container: { flex: 1 },
    content: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 26 },
    soundBtn: {
      position: 'absolute', top: Platform.OS === 'ios' ? 58 : 38, right: 20, zIndex: 10,
      width: Math.max(44, tap), height: Math.max(44, tap),
      borderRadius: Math.max(44, tap) / 2,
      backgroundColor: sf.glass,
      justifyContent: 'center', alignItems: 'center',
      borderWidth: StyleSheet.hairlineWidth * 2, borderColor: sf.glassBorder,
    },

    dots: {
      position: 'absolute', top: Platform.OS === 'ios' ? 74 : 54, left: 26,
      flexDirection: 'row', gap: 6, zIndex: 5,
    },
    dot: { height: 4, width: 10, borderRadius: 999, backgroundColor: sf.barIdle },
    dotActive: { width: 26, backgroundColor: c.accent },

    title: {
      ...naviType.displayXL,
      fontSize: font(34), lineHeight: font(36),
      color: c.textPrimary, marginTop: 18, textAlign: 'center',
    },
    subtitle: {
      fontFamily: f.regular, fontSize: font(15),
      color: c.textSecondary, textAlign: 'center',
      lineHeight: font(23), marginTop: 14,
    },
    features: { marginTop: 30, gap: 13 },
    featureRow: { flexDirection: 'row', alignItems: 'center', gap: 11 },
    featureText: { fontFamily: f.semibold, fontSize: font(14.5), color: c.textSecondary },

    bottomSection: { paddingHorizontal: 26, paddingBottom: Platform.OS === 'ios' ? 44 : 30 },
    skip: { marginTop: 10, minHeight: tap, justifyContent: 'center' },
    skipText: {
      fontFamily: f.bold, fontSize: font(13),
      color: c.textSecondary, textAlign: 'center', textDecorationLine: 'underline',
    },
    terms: {
      fontFamily: f.regular, fontSize: font(12),
      color: c.textMuted, textAlign: 'center', marginTop: 12,
    },
  });
}
