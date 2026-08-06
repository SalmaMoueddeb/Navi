import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { useRouter } from 'expo-router';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActionSheetIOS,
  Alert,
  Animated, Easing,
  Image,
  PanResponder, Platform,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text, TextInput, TouchableOpacity,
  View,
} from 'react-native';
import { useKeyboardOffset } from '@/hooks/useKeyboardOffset';
import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import {
  getMessages,
  isSending,
  resetChatSession,
  subscribeMessages,
} from '@/services/naviChatSession';
import { submitUserTurn } from '@/services/NaviBrowserConversation';
import { getSharedNaviUserStateAgent } from '@/services/NaviUserStateAgent';
import { offerTask } from '@/services/naviTaskHandoff';
import { admitTask } from '@/services/calculations/agentGuards';
import NaviMascot, { NaviMini } from './NaviMascot';
import NaviMessageBubble from './NaviMessageBubble';
import naviVoice from './NaviVoice';

// ── Pinch-to-zoom for the conversation ─────
// Scaling the TEXT rather than transform-scaling the view: a transform would
// magnify the bubbles and push them off-screen sideways, forcing horizontal
// panning to read a line. Re-flowing at a larger font keeps every line readable
// at the same width, which is the point of zooming a conversation.
const TEXT_ZOOM_MIN = 1;
const TEXT_ZOOM_MAX = 2.2;
// The bubble's own base font/line sizes moved to NaviMessageBubble with the
// markup; this screen only computes the multiplier and passes it down.

function touchDistance(touches) {
  const [a, b] = touches;
  return Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY);
}

// The model is called by the backend, not from here.
//
// This screen used to POST straight to api.mistral.ai with the API key written
// into the source above these lines — so the key shipped inside every installed
// bundle, readable by anyone who cared to look. It also meant Agents 3, 4 and 5
// had no caller: the profile the whole app is built on was never updated by the
// one surface where the user says, in words, what they are struggling with.
//
// Both problems have the same fix: go through `POST /api/v1/chat`. The system
// prompt lives on the server now, where it can change without an app release.

export default function NaviIntakeScreen() {
  const router = useRouter();
  const [inputText, setInputText] = useState('');
  // The transcript lives in `naviChatSession`, not here. The chat dock over the
  // browser tab shows the SAME conversation, and two copies of it would mean the
  // confirmation Navi asked for on one surface is unanswerable on the other.
  const [messages, setMessagesState] = useState(getMessages);
  const [isTyping, setIsTyping] = useState(isSending);
  const [mood, setMood] = useState('idle');
  const [attachedImage, setAttachedImage] = useState(null);
  const [textZoom, setTextZoom] = useState(1);
  const scrollRef = useRef(null);
  const { tokens } = useNaviTheme();
  const s = useMemo(() => makeStyles(tokens), [tokens]);
  const { colors } = tokens;
  const keyboardOffset = useKeyboardOffset();

  /**
   * Hand Agent 5's full classification to the Navigator tab.
   *
   * Admission is checked here so a vague or low-confidence offer never leaves
   * chat looking like it will run. The Navigator re-checks before acting.
   */
  const onOpenWebTask = (task) => {
    const admission = admitTask(task);
    if (!admission.admitted) {
      Alert.alert('Navi', admission.message || 'Navi ne peut pas faire cela pour le moment.');
      return;
    }
    offerTask(task, { origin: 'chat' });
    router.push('/(tabs)/');
  };
  const fadeAnim = useRef(new Animated.Value(0)).current;
  const slideAnim = useRef(new Animated.Value(40)).current;
  const pulseAnim = useRef(new Animated.Value(0)).current;
  const textZoomRef = useRef(1);
  const pinchStartRef = useRef(null);

  // Two fingers zoom, one finger still scrolls. Claiming the responder only when
  // a second finger lands is what keeps ordinary scrolling untouched — the
  // ScrollView never sees the gesture taken away from it.
  const pinchResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (evt) => evt.nativeEvent.touches.length === 2,
        onPanResponderGrant: (evt) => {
          const touches = evt.nativeEvent.touches;
          if (touches.length !== 2) return;
          pinchStartRef.current = { distance: touchDistance(touches), zoom: textZoomRef.current };
        },
        onPanResponderMove: (evt) => {
          const touches = evt.nativeEvent.touches;
          const start = pinchStartRef.current;
          if (touches.length !== 2 || !start || start.distance <= 0) return;
          const ratio = touchDistance(touches) / start.distance;
          const next = Math.max(TEXT_ZOOM_MIN, Math.min(TEXT_ZOOM_MAX, start.zoom * ratio));
          textZoomRef.current = next;
          setTextZoom(next);
        },
        onPanResponderRelease: () => {
          pinchStartRef.current = null;
          // Same signal the browser reports, tagged with its own surface so the
          // profiling agent can tell in-app magnification from web magnification.
          try {
            getSharedNaviUserStateAgent()?.recordZoom(textZoomRef.current, 'chat');
          } catch {
            // Never let telemetry break the gesture.
          }
        },
        onPanResponderTerminate: () => {
          pinchStartRef.current = null;
        },
      }),
    []
  );

  const resetTextZoom = () => {
    textZoomRef.current = 1;
    setTextZoom(1);
    try {
      getSharedNaviUserStateAgent()?.recordZoom(1, 'chat');
    } catch {
      // ignored
    }
  };

  // Reduced motion is honoured by making the entrance instant and leaving the
  // typing dots at a steady opacity. The dots still SAY "Navi is writing" —
  // suppressing the animation must not suppress the information, so they are
  // held at full opacity rather than hidden.
  const { reduceMotion } = tokens;

  useEffect(() => {
    if (reduceMotion) {
      fadeAnim.setValue(1);
      slideAnim.setValue(0);
      pulseAnim.setValue(1);
      return undefined;
    }

    Animated.parallel([
      Animated.timing(fadeAnim, { toValue: 1, duration: 1000, useNativeDriver: true }),
      Animated.timing(slideAnim, { toValue: 0, duration: 800, easing: Easing.out(Easing.back(1.2)), useNativeDriver: true }),
    ]).start();

    const pulse = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, { toValue: 1, duration: 800, useNativeDriver: true }),
        Animated.timing(pulseAnim, { toValue: 0, duration: 800, useNativeDriver: true }),
      ])
    );
    pulse.start();
    // The loop ran forever, including after unmount. Stopping it is what keeps
    // a backgrounded chat from driving the animation thread.
    return () => pulse.stop();
  }, [reduceMotion, fadeAnim, slideAnim, pulseAnim]);

  const scrollDown = () => setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 150);

  // Follow the shared transcript. Plain subscribe + setState rather than
  // `useSyncExternalStore`: the store hands out a mutable array, and
  // getSnapshot would have to return a stable identity for it — the subscribe
  // form is the one that matches how `subscribePendingTask` is already used.
  useEffect(() => {
    const unsubscribe = subscribeMessages((next) => {
      setMessagesState(next);
      setIsTyping(isSending());
      scrollDown();
    });
    // A reply that arrived while this tab was unmounted is already in the store.
    setMessagesState(getMessages());
    setIsTyping(isSending());
    return unsubscribe;
  }, []);

  // ── Image picking ────────────────────────

  const pickImage = () => {
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions(
        { options: ['Annuler', 'Prendre une photo', 'Galerie'], cancelButtonIndex: 0 },
        async (i) => {
          if (i === 1) await launchCamera();
          if (i === 2) await launchGallery();
        }
      );
    } else {
      Alert.alert('Ajouter une image', '', [
        { text: 'Annuler', style: 'cancel' },
        { text: 'Prendre une photo', onPress: launchCamera },
        { text: 'Galerie', onPress: launchGallery },
      ]);
    }
  };

  const launchCamera = async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) return Alert.alert('Permission requise', 'Navi a besoin de la caméra.');
    const result = await ImagePicker.launchCameraAsync({ base64: true, quality: 0.7 });
    if (!result.canceled && result.assets[0]) {
      setAttachedImage({ uri: result.assets[0].uri, base64: result.assets[0].base64 });
    }
  };

  const launchGallery = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      base64: true,
      quality: 0.7,
    });
    if (!result.canceled && result.assets[0]) {
      setAttachedImage({ uri: result.assets[0].uri, base64: result.assets[0].base64 });
    }
  };

  const removeImage = () => setAttachedImage(null);

  // ── Envoyer un message ───────────────────

  /**
   * Send a turn through the shared session.
   *
   * The transcript, the streaming, the concurrency guard and the speaking all
   * live in `naviChatSession` now, so the dock does the same thing without a
   * second copy of it. What stays here is what is genuinely this screen's:
   * the composer, the mascot's mood, and the decision to change tab.
   */
  const send = async (text, { image = null, imageUri = null, interactionMode = 'text' } = {}) => {
    if (isSending()) return;

    setInputText('');
    setAttachedImage(null);
    setMood('thinking');
    scrollDown();

    // ROUTED, NOT SENT DIRECTLY. This screen used to call `sendChatMessage` and
    // then decide about the Navigator itself. It is not the only surface that
    // has to make that decision any more — the dock, the mic and the agent
    // overlay all send turns too — and three copies of "is this a new task or an
    // answer to a question the agent is waiting on?" is three chances to
    // disagree. `submitUserTurn` owns it; this screen keeps what is genuinely
    // its own: the composer, the mascot's mood, and changing tab.
    const result = await submitUserTurn(text, { image, imageUri, interactionMode });

    if (result.route === 'agent') {
      // The words went to the browser agent — the user answered a question it
      // asked, or told it what to do next on the page it is already on.
      setMood('happy');
      setTimeout(() => setMood('idle'), 2000);
      scrollDown();
      return;
    }

    const response = result.response;
    if (!response || response.isError) {
      setMood('idle');
      scrollDown();
      return;
    }

    // Agent 5 found something the Navigator tab can actually do, and
    // `submitUserTurn` has already armed it.
    //
    // An admitted task opens the Navigator itself rather than waiting for a tap:
    // mentioning a site IS the instruction, and making someone confirm what they
    // just asked for is a step that earns nothing. `admitTask` is still the gate,
    // inside the router — a vague, low-confidence or unknown-site classification
    // never gets there, and every individual action is checked again by
    // `checkAction` once the agent is running.
    if (result.started === 'handoff') {
      router.push('/(tabs)/');
    }

    setMood('happy');
    setTimeout(() => setMood('idle'), 2000);
    scrollDown();
  };

  const onSend = () => {
    const text = inputText.trim();
    if (!text && !attachedImage) return;
    send(text, { image: attachedImage?.base64 || null, imageUri: attachedImage?.uri || null });
  };

  // Tapping a confirmation button sends a synthetic user turn rather than acting
  // directly. The pending state lives on the SERVER, in
  // `Agent5.pending_confirmation`, and only `handle()` seeing a yes clears it —
  // short-circuiting to `offerTask` would leave it armed, so the user's next
  // real message would be swallowed as the answer to a question already gone.
  const onConfirmTask = () => send('oui');
  const onRejectTask = () => send('non');
  const onPickOption = (option) => send(option);

  const onReset = () => {
    resetChatSession();
    setMood('idle');
    setAttachedImage(null);
  };

  // ── Render message ───────────────────────

  // The pinch gesture and the user's adaptive text size are the SAME multiplier,
  // composed. Two independent zoom mechanisms fighting over one bubble is how
  // you end up with a user who set "grand" still pinching every message.
  const effectiveZoom = textZoom * tokens.fontScale;

  // The bubble itself lives in NaviMessageBubble so the chat dock renders the
  // identical thing — including the confirmation buttons, which is the whole
  // point: a question asked here must be answerable there.
  const renderMsg = (msg, i) => (
    <NaviMessageBubble
      key={i}
      message={msg}
      zoom={effectiveZoom}
      onConfirm={onConfirmTask}
      onReject={onRejectTask}
      onPickOption={onPickOption}
      onOpenTask={onOpenWebTask}
    />
  );

  return (
    // MEASURED, NOT GUESSED. This was a KeyboardAvoidingView with
    // `behavior={undefined}` on Android — which does nothing and defers to the
    // manifest's adjustResize, itself changed by `edgeToEdgeEnabled` on Android
    // 15+. So on Android nobody lifted the field and the keyboard covered what
    // you were typing. The `keyboardVerticalOffset={90}` beside it was worse
    // than useless: a constant calibrated on the old tab bar, while the bar now
    // grows with "Très grand texte" — wrong by the most for the user who needs
    // it most. `useKeyboardOffset` measures the real shortfall instead.
    <View style={[s.container, { paddingBottom: keyboardOffset }]}>
      {/* Follows the scheme, or dark mode renders black status text on a black
          bar and the top of the screen looks empty. */}
      <StatusBar barStyle={tokens.scheme === 'dark' ? 'light-content' : 'dark-content'} />

      {/* Header */}
      <View style={s.header}>
        <View style={s.hLeft}>
          <NaviMini size={36} style={s.hAvatar} />
          <View>
            <Text style={s.hName}>Navi</Text>
            {/* The dot used to carry the state on colour alone — green and
                amber are the same dot to a user with deuteranopia. The icon
                shape is now the signal and the colour is the redundant
                channel. */}
            <View style={s.hStatus}>
              <Ionicons
                name={isTyping ? 'ellipsis-horizontal-circle' : 'checkmark-circle'}
                size={12}
                color={isTyping ? tokens.colors.warning : tokens.colors.success}
              />
              <Text style={s.hStatusText}>{isTyping ? 'écrit...' : 'en ligne'}</Text>
            </View>
          </View>
        </View>
        <View style={s.hRight}>
          <TouchableOpacity onPress={() => naviVoice.toggle()} style={s.soundBtn}>
            <Ionicons name={naviVoice.isEnabled ? 'volume-high-outline' : 'volume-mute-outline'} size={18} color={colors.primary} />
          </TouchableOpacity>
          {messages.length > 0 && (
            <TouchableOpacity onPress={onReset} style={s.newBtn}>
              <Ionicons name="create-outline" size={18} color={colors.primary} />
            </TouchableOpacity>
          )}
        </View>
      </View>

      {/* Zoom level, shown only once the user has actually zoomed. Tap to reset —
          otherwise pinching back down to exactly 1x is fiddly. */}
      {textZoom > 1.01 && (
        <TouchableOpacity style={s.zoomPill} onPress={resetTextZoom} activeOpacity={0.8}>
          <Ionicons name="text" size={13} color={colors.primary} />
          <Text style={s.zoomPillText}>{Math.round(textZoom * 100)}%</Text>
          <Ionicons name="close" size={13} color={colors.primary} />
        </TouchableOpacity>
      )}

      {/* Body */}
      <ScrollView
        ref={scrollRef}
        style={s.body}
        contentContainerStyle={s.bodyC}
        showsVerticalScrollIndicator={false}
        {...pinchResponder.panHandlers}
      >
        {messages.length === 0 && (
          <Animated.View style={[s.hero, { opacity: fadeAnim, transform: [{ translateY: slideAnim }] }]}>
            <NaviMascot size={160} mood={mood} style={{}} />
            <Text style={s.heroTitle}>Que voulez-vous faire ?</Text>
            <Text style={s.heroSub}>
              {"Dites-moi un site à ouvrir ou ce que vous cherchez,\net je m'en occupe."}
            </Text>
            {/* THE EXAMPLES ARE GONE, and were worse than clutter.
                They advertised a general-purpose chatbot — « Écris-moi un
                poème », « Aide-moi avec du code », « Explique-moi la
                relativité » — none of which is what this app does. A first-time
                user tapped one, got a chat reply, and learned that Navi answers
                questions; the browsing agent, which is the entire product, was
                never mentioned on the one screen that introduces it.
                The prompt above says what Navi is for, in the user's own terms,
                without pretending to be a menu. */}
          </Animated.View>
        )}

        {/* The typing indicator lives inside the reply bubble now, so the dots
            are replaced in place by the first token rather than the bubble
            appearing separately underneath them and shifting the layout. */}
        {messages.map(renderMsg)}
      </ScrollView>

      {/* Image preview */}
      {attachedImage && (
        <View style={s.previewBar}>
          <Image source={{ uri: attachedImage.uri }} style={s.previewImg} />
          <View style={s.previewInfo}>
            <Text style={s.previewLabel}>Image attachée</Text>
            <Text style={s.previewHint}>Ajoute un message ou envoie directement</Text>
          </View>
          <TouchableOpacity onPress={removeImage} style={s.previewClose}>
            <Ionicons name="close-circle" size={24} color={colors.error} />
          </TouchableOpacity>
        </View>
      )}

      {/* Input */}
      <View style={s.inputWrap}>
        <View style={s.inputBar}>
          <TouchableOpacity
            style={s.attachBtn}
            onPress={pickImage}
            accessibilityRole="button"
            accessibilityLabel="Ajouter une image"
          >
            <Ionicons name="add-circle-outline" size={24} color={colors.primary} />
          </TouchableOpacity>
          <TextInput
            style={s.input}
            placeholder="Envoyer un message..."
            placeholderTextColor={colors.textMuted}
            value={inputText}
            onChangeText={setInputText}
            onSubmitEditing={onSend}
            returnKeyType="send"
            multiline
            maxLength={4000}
          />
          <TouchableOpacity style={s.mic} accessibilityRole="button" accessibilityLabel="Dicter un message">
            <Ionicons name="mic-outline" size={20} color={colors.textSecondary} />
          </TouchableOpacity>
          <TouchableOpacity
            style={[s.send, (inputText.trim() || attachedImage) ? s.sendOn : {}]}
            onPress={onSend}
            disabled={(!inputText.trim() && !attachedImage) || isTyping}
            accessibilityRole="button"
            accessibilityLabel="Envoyer"
          >
            <Ionicons
              name="arrow-up"
              size={18}
              color={(inputText.trim() || attachedImage) ? colors.textOnPrimary : colors.textMuted}
            />
          </TouchableOpacity>
        </View>
      </View>
    </View>
  );
}

/**
 * Styles are built from the active tokens rather than declared as constants.
 *
 * This is the pattern used across every themed screen: layout values stay
 * literal, and everything the theme owns — colour, type size, touch target —
 * comes from `tokens`. Dark mode and text size then work by construction
 * instead of by remembering to override each rule at the call site.
 *
 * `font()` is the user's effective text scale, so the whole screen grows
 * together; hardcoding a size here would leave one label at 11pt while the rest
 * of the conversation is at 22.
 */
function makeStyles(t) {
  const { colors: c, font, minTouchTarget: tap } = t;
  const control = Math.max(36, tap * 0.8);

  return StyleSheet.create({
    container: { flex: 1, backgroundColor: c.background },
    header: {
      flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
      paddingHorizontal: 16, paddingTop: Platform.OS === 'ios' ? 58 : 38, paddingBottom: 12,
      backgroundColor: c.surface, borderBottomWidth: 1, borderBottomColor: c.cardBorder,
    },
    hLeft: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    hAvatar: { borderRadius: 20, overflow: 'hidden' },
    hName: { fontSize: font(17), fontWeight: '600', color: c.textPrimary },
    hStatus: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 1 },
    hStatusText: { fontSize: font(12), color: c.textMuted },
    hRight: { flexDirection: 'row', gap: 8 },
    soundBtn: {
      width: control, height: control, borderRadius: control / 2,
      backgroundColor: c.surfaceAlt, justifyContent: 'center', alignItems: 'center',
    },
    newBtn: {
      width: control, height: control, borderRadius: control / 2,
      backgroundColor: c.surfaceAlt, justifyContent: 'center', alignItems: 'center',
    },
    body: { flex: 1 },
    zoomPill: {
      position: 'absolute', top: Platform.OS === 'ios' ? 108 : 88, alignSelf: 'center', zIndex: 20,
      flexDirection: 'row', alignItems: 'center', gap: 6,
      paddingHorizontal: 12, minHeight: tap * 0.7, borderRadius: 999,
      backgroundColor: c.surfaceAlt, borderWidth: 1, borderColor: c.cardBorder,
    },
    zoomPillText: { fontSize: font(12), fontWeight: '700', color: c.primary },
    bodyC: { padding: 16, paddingBottom: 20 },
    hero: { alignItems: 'center', paddingTop: 10 },
    heroTitle: { fontSize: font(22), fontWeight: '700', color: c.textPrimary, marginTop: 8 },
    heroSub: {
      fontSize: font(15), color: c.textSecondary, textAlign: 'center',
      lineHeight: font(22), marginTop: 6,
    },
    msgRow: { flexDirection: 'row', marginBottom: 12, alignItems: 'flex-end' },
    naviRow: { justifyContent: 'flex-start' },
    userRow: { justifyContent: 'flex-end' },
    miniWrap: { marginRight: 8 },
    bubble: { maxWidth: '80%', paddingHorizontal: 14, paddingVertical: 10, borderRadius: 20 },
    naviBubble: {
      backgroundColor: c.surface, borderBottomLeftRadius: 6,
      borderWidth: 1, borderColor: c.cardBorder,
    },
    userBubble: { backgroundColor: c.primary, borderBottomRightRadius: 6 },
    naviLabel: { fontSize: font(11), fontWeight: '600', color: c.primary, marginBottom: 2 },
    bubbleText: { fontSize: font(15), lineHeight: font(22) },
    naviText: { color: c.textPrimary },
    userText: { color: c.textOnPrimary },
    msgImage: { width: 200, height: 150, borderRadius: 12, marginBottom: 8 },
    speakBtn: { marginTop: 6, alignSelf: 'flex-start', padding: 4, justifyContent: 'center' },
    webTaskBtn: {
      marginTop: 10,
      alignSelf: 'stretch',
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      backgroundColor: c.primary,
      borderRadius: 12,
      paddingHorizontal: 14,
      paddingVertical: 10,
    },
    webTaskBtnText: {
      color: '#FFFFFF',
      fontWeight: '700',
      fontSize: font(14),
      flexShrink: 1,
    },
    dots: { flexDirection: 'row', gap: 6 },
    dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: c.primary },
    previewBar: {
      flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 10,
      backgroundColor: c.surface, borderTopWidth: 1, borderTopColor: c.cardBorder, gap: 12,
    },
    previewImg: { width: 56, height: 56, borderRadius: 12 },
    previewInfo: { flex: 1 },
    previewLabel: { fontSize: font(13), fontWeight: '600', color: c.textPrimary },
    previewHint: { fontSize: font(11), color: c.textMuted, marginTop: 2 },
    previewClose: { padding: 4 },
    inputWrap: {
      backgroundColor: c.surface, paddingHorizontal: 12, paddingTop: 8,
      paddingBottom: Platform.OS === 'ios' ? 32 : 12,
      borderTopWidth: 1, borderTopColor: c.cardBorder,
    },
    inputBar: {
      flexDirection: 'row', alignItems: 'flex-end', backgroundColor: c.surfaceAlt,
      borderRadius: 24, paddingLeft: 6, paddingRight: 4, paddingVertical: 4,
    },
    attachBtn: { width: control, height: control, borderRadius: control / 2, justifyContent: 'center', alignItems: 'center' },
    input: { flex: 1, fontSize: font(15), color: c.textPrimary, paddingVertical: 8, maxHeight: font(100) },
    mic: { width: control, height: control, borderRadius: control / 2, justifyContent: 'center', alignItems: 'center' },
    send: {
      width: control, height: control, borderRadius: control / 2,
      justifyContent: 'center', alignItems: 'center', backgroundColor: c.surfaceAlt,
    },
    sendOn: { backgroundColor: c.primary },
  });
}
