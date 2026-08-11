import { NaviRadii } from '@/constants/naviDesignSystem';
import { buildNaviType } from '@/constants/naviFonts';
import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import { getSharedBrowserAgent, submitUserTurn } from '@/services/NaviBrowserConversation';
import { getNaviContextManager } from '@/services/NaviContextManager';
import { getSharedNaviUserStateAgent } from '@/services/NaviUserStateAgent';
import { admitTask } from '@/services/calculations/agentGuards';
import {
  cancelChatMessage,
  getMessages,
  isSending,
  resetChatSession,
  subscribeMessages,
} from '@/services/naviChatSession';
import { offerTask } from '@/services/naviTaskHandoff';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActionSheetIOS,
  Alert,
  Animated, Easing,
  Image,
  Keyboard, PanResponder, Platform,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text, TextInput, TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useVoiceStatus } from '@/hooks/useVoiceStatus';
import { useTranslate } from '@/hooks/useTranslate';
import NaviMessageBubble from './NaviMessageBubble';
import naviVoice from './NaviVoice';
import GlassCard from './ui/GlassCard';
import NaviChip from './ui/NaviChip';
import NaviOrb from './ui/NaviOrb';
import NaviScreenBackground from './ui/NaviScreenBackground';

/**
 * How much room the floating dock needs above wherever it is anchored, so the
 * last message is never left underneath it. Split in two because the chip row
 * only exists on an empty thread — folding it into one number left a strip of
 * dead scroll at the end of every conversation.
 */
const COMPOSER_CLEARANCE = 150;
const CHIPS_CLEARANCE = 54;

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

function getTouches(nativeEvent) {
  const rawTouches = nativeEvent.touches ?? nativeEvent.changedTouches ?? [];
  return Array.isArray(rawTouches) ? rawTouches : Array.from(rawTouches);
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
  const [listening, setListening] = useState(false);
  const [textZoom, setTextZoom] = useState(1);
  const scrollRef = useRef(null);
  const { tokens } = useNaviTheme();
  const { colors, gradients } = tokens;
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const tabBarHeight = Math.max(72, tokens.minTouchTarget + 28);
  const tabBarSpace = tabBarHeight + Math.max(insets.bottom, 14) + 14;
  const s = useMemo(() => makeStyles(tokens), [tokens]);

  /**
   * Lift the composer over the keyboard.
   *
   * A `KeyboardAvoidingView` cannot do this job here, which is why the one that
   * used to wrap this screen had no effect. The dock below is `position:
   * absolute`, and Yoga resolves an absolute child's `bottom` against its
   * parent's border box — padding is not part of that measurement, so
   * `behavior="padding"` moves everything on the screen except the one element
   * that needs to move. `NaviChatDock` hit the same wall and settled on
   * tracking the keyboard directly; this is that approach.
   */
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const onShow = Keyboard.addListener(showEvent, (e) =>
      setKeyboardHeight(e.endCoordinates?.height || 0)
    );
    const onHide = Keyboard.addListener(hideEvent, () => setKeyboardHeight(0));
    return () => {
      onShow.remove();
      onHide.remove();
    };
  }, []);

  // Where the dock sits above the bottom of the screen. With the keyboard up the
  // tab bar is behind it, so its clearance would only open a gap — anchor to the
  // keyboard instead. The scroll padding is derived from the same number, or the
  // newest reply ends up underneath the composer that just rose over it.
  const dockBottom = keyboardHeight > 0 ? keyboardHeight + 10 : Math.max(10, tabBarSpace + 10);
  const bodyPadBottom = dockBottom + COMPOSER_CLEARANCE + (messages.length === 0 ? CHIPS_CLEARANCE : 0);

  // Growing that padding makes room at the end of the thread but does not move
  // the viewport, so the reply the user was reading would simply end up behind
  // the risen dock. Follow it down.
  useEffect(() => {
    if (keyboardHeight <= 0) return undefined;
    const timer = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 150);
    return () => clearTimeout(timer);
  }, [keyboardHeight]);

  // One orb, four states. The design makes the orb the primary status channel —
  // but it is never the only one: the word beside it says the same thing.
  //
  // THE MICROPHONE OUTRANKS THE TEXT STATE, and the order matters. This used to
  // read only `isTyping`/`mood`, which are about the CHAT — so while you were
  // actually speaking to Navi the orb on the screen you were speaking to sat
  // idle, while the floating mic two centimetres away pinged away listening.
  // Two orbs, same app, disagreeing about whether anyone was listening.
  //
  // Voice is live hardware state and wins whenever it is saying anything at
  // all; `idle` on the bus means "the mic has nothing to report", which is
  // where the chat's own reading takes over.
  const t = useTranslate();
  const voiceStatus = useVoiceStatus();
  const chatMode = isTyping ? 'thinking' : mood === 'happy' ? 'speaking' : mood === 'thinking' ? 'thinking' : 'idle';
  const orbMode = voiceStatus !== 'idle' ? voiceStatus : chatMode;
  const orbStatus =
    voiceStatus === 'listening'
      ? t('chat.status.listening')
      : voiceStatus === 'speaking'
        ? t('chat.status.speaking')
        : isTyping
          ? t('chat.status.typing')
          : t('chat.status.idle');
  const canSend = Boolean(inputText.trim() || attachedImage);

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
        onMoveShouldSetPanResponder: (evt) => {
          const touches = getTouches(evt.nativeEvent);
          return touches.length === 2;
        },
        onPanResponderGrant: (evt) => {
          const touches = getTouches(evt.nativeEvent);
          if (touches.length !== 2) return;
          pinchStartRef.current = { distance: touchDistance(touches), zoom: textZoomRef.current };
        },
        onPanResponderMove: (evt) => {
          const touches = getTouches(evt.nativeEvent);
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
    // THE AGENT FIRST. `resetChatSession()` only ever touched the chat
    // stream — if `NaviBrowserAgent` was mid-task, its own loop kept calling
    // `/api/v1/browser/plan` every step, oblivious to the chat looking
    // "reset". Stopping it before clearing anything else means no request
    // is still in flight by the time the reset finishes, and stopping it
    // is itself cheap/idempotent when nothing is running (`getSharedBrowserAgent`
    // returns null, `?.stop` is a no-op).
    getSharedBrowserAgent()?.stop('Conversation réinitialisée.');
    // Product/session context (last search results, applied filters) is
    // conversational state exactly like the chat history it sits beside —
    // carrying it into a "reset" conversation would let a follow-up like
    // "lis-moi le premier" answer from a search that no longer exists.
    getNaviContextManager().reset();
    resetChatSession();
    setMood('idle');
    setAttachedImage(null);
  };

  const handleVoicePress = useCallback(async () => {
    if (listening) {
      // Stop means stop. `stopDictation` would still deliver the partial through
      // `onFinal`, i.e. send a message the user just cancelled.
      naviVoice.abortListening();
      setListening(false);
      setInputText('');
      return;
    }

    setListening(true);
    const started = await naviVoice.startDictation({
      onPartial: setInputText,
      onFinal: async (text) => {
        setListening(false);
        const trimmed = String(text || '').trim();
        if (!trimmed) {
          setInputText('');
          return;
        }
        setInputText(trimmed);
        await send(trimmed, { interactionMode: 'voice' });
      },
      onError: (code) => {
        setListening(false);
        setInputText('');
        if (code === 'unavailable') {
          Alert.alert('Dictée indisponible', 'La dictée demande une version installée de l’app.');
          return;
        }
        if (code === 'permission_denied') {
          Alert.alert('Micro nécessaire', "Navi a besoin du micro pour t'écouter.");
          return;
        }
        Alert.alert('Erreur de dictée', "Je n'ai pas réussi à écouter. Réessaie.");
      },
    });
    if (!started) {
      setListening(false);
    }
  }, [listening, send]);

  useEffect(() => {
    return () => {
      if (listening) {
        naviVoice.cancelDictation();
      }
    };
  }, [listening]);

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
    <View style={s.container}>
      {/* Follows the scheme, or dark mode renders black status text on a black
          bar and the top of the screen looks empty. */}
      <StatusBar barStyle={tokens.scheme === 'dark' ? 'light-content' : 'dark-content'} />
      <NaviScreenBackground box={window} />

      {/* Header — the orb, its name, and what it is doing. The design floats
          this over the ground rather than sitting it on a bar, so there is no
          divider: the header is just the first thing in the column. */}
      <View style={s.header}>
        <NaviOrb size={40} mode={orbMode} />
        <View style={s.hLeft}>
          <Text style={s.hName}>Navi</Text>
          {/* The status used to be carried by a coloured dot — green and amber
              are the same dot to a user with deuteranopia. It is now a word,
              with the orb's motion as the redundant channel. */}
          <Text style={s.hStatusText}>{orbStatus}</Text>
        </View>
        <View style={s.hRight}>
          {/* No mic here either. The draggable orb is the one microphone in the
              app now, on every screen — a second one in this header would be
              the same duplicate the browser dock had, just in a different
              corner. Only "new conversation" remains. */}
          {messages.length > 0 && (
            <TouchableOpacity
              onPress={onReset}
              style={s.headerBtn}
              accessibilityRole="button"
              accessibilityLabel="Nouvelle conversation"
            >
              <Ionicons name="create-outline" size={18} color={colors.accent} />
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
        contentContainerStyle={[s.bodyC, { paddingBottom: bodyPadBottom }]}
        showsVerticalScrollIndicator={false}
        {...pinchResponder.panHandlers}
      >
        {messages.length === 0 && (
          <Animated.View style={[s.hero, { opacity: fadeAnim, transform: [{ translateY: slideAnim }] }]}>
            <NaviOrb size={160} mode={orbMode} />
            <Text style={s.heroTitle}>{t('chat.hero.title')}</Text>
            {/* The hard-coded newline went with the translation: where this
                sentence should wrap differs by language and by the text size
                this app scales to. It wraps on its own now. */}
            <Text style={s.heroSub}>{t('chat.hero.sub')}</Text>
          </Animated.View>
        )}

        {/* The typing indicator lives inside the reply bubble now, so the dots
            are replaced in place by the first token rather than the bubble
            appearing separately underneath them and shifting the layout. */}
        {messages.map(renderMsg)}

        {/* THE DISCLAIMER, AT THE END OF THE CONVERSATION AND NOT AT THE START.
            Navi is an assistant for people who may take what it says at face
            value, so the caveat has to be somewhere they will actually meet it —
            and that is under the answer they just read, not in an onboarding
            screen they saw once. It appears only once there is a conversation:
            on an empty thread it would be a warning about nothing. */}
        {messages.length > 0 ? (
          <Text style={s.aiDisclaimer} accessibilityRole="text">
            {t('chat.disclaimer')}
          </Text>
        ) : null}
      </ScrollView>

      {/* The bottom stack: suggestion chips, then the composer, floating clear
          of the tab bar rather than sitting on a bar of their own — and clear of
          the keyboard once one is up, via `dockBottom`. */}
      <View style={[s.dock, { bottom: dockBottom }]} pointerEvents="box-none">
        {attachedImage && (
          <GlassCard depth="base" radius={22} style={s.previewBar} contentStyle={s.previewRow}>
            <Image source={{ uri: attachedImage.uri }} style={s.previewImg} />
            <View style={s.previewInfo}>
              <Text style={s.previewLabel}>Image attachée</Text>
              <Text style={s.previewHint}>Ajoute un message ou envoie directement</Text>
            </View>
            <TouchableOpacity
              onPress={removeImage}
              style={s.previewClose}
              accessibilityRole="button"
              accessibilityLabel="Retirer l'image"
            >
              <Ionicons name="close-circle" size={24} color={colors.error} />
            </TouchableOpacity>
          </GlassCard>
        )}

        {/* Every chip is one tap to a whole task — the lowest-effort input on
            the screen, and the one a user who finds typing hard relies on. They
            wrap rather than scroll so none of them can hide off-edge.

            Empty thread only. The dock floats over the conversation, so once
            messages exist the chips sit on top of them and cover the newest
            replies — the part of the screen the user is actually reading. */}
        {messages.length === 0 && (
          <View style={s.chips}>
            {SUGGESTIONS.map((c, i) => (
              <NaviChip
                key={i}
                label={t(c.key)}
                onPress={() => (c.action === 'photo' ? pickImage() : setInputText(t(c.key)))}
                accessibilityHint={
                  c.action === 'photo' ? 'Ouvre la caméra ou la galerie' : 'Place ce texte dans le message'
                }
              />
            ))}
          </View>
        )}

        <GlassCard depth="base" radius={30} style={s.composerShell} contentStyle={s.composer}>
          <TouchableOpacity
            style={s.attachBtn}
            onPress={pickImage}
            accessibilityRole="button"
            accessibilityLabel="Ajouter une image"
          >
            <Ionicons name="add-circle-outline" size={24} color={colors.accent} />
          </TouchableOpacity>
          <TextInput
            style={s.input}
            placeholder={t('chat.placeholder')}
            placeholderTextColor={colors.textMuted}
            value={inputText}
            onChangeText={setInputText}
            onSubmitEditing={onSend}
            returnKeyType="send"
            multiline
            maxLength={4000}
          />
          {/* The design's one filled control down here: a 42pt gradient disc.
              Dictation is not duplicated into it — `NaviFloatingMic` is mounted
              app-wide and owns the microphone on every screen, so a second mic
              here would be a second, competing way to start listening.

              SEND BECOMES STOP WHILE NAVI IS ANSWERING. It used to grey out and
              do nothing, which left a user who had just realised they asked the
              wrong question with no way to say so: their only options were to
              sit through an answer they did not want, or to send again — which
              aborts the first reply as a side effect and strands half of it in
              the transcript. The control the eye is already on is the one that
              should take it back. */}
          <TouchableOpacity
            onPress={isTyping ? cancelChatMessage : onSend}
            disabled={isTyping ? false : !canSend}
            accessibilityRole="button"
            accessibilityLabel={isTyping ? t('chat.stop') : t('chat.send')}
            accessibilityHint={isTyping ? t('chat.stop.hint') : undefined}
            accessibilityState={{ disabled: isTyping ? false : !canSend }}
            style={s.actionDisc}
          >
            <LinearGradient
              colors={gradients.action}
              locations={gradients.actionLocations}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={[s.actionDiscFill, { opacity: isTyping || canSend ? 1 : 0.45 }]}
            >
              {/* A square, not an arrow in another colour: the two states have
                  to be told apart by shape for anyone who cannot rely on the
                  fill, and the disc keeps its gradient in both. */}
              <Ionicons
                name={isTyping ? 'stop' : 'arrow-up'}
                size={isTyping ? 16 : 19}
                color={colors.textOnPrimary}
              />
            </LinearGradient>
          </TouchableOpacity>
        </GlassCard>
      </View>
    </View>
  );
}

/**
 * One-tap starting points for the empty state. Only three prompts remain so
 * the dock stays compact and easy to scan.
 */
// Keys, not labels: a module constant is evaluated once at import, so a label
// written here could never change language. It is also what gets typed into the
// composer when a chip is tapped, so the message sent is in the language being
// read.
const SUGGESTIONS = [
  { key: 'chat.suggest.joke' },
  { key: 'chat.suggest.focus' },
  { key: 'chat.suggest.youtube' },
];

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
  const { colors: c, surfaces: sf, font, minTouchTarget: tap, fonts: f } = t;
  const naviType = buildNaviType(f);
  const control = Math.max(38, tap * 0.86);

  return StyleSheet.create({
    // Transparent: the ambient ground is drawn behind everything by
    // NaviScreenBackground, and a background colour here would cover it.
    container: { flex: 1, backgroundColor: 'transparent' },

    header: {
      flexDirection: 'row', alignItems: 'center', gap: 11,
      paddingHorizontal: 18, paddingTop: Platform.OS === 'ios' ? 54 : 38, paddingBottom: 14,
    },
    hLeft: { flex: 1 },
    hName: { ...naviType.displaySm, fontSize: font(17), color: c.textPrimary },
    hStatusText: {
      ...naviType.captionSm, fontSize: font(11.5), color: c.textMuted, marginTop: 1,
    },
    hRight: { flexDirection: 'row', gap: 8 },
    headerBtn: {
      width: control, height: control, borderRadius: control / 2,
      backgroundColor: sf.glass, borderWidth: StyleSheet.hairlineWidth * 2, borderColor: sf.glassBorder,
      justifyContent: 'center', alignItems: 'center',
    },

    body: { flex: 1 },
    zoomPill: {
      position: 'absolute', top: Platform.OS === 'ios' ? 104 : 88, alignSelf: 'center', zIndex: 20,
      flexDirection: 'row', alignItems: 'center', gap: 6,
      paddingHorizontal: 14, minHeight: Math.max(34, tap * 0.7), borderRadius: NaviRadii.pill,
      backgroundColor: sf.glassStrong, borderWidth: StyleSheet.hairlineWidth * 2, borderColor: sf.glassStrongBorder,
    },
    zoomPillText: { fontFamily: f.bold, fontSize: font(12), color: c.accent },

    // `paddingBottom` is supplied by the caller: it tracks the dock, which moves
    // with the keyboard, so it cannot be a constant here.
    bodyC: { paddingHorizontal: 18, paddingTop: 4 },
    hero: { alignItems: 'center', paddingTop: 12 },
    heroTitle: {
      ...naviType.displayLg, fontSize: font(27), lineHeight: font(30),
      color: c.textPrimary, marginTop: 10,
    },
    heroSub: {
      ...naviType.body, fontSize: font(15), lineHeight: font(23),
      color: c.textSecondary, textAlign: 'center', marginTop: 8,
    },

    // Quiet on purpose: `textMuted` still clears 4.5:1 on this ground (see
    // naviPalette.check.js), so it is legible without competing with the reply
    // it sits under. A caveat that shouts is a caveat people learn to skip.
    aiDisclaimer: {
      ...naviType.body,
      fontSize: font(11.5),
      lineHeight: font(16),
      color: c.textMuted,
      textAlign: 'center',
      marginTop: 14,
      marginBottom: 4,
      paddingHorizontal: 16,
    },

    // `bottom` is supplied by the caller — it is the keyboard-aware anchor.
    dock: {
      position: 'absolute', left: 14, right: 14, gap: 10,
    },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },

    previewBar: { marginBottom: 2 },
    previewRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 10 },
    previewImg: { width: 52, height: 52, borderRadius: NaviRadii.sm },
    previewInfo: { flex: 1 },
    previewLabel: { fontFamily: f.bold, fontSize: font(13), color: c.textPrimary },
    previewHint: { fontFamily: f.regular, fontSize: font(11), color: c.textMuted, marginTop: 2 },
    previewClose: { padding: 4 },

    composerShell: {
      shadowColor: sf.shadow, shadowOpacity: 0.3, shadowRadius: 22,
      shadowOffset: { width: 0, height: 12 }, elevation: 8,
    },
    composer: {
      flexDirection: 'row', alignItems: 'flex-end', gap: 9,
      paddingLeft: 10, paddingRight: 9, paddingVertical: 9,
    },
    attachBtn: {
      width: 38, height: 38, borderRadius: 19,
      justifyContent: 'center', alignItems: 'center',
    },
    input: {
      flex: 1, fontFamily: f.medium, fontSize: font(14.5),
      color: c.textPrimary, paddingVertical: 9, maxHeight: font(110),
    },
    actionDisc: {
      width: 42, height: 42, borderRadius: 21,
      shadowColor: sf.shadow, shadowOpacity: 0.5, shadowRadius: 13,
      shadowOffset: { width: 0, height: 6 }, elevation: 6,
    },
    actionDiscFill: {
      width: 42, height: 42, borderRadius: 21,
      justifyContent: 'center', alignItems: 'center',
    },
  });
}
