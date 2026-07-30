import React, { useEffect, useRef } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, Animated, Easing,
  StatusBar, Platform,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import NaviMascot from './NaviMascot';
import naviVoice from './NaviVoice';

export default function NaviWelcomeScreen({ onGetStarted }) {
  const fadeAnim = useRef(new Animated.Value(0)).current;
  const slideAnim = useRef(new Animated.Value(50)).current;
  const btnAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.sequence([
      Animated.parallel([
        Animated.timing(fadeAnim, { toValue: 1, duration: 1000, useNativeDriver: true }),
        Animated.timing(slideAnim, { toValue: 0, duration: 1000, easing: Easing.out(Easing.back(1.2)), useNativeDriver: true }),
      ]),
      Animated.timing(btnAnim, { toValue: 1, duration: 600, easing: Easing.out(Easing.ease), useNativeDriver: true }),
    ]).start();

    // Navi parle automatiquement
    const timer = setTimeout(() => {
      naviVoice.welcomeGreeting();
    }, 1200);

    return () => {
      clearTimeout(timer);
      naviVoice.stop();
    };
  }, []);

  const handleGetStarted = () => {
    naviVoice.stop();
    onGetStarted();
  };

  return (
    <LinearGradient colors={['#F5F3FF', '#EDE9FE', '#FAE8FF']} style={s.container}>
      <StatusBar barStyle="dark-content" />

      {/* Bouton son */}
      <TouchableOpacity
        style={s.soundBtn}
        onPress={() => {
          const enabled = naviVoice.toggle();
          if (enabled) naviVoice.speak("Le son est activé !");
        }}
      >
        <Ionicons name={naviVoice.isEnabled ? 'volume-high-outline' : 'volume-mute-outline'} size={22} color="#1877F2" />
      </TouchableOpacity>

      <View style={s.deco1} />
      <View style={s.deco2} />
      <View style={s.deco3} />

      <Animated.View style={[s.content, { opacity: fadeAnim, transform: [{ translateY: slideAnim }] }]}>
        <NaviMascot size={180} mood="excited" style={{}} />

        <Text style={s.title}>Salut, moi c'est Navi !</Text>
        <Text style={s.subtitle}>
          Je suis ton assistant personnel.{'\n'}
          Je rends le web accessible et adapté{'\n'}
          à tes besoins. Prêt à commencer ?
        </Text>

        <View style={s.features}>
          {[
            { emoji: '🔍', text: 'Adapte les sites web' },
            { emoji: '🎨', text: 'Personnalise l\'affichage' },
            { emoji: '🗣️', text: 'Guidage vocal' },
          ].map((f, i) => (
            <View key={i} style={s.featureRow}>
              <Text style={s.featureEmoji}>{f.emoji}</Text>
              <Text style={s.featureText}>{f.text}</Text>
            </View>
          ))}
        </View>
      </Animated.View>

      <Animated.View style={[s.bottomSection, { opacity: btnAnim }]}>
        <TouchableOpacity onPress={handleGetStarted} activeOpacity={0.85}>
          <LinearGradient
            colors={['#CC94E7', '#702DED', '#1877F2']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={s.btn}
          >
            <Text style={s.btnText}>C'est parti !</Text>
          </LinearGradient>
        </TouchableOpacity>
        <Text style={s.terms}>En continuant, tu acceptes nos conditions</Text>
      </Animated.View>
    </LinearGradient>
  );
}

const s = StyleSheet.create({
  container: { flex: 1 },
  content: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 },
  soundBtn: {
    position: 'absolute', top: Platform.OS === 'ios' ? 58 : 38, right: 20, zIndex: 10,
    width: 40, height: 40, borderRadius: 20, backgroundColor: '#fff',
    justifyContent: 'center', alignItems: 'center',
    shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 8, elevation: 3,
  },
  deco1: { position: 'absolute', top: -40, right: -40, width: 160, height: 160, borderRadius: 80, backgroundColor: '#DDD6FE', opacity: 0.3 },
  deco2: { position: 'absolute', bottom: 100, left: -60, width: 200, height: 200, borderRadius: 100, backgroundColor: '#F5D0FE', opacity: 0.2 },
  deco3: { position: 'absolute', top: 120, left: -30, width: 80, height: 80, borderRadius: 40, backgroundColor: '#b5d9fdff', opacity: 0.15 },
  title: { fontSize: 28, fontWeight: '700', color: '#1E1B4B', marginTop: 16, textAlign: 'center' },
  subtitle: { fontSize: 16, color: '#6B7280', textAlign: 'center', lineHeight: 24, marginTop: 10 },
  features: { marginTop: 32, gap: 14 },
  featureRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  featureEmoji: { fontSize: 20 },
  featureText: { fontSize: 15, color: '#4B5563', fontWeight: '500' },
  bottomSection: { paddingHorizontal: 32, paddingBottom: Platform.OS === 'ios' ? 50 : 30 },
  btn: { paddingVertical: 16, borderRadius: 16, alignItems: 'center' },
  btnText: { color: '#fff', fontSize: 17, fontWeight: '600' },
  terms: { fontSize: 12, color: '#A1A1AA', textAlign: 'center', marginTop: 12 },
});
