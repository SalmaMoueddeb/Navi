import { Ionicons } from '@expo/vector-icons';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated, Easing,
  Platform,
  StyleSheet,
  Text,
  View,
  PanResponder,
  Dimensions,
} from 'react-native';
import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import { getSharedNaviUserStateAgent } from '@/services/NaviUserStateAgent';
import naviVoice from './NaviVoice';

const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get('window');

export default function NaviFloatingMic({ onVoiceResult, style }) {
  const [isListening, setIsListening] = useState(false);
  const [showHint, setShowHint] = useState(true);
  const { tokens } = useNaviTheme();
  const s = useMemo(() => makeStyles(tokens), [tokens]);
  const pulseAnim = useRef(new Animated.Value(1)).current;
  const hintAnim = useRef(new Animated.Value(1)).current;
  
  // Position it exactly in the middle of the bottom navigation bar area
  const startY = Platform.OS === 'ios' ? SCREEN_HEIGHT - 100 : SCREEN_HEIGHT - 90;
  const startX = (SCREEN_WIDTH / 2) - 28;
  const pan = useRef(new Animated.ValueXY({ x: startX, y: startY })).current;

  useEffect(() => {
    const timer = setTimeout(() => {
      Animated.timing(hintAnim, { toValue: 0, duration: 500, useNativeDriver: true }).start(() => {
        setShowHint(false);
      });
    }, 5000);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (isListening) {
      Animated.loop(
        Animated.sequence([
          Animated.timing(pulseAnim, { toValue: 1.3, duration: 600, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
          Animated.timing(pulseAnim, { toValue: 1, duration: 600, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        ])
      ).start();
    } else {
      pulseAnim.setValue(1);
    }
  }, [isListening]);

  useEffect(() => {
    naviVoice.startWakeWordListener((transcript) => {
      setIsListening(true);
      naviVoice.speak("Je t'écoute !");
      getSharedNaviUserStateAgent().recordVoiceUsage();
      onVoiceResult?.(transcript);
    });
    return () => {
      naviVoice.stopWakeWordListener();
    };
  }, []);

  const handlePress = async () => {
    if (isListening) {
      setIsListening(false);
      naviVoice.speak("D'accord, je t'écoute plus.");
      return;
    }
    getSharedNaviUserStateAgent().recordVoiceUsage();
    setIsListening(true);
    naviVoice.speak("Je t'écoute !");
    setTimeout(() => setIsListening(false), 5000);
  };

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_, gestureState) => {
        return Math.abs(gestureState.dx) > 2 || Math.abs(gestureState.dy) > 2;
      },
      onPanResponderGrant: () => {
        pan.setOffset({
          x: pan.x._value,
          y: pan.y._value
        });
        pan.setValue({ x: 0, y: 0 });
      },
      onPanResponderMove: Animated.event(
        [null, { dx: pan.x, dy: pan.y }],
        { useNativeDriver: false }
      ),
      onPanResponderRelease: (e, gesture) => {
        pan.flattenOffset();
        if (Math.abs(gesture.dx) < 5 && Math.abs(gesture.dy) < 5) {
           handlePress(); // Tap
        } else {
           // Snap to left or right edge if moved
           const isLeft = pan.x._value < SCREEN_WIDTH / 2 - 28;
           Animated.spring(pan, {
             toValue: {
               x: isLeft ? 10 : SCREEN_WIDTH - 66,
               y: Math.max(50, Math.min(pan.y._value, SCREEN_HEIGHT - 120))
             },
             useNativeDriver: false,
             friction: 5,
             tension: 40
           }).start();
        }
      }
    })
  ).current;

  return (
    <Animated.View
      style={[
        s.container,
        style,
        { transform: [{ translateX: pan.x }, { translateY: pan.y }] }
      ]}
      {...panResponder.panHandlers}
    >
      {showHint && (
        <Animated.View style={[s.hint, { opacity: hintAnim }]}>
          <Text style={s.hintText}>Dis "Hey Navi" ou appuie</Text>
          <View style={s.hintArrow} />
        </Animated.View>
      )}
      {isListening && <Animated.View style={[s.pulse, { transform: [{ scale: pulseAnim }] }]} />}
      <View
        style={[s.btn, isListening && s.btnActive]}
        accessibilityRole="button"
        accessibilityLabel={isListening ? 'Navi écoute' : 'Parler à Navi'}
        accessibilityState={{ busy: isListening }}
      >
        <Ionicons
          name={isListening ? 'radio-outline' : 'mic'}
          size={24}
          color={tokens.colors.textOnPrimary}
        />
      </View>
    </Animated.View>
  );
}

/**
 * The mic floats over every screen, so its size follows `minTouchTarget`: a
 * button that moves and is dragged needs to be at least as easy to hit as a
 * stationary one, not less.
 */
function makeStyles(t) {
  const { colors: c, font, minTouchTarget } = t;
  const size = Math.max(56, minTouchTarget);

  return StyleSheet.create({
    container: {
      position: 'absolute',
      top: 0, left: 0,
      zIndex: 9999,
      alignItems: 'center',
      justifyContent: 'center',
      width: size, height: size,
    },
    hint: {
      position: 'absolute',
      top: -45,
      backgroundColor: c.textPrimary,
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 12,
      minWidth: 170,
      alignItems: 'center',
    },
    hintText: { color: c.background, fontSize: font(12), fontWeight: '500' },
    hintArrow: {
      position: 'absolute', bottom: -6, alignSelf: 'center',
      width: 0, height: 0,
      borderLeftWidth: 6, borderRightWidth: 6, borderTopWidth: 6,
      borderLeftColor: 'transparent', borderRightColor: 'transparent',
      borderTopColor: c.textPrimary,
    },
    pulse: {
      position: 'absolute',
      width: size + 4, height: size + 4, borderRadius: (size + 4) / 2,
      backgroundColor: c.glowPurple,
    },
    btn: {
      width: size, height: size, borderRadius: size / 2,
      backgroundColor: c.primary,
      justifyContent: 'center', alignItems: 'center',
      shadowColor: c.primary, shadowOpacity: 0.4,
      shadowRadius: 12, shadowOffset: { width: 0, height: 4 },
      elevation: 8,
    },
    // Listening is signalled by the icon changing shape as well as the colour,
    // so the state is not carried on red-vs-blue alone.
    btnActive: {
      backgroundColor: c.error,
    },
  });
}