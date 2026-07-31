import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { useRouter } from 'expo-router';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActionSheetIOS,
  Alert,
  Animated, Easing,
  Image,
  KeyboardAvoidingView, PanResponder, Platform,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text, TextInput, TouchableOpacity,
  View,
} from 'react-native';
import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import { NaviChatbotService } from '@/services/NaviChatbotService';
import { getSharedNaviUserStateAgent } from '@/services/NaviUserStateAgent';
import { offerTask } from '@/services/naviTaskHandoff';
import { admitTask } from '@/services/calculations/agentGuards';
import NaviMascot, { NaviMini } from './NaviMascot';
import naviVoice from './NaviVoice';

// ── Pinch-to-zoom for the conversation ─────
// Scaling the TEXT rather than transform-scaling the view: a transform would
// magnify the bubbles and push them off-screen sideways, forcing horizontal
// panning to read a line. Re-flowing at a larger font keeps every line readable
// at the same width, which is the point of zooming a conversation.
const TEXT_ZOOM_MIN = 1;
const TEXT_ZOOM_MAX = 2.2;
const BASE_BUBBLE_FONT = 15;
const BASE_BUBBLE_LINE = 22;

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
  const [messages, setMessages] = useState([]);
  const [isTyping, setIsTyping] = useState(false);
  const [mood, setMood] = useState('idle');
  const [attachedImage, setAttachedImage] = useState(null);
  const [textZoom, setTextZoom] = useState(1);
  const scrollRef = useRef(null);
  const chatRef = useRef(null);
  const { tokens } = useNaviTheme();
  const s = useMemo(() => makeStyles(tokens), [tokens]);
  const { colors } = tokens;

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

  const getChat = () => {
    if (!chatRef.current) chatRef.current = new NaviChatbotService({});
    return chatRef.current;
  };

  const onSend = async () => {
    const text = inputText.trim();
    if ((!text && !attachedImage) || isTyping) return;

    const displayText = text || 'Analyse cette image';
    const image = attachedImage?.base64 || null;

    // The empty Navi bubble is appended up front and then filled in place as
    // tokens arrive, so the answer appears to be written rather than to appear
    // all at once after a wait.
    let replyIndex = -1;
    setMessages((p) => {
      const next = [
        ...p,
        { role: 'user', text: displayText, image: attachedImage?.uri || null },
        { role: 'navi', text: '' },
      ];
      replyIndex = next.length - 1;
      return next;
    });

    setInputText('');
    setAttachedImage(null);
    setIsTyping(true);
    setMood('thinking');
    scrollDown();

    const response = await getChat().sendMessage(displayText, {
      image,
      onToken: (accumulated) => {
        setMessages((p) => {
          if (replyIndex < 0 || replyIndex >= p.length) return p;
          const next = [...p];
          next[replyIndex] = { ...next[replyIndex], text: accumulated };
          return next;
        });
        // Only the first token needs to clear the indicator; after that the
        // growing text is its own progress signal.
        setIsTyping(false);
        scrollDown();
      },
    });

    setIsTyping(false);

    if (response.isError) {
      setMessages((p) => {
        const next = [...p];
        if (replyIndex >= 0 && replyIndex < next.length) {
          next[replyIndex] = { ...next[replyIndex], text: response.errorMessage };
        }
        return next;
      });
      naviVoice.speak(response.errorMessage);
      setMood('idle');
      scrollDown();
      return;
    }

    // Agent 5 found something the Navigator tab can actually do.
    //
    // An admitted task opens the Navigator itself rather than waiting for a tap:
    // mentioning a site IS the instruction, and making someone confirm what they
    // just asked for is a step that earns nothing. `admitTask` is still the gate
    // — a vague, low-confidence or unknown-site classification never gets here,
    // and every individual action is checked again by `checkAction` once the
    // agent is running.
    //
    // The message is still posted, and still carries `webTask`, so the button
    // remains available for a task that was NOT admitted automatically and for
    // returning to one after leaving the tab.
    if (response.hasWebTask) {
      const task = response.webTask;
      setMessages((p) => [
        ...p,
        {
          role: 'navi',
          text: `Je peux ouvrir ${task.target_site} pour ${task.task_description || 'cette démarche'}.`,
          webTask: task,
        },
      ]);

      if (task.status === 'feasible' && admitTask(task).admitted) {
        offerTask(task, { origin: 'chat' });
        router.push('/(tabs)/');
      }
    }

    setMood('happy');
    naviVoice.chatResponse(response.text);
    setTimeout(() => setMood('idle'), 2000);
    scrollDown();
  };

  const onReset = () => {
    naviVoice.stop();
    chatRef.current?.reset();
    setMessages([]);
    setIsTyping(false);
    setMood('idle');
    setAttachedImage(null);
  };

  // ── Render message ───────────────────────

  // The pinch gesture and the user's adaptive text size are the SAME multiplier,
  // composed. Two independent zoom mechanisms fighting over one bubble is how
  // you end up with a user who set "grand" still pinching every message.
  const effectiveZoom = textZoom * tokens.fontScale;

  const renderMsg = (msg, i) => {
    const isNavi = msg.role === 'navi';
    // An empty Navi bubble is one that is still being written into.
    const awaitingFirstToken = isNavi && !msg.text;

    return (
      <View key={i} style={[s.msgRow, isNavi ? s.naviRow : s.userRow]}>
        {isNavi && <NaviMini size={30} style={s.miniWrap} />}
        <View style={[s.bubble, isNavi ? s.naviBubble : s.userBubble]}>
          {isNavi && <Text style={s.naviLabel}>Navi</Text>}
          {msg.image && (
            <Image source={{ uri: msg.image }} style={s.msgImage} resizeMode="cover" />
          )}

          {awaitingFirstToken ? (
            <View style={s.dots} accessibilityLabel="Navi écrit une réponse">
              {[0, 1, 2].map((d) => (
                <Animated.View
                  key={d}
                  style={[
                    s.dot,
                    {
                      opacity: pulseAnim.interpolate({ inputRange: [0, 1], outputRange: [0.3, 1] }),
                      transform: [
                        { scale: pulseAnim.interpolate({ inputRange: [0, 1], outputRange: [0.8, 1.2] }) },
                      ],
                    },
                  ]}
                />
              ))}
            </View>
          ) : (
            <Text
              style={[
                s.bubbleText,
                isNavi ? s.naviText : s.userText,
                { fontSize: BASE_BUBBLE_FONT * effectiveZoom, lineHeight: BASE_BUBBLE_LINE * effectiveZoom },
              ]}
            >
              {msg.text}
            </Text>
          )}

          {isNavi && !awaitingFirstToken && (
            <TouchableOpacity
              style={[s.speakBtn, { minHeight: tokens.minTouchTarget / 1.5 }]}
              onPress={() => naviVoice.chatResponse(msg.text)}
              accessibilityRole="button"
              accessibilityLabel="Lire la réponse à voix haute"
            >
              <Ionicons name="volume-medium-outline" size={16} color={colors.primary} />
            </TouchableOpacity>
          )}

          {isNavi && msg.webTask?.status === 'feasible' && (
            <TouchableOpacity
              style={[s.webTaskBtn, { minHeight: tokens.minTouchTarget }]}
              onPress={() => onOpenWebTask(msg.webTask)}
              accessibilityRole="button"
              accessibilityLabel="Ouvrir et faire pour toi"
              accessibilityHint={`Ouvre ${msg.webTask.target_site} et laisse Navi avancer pour vous`}
            >
              <Ionicons name="compass-outline" size={18} color="#FFFFFF" />
              <Text style={s.webTaskBtnText}>Ouvrir et faire pour toi</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
    );
  };

  return (
    <KeyboardAvoidingView style={s.container} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={90}>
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
            <Text style={s.heroTitle}>Discute avec Navi</Text>
            <Text style={s.heroSub}>Pose-moi n'importe quelle question{'\n'}ou envoie-moi une photo !</Text>
            <View style={s.chips}>
              {[
                { e: '💡', t: 'Explique-moi la relativité' },
                { e: '✍️', t: 'Écris-moi un poème' },
                { e: '💻', t: 'Aide-moi avec du code' },
                { e: '🌍', t: 'Traduis en anglais' },
                { e: '📸', t: 'Analyse une photo', action: 'photo' },
                { e: '🧮', t: 'Résous un problème de maths' },
              ].map((c, i) => (
                <TouchableOpacity key={i} style={s.chip} onPress={() => {
                  if (c.action === 'photo') { pickImage(); }
                  else { setInputText(c.t); }
                }} activeOpacity={0.7}>
                  <Text style={s.chipE}>{c.e}</Text>
                  <Text style={s.chipT}>{c.t}</Text>
                </TouchableOpacity>
              ))}
            </View>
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
    </KeyboardAvoidingView>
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
    chips: {
      flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 28,
      justifyContent: 'center', paddingHorizontal: 8,
    },
    chip: {
      flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: c.surface,
      paddingHorizontal: 12, minHeight: tap, borderRadius: 20,
      borderWidth: 1, borderColor: c.cardBorder,
    },
    chipE: { fontSize: font(15) },
    chipT: { fontSize: font(12), color: c.textSecondary, fontWeight: '500' },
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
