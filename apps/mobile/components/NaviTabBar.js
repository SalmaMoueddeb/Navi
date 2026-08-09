/**
 * NAVI — the bottom bar from navi-redesign.html, with the mic docked in it.
 *
 * WHAT THIS REPLACES AND WHY. The mic used to be a floating circle mounted
 * globally, drawn on top of whatever happened to be underneath — the chat
 * composer, the send button, the results card. A control the user is meant to
 * reach for constantly cannot also be the thing covering what they are typing.
 * The mockup's answer is to give it a place: the centre of the bar, raised, on
 * every screen.
 *
 * WHY IT LIVES IN THE TAB BAR AND NOT IN BrowserScreen. The mockup shows the
 * same bar on Home, Chat and Compte. A mic that exists only while browsing is a
 * mic the user cannot find from anywhere else — and voice is the primary way
 * this app is meant to be driven.
 *
 * IT IS ALSO THE VOICE INDICATOR. `useVoiceStatus` drives its colour and icon,
 * so "is it listening?" is answered by the control you would press to make it
 * listen, rather than by a chip somewhere else on the screen. Colour is never
 * alone: the icon changes too, and the accessibility label says the state in
 * words.
 *
 * THE SAFE AREA IS NOT DECORATION. Without the inset the bar sat underneath the
 * phone's own gesture pill, so the four controls this app is most often driven
 * by overlapped the system's — aiming for "Compte" triggered the home gesture.
 */

import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useVoiceStatus } from '@/hooks/useVoiceStatus';
import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import { isClaimed, subscribeBusy } from '@/lib/naviBusy';

/** Where the mic sits — after this many tabs. The mockup puts it in the middle. */
const MIC_AFTER_INDEX = 1;

const VOICE_STATE = {
  idle: { icon: 'mic-outline', label: 'Micro en veille — appuyez pour parler', tone: 'primary' },
  listening: { icon: 'mic', label: "J'écoute — appuyez pour arrêter", tone: 'warning' },
  thinking: { icon: 'ellipsis-horizontal', label: 'Navi réfléchit', tone: 'primary' },
  speaking: { icon: 'volume-high', label: 'Navi parle — appuyez pour interrompre', tone: 'primary' },
};

export default function NaviTabBar({ state, descriptors, navigation, onMicPress }) {
  const { tokens } = useNaviTheme();
  const { colors, minTouchTarget, reduceMotion } = tokens;
  const insets = useSafeAreaInsets();
  const voice = useVoiceStatus();

  // OUT OF THE WAY WHILE THE AGENT WORKS.
  //
  // A run needs the height, and the tab bar is not what the user is watching:
  // they are watching the page move. `NaviBrowserAgent` already claims
  // `browser-agent` for the whole run, so there is nothing new to plumb — and
  // because the claim is released in a `finally`, the bar cannot be left hidden
  // by a run that crashed.
  //
  // The chat sheet keeps its own "Reprendre la main", so hiding this never
  // strands anyone: stopping the agent is always one tap away.
  const [agentRunning, setAgentRunning] = useState(() => isClaimed('browser-agent'));
  useEffect(
    () => subscribeBusy(() => setAgentRunning(isClaimed('browser-agent'))),
    []
  );

  const pulse = useRef(new Animated.Value(1)).current;
  const loopRef = useRef(null);

  useEffect(() => {
    loopRef.current?.stop();
    loopRef.current = null;

    // A moving target is harder to hit for the same hand that asked for bigger
    // ones, so `reduceMotion` stops the movement — the colour and icon still
    // carry the state.
    if (voice === 'listening' && !reduceMotion) {
      loopRef.current = Animated.loop(
        Animated.sequence([
          Animated.timing(pulse, {
            toValue: 1.06,
            duration: 900,
            easing: Easing.inOut(Easing.quad),
            useNativeDriver: true,
          }),
          Animated.timing(pulse, {
            toValue: 1,
            duration: 900,
            easing: Easing.inOut(Easing.quad),
            useNativeDriver: true,
          }),
        ])
      );
      loopRef.current.start();
    } else {
      pulse.setValue(1);
    }
    return () => loopRef.current?.stop();
  }, [voice, pulse, reduceMotion]);

  const bottomInset = Math.max(insets.bottom, 6);
  const micSize = Math.max(56, minTouchTarget + 10);
  const s = makeStyles(tokens, bottomInset, micSize);

  const voiceState = VOICE_STATE[voice] || VOICE_STATE.idle;
  const micColour = voiceState.tone === 'warning' ? colors.warning : colors.primary;

  const renderTab = (route, index) => {
    const { options } = descriptors[route.key];
    const label = options.title ?? route.name;
    const focused = state.index === index;
    const colour = focused ? colors.primary : colors.textMuted;

    const onPress = () => {
      const event = navigation.emit({
        type: 'tabPress',
        target: route.key,
        canPreventDefault: true,
      });
      if (!focused && !event.defaultPrevented) {
        navigation.navigate(route.name);
      }
    };

    return (
      <Pressable
        key={route.key}
        onPress={onPress}
        onLongPress={() =>
          navigation.emit({ type: 'tabLongPress', target: route.key })
        }
        style={s.tab}
        accessibilityRole="tab"
        accessibilityState={{ selected: focused }}
        accessibilityLabel={label}
        // Android's ripple is round by default on a small target and reads as a
        // dot rather than as the button being pressed.
        android_ripple={{ color: colors.primary + '22', borderless: false }}
      >
        {options.tabBarIcon
          ? options.tabBarIcon({ color: colour, focused, size: 24 })
          : null}
        <Text style={[s.tabLabel, { color: colour }]} numberOfLines={1}>
          {label}
        </Text>
      </Pressable>
    );
  };

  const tabs = state.routes.map(renderTab);
  const left = tabs.slice(0, MIC_AFTER_INDEX + 1);
  const right = tabs.slice(MIC_AFTER_INDEX + 1);

  // Returned after every hook, so the voice subscription above stays live and
  // the bar comes back in the right state when the run ends.
  //
  // THE MIC GOING WITH IT IS SAFE, and was checked rather than assumed:
  // `NaviChatDock` keeps its own mic on screen through a run — deliberately, and
  // it shrinks rather than disappears — so the user can still speak to the agent
  // while it works. If that ever changes, this early return has to move the mic
  // somewhere instead of removing it, the way the mockup's progress dock does.
  if (agentRunning) return null;

  return (
    <View style={s.bar}>
      {left}

      <Animated.View style={{ transform: [{ scale: pulse }] }}>
        <Pressable
          onPress={onMicPress}
          style={s.micDock}
          accessibilityRole="button"
          accessibilityLabel={voiceState.label}
          accessibilityState={{ selected: voice === 'listening' }}
        >
          <View style={[s.micOrb, { backgroundColor: micColour }]}>
            <Ionicons
              name={voiceState.icon}
              size={Math.round(micSize * 0.38)}
              color={colors.textOnPrimary}
            />
          </View>
        </Pressable>
      </Animated.View>

      {right}
    </View>
  );
}

function makeStyles(tokens, bottomInset, micSize) {
  const { colors: c, font, minTouchTarget } = tokens;
  return StyleSheet.create({
    bar: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: c.surface,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: c.cardBorder,
      // Height AND padding: padding alone moves the content up inside a bar
      // that is still too short, which only clips it differently.
      height: minTouchTarget + 30 + bottomInset,
      paddingBottom: bottomInset,
      paddingTop: 6,
      paddingHorizontal: 4,
    },
    tab: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 3,
      minHeight: minTouchTarget,
    },
    tabLabel: {
      fontSize: font(10.5),
      fontWeight: '600',
    },
    micDock: {
      // Raised out of the bar, exactly as `.mic-dock` is in the mockup.
      marginTop: -(micSize * 0.42),
      paddingHorizontal: 6,
      alignItems: 'center',
      justifyContent: 'center',
    },
    micOrb: {
      width: micSize,
      height: micSize,
      borderRadius: micSize / 2,
      alignItems: 'center',
      justifyContent: 'center',
      // The ring is the page showing through — it is what makes the circle read
      // as sitting ON the bar rather than punched into it.
      borderWidth: 5,
      borderColor: c.background,
      ...Platform.select({
        ios: {
          shadowColor: '#000',
          shadowOpacity: 0.35,
          shadowRadius: 10,
          shadowOffset: { width: 0, height: 6 },
        },
        android: { elevation: 8 },
      }),
    },
  });
}
