import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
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
import { getSharedNaviUserStateAgent } from '@/services/NaviUserStateAgent';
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

// ── Config API Mistral ─────────────────────
const API_URL = 'https://api.mistral.ai/v1/chat/completions';
const API_KEY = 'i3TJsxCR15YUBByyjlelaSKwJQpaconF';
const MODEL = 'mistral-large-latest';

const SYSTEM_PROMPT = "Tu es Navi, un assistant IA sympathique et serviable. Tu réponds en français par défaut. Tu es chaleureux, utilises des emojis de temps en temps, et tu aides sur tous les sujets : code, rédaction, maths, traduction, analyse d'images, etc. Tu gardes tes réponses concises mais complètes.";

export default function NaviIntakeScreen() {
  const [inputText, setInputText] = useState('');
  const [messages, setMessages] = useState([]);
  const [chatHistory, setChatHistory] = useState([]);
  const [isTyping, setIsTyping] = useState(false);
  const [mood, setMood] = useState('idle');
  const [attachedImage, setAttachedImage] = useState(null);
  const [textZoom, setTextZoom] = useState(1);
  const scrollRef = useRef(null);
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

  useEffect(() => {
    Animated.parallel([
      Animated.timing(fadeAnim, { toValue: 1, duration: 1000, useNativeDriver: true }),
      Animated.timing(slideAnim, { toValue: 0, duration: 800, easing: Easing.out(Easing.back(1.2)), useNativeDriver: true }),
    ]).start();
    Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, { toValue: 1, duration: 800, useNativeDriver: true }),
        Animated.timing(pulseAnim, { toValue: 0, duration: 800, useNativeDriver: true }),
      ])
    ).start();
  }, []);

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

  const onSend = async () => {
    const text = inputText.trim();
    if ((!text && !attachedImage) || isTyping) return;

    const displayText = text || 'Analyse cette image';
    setMessages(p => [...p, { role: 'user', text: displayText, image: attachedImage?.uri || null }]);
    setInputText('');
    setIsTyping(true);
    setMood('thinking');
    scrollDown();

    // Construire le contenu pour Mistral
    const userContent = [];
    if (attachedImage?.base64) {
      userContent.push({
        type: 'image_url',
        image_url: { url: 'data:image/jpeg;base64,' + attachedImage.base64 },
      });
    }
    userContent.push({ type: 'text', text: displayText });

    const newHistory = [...chatHistory, { role: 'user', content: userContent }];
    setChatHistory(newHistory);
    setAttachedImage(null);

    try {
      const apiMessages = [
        { role: 'system', content: SYSTEM_PROMPT },
        ...newHistory.map(function(m) {
          if (m.role === 'assistant') {
            return { role: 'assistant', content: m.content };
          }
          return { role: 'user', content: m.content };
        }),
      ];

      const response = await fetch(API_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + API_KEY,
        },
        body: JSON.stringify({
          model: MODEL,
          messages: apiMessages,
          max_tokens: 1024,
        }),
      });

      const data = await response.json();

      if (data.choices && data.choices[0]) {
        const naviReply = data.choices[0].message.content;
        setMessages(p => [...p, { role: 'navi', text: naviReply }]);
        setChatHistory(p => [...p, { role: 'assistant', content: naviReply }]);
        setMood('happy');
        naviVoice.chatResponse(naviReply);
        setTimeout(function() { setMood('idle'); }, 2000);
      } else if (data.message) {
        var errMsg = 'Oups : ' + data.message + ' 😅';
        setMessages(p => [...p, { role: 'navi', text: errMsg }]);
        naviVoice.speak(errMsg);
        setMood('idle');
      } else {
        var unknownMsg = 'Réponse inattendue du serveur 🤔';
        setMessages(p => [...p, { role: 'navi', text: unknownMsg }]);
        setMood('idle');
      }
    } catch (err) {
      var errorMsg = "Je n'arrive pas à me connecter pour l'instant 😅 Vérifie ta connexion internet.";
      setMessages(p => [...p, { role: 'navi', text: errorMsg }]);
      naviVoice.speak(errorMsg);
      setMood('idle');
    }

    setIsTyping(false);
    scrollDown();
  };

  const onReset = () => {
    naviVoice.stop();
    setMessages([]);
    setChatHistory([]);
    setIsTyping(false);
    setMood('idle');
    setAttachedImage(null);
  };

  // ── Render message ───────────────────────

  const renderMsg = (msg, i) => {
    const isNavi = msg.role === 'navi';
    return (
      <View key={i} style={[s.msgRow, isNavi ? s.naviRow : s.userRow]}>
        {isNavi && <NaviMini size={30} style={s.miniWrap} />}
        <View style={[s.bubble, isNavi ? s.naviBubble : s.userBubble]}>
          {isNavi && <Text style={s.naviLabel}>Navi</Text>}
          {msg.image && (
            <Image source={{ uri: msg.image }} style={s.msgImage} resizeMode="cover" />
          )}
          <Text
            style={[
              s.bubbleText,
              isNavi ? s.naviText : s.userText,
              { fontSize: BASE_BUBBLE_FONT * textZoom, lineHeight: BASE_BUBBLE_LINE * textZoom },
            ]}
          >
            {msg.text}
          </Text>
          {isNavi && (
            <TouchableOpacity style={s.speakBtn} onPress={() => naviVoice.chatResponse(msg.text)}>
              <Ionicons name="volume-medium-outline" size={16} color="#8B5CF6" />
            </TouchableOpacity>
          )}
        </View>
      </View>
    );
  };

  return (
    <KeyboardAvoidingView style={s.container} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={90}>
      <StatusBar barStyle="dark-content" />

      {/* Header */}
      <View style={s.header}>
        <View style={s.hLeft}>
          <NaviMini size={36} style={s.hAvatar} />
          <View>
            <Text style={s.hName}>Navi</Text>
            <View style={s.hStatus}>
              <View style={[s.hDot, { backgroundColor: isTyping ? '#F59E0B' : '#22C55E' }]} />
              <Text style={s.hStatusText}>{isTyping ? 'écrit...' : 'en ligne'}</Text>
            </View>
          </View>
        </View>
        <View style={s.hRight}>
          <TouchableOpacity onPress={() => naviVoice.toggle()} style={s.soundBtn}>
            <Ionicons name={naviVoice.isEnabled ? 'volume-high-outline' : 'volume-mute-outline'} size={18} color="#8B5CF6" />
          </TouchableOpacity>
          {messages.length > 0 && (
            <TouchableOpacity onPress={onReset} style={s.newBtn}>
              <Ionicons name="create-outline" size={18} color="#8B5CF6" />
            </TouchableOpacity>
          )}
        </View>
      </View>

      {/* Zoom level, shown only once the user has actually zoomed. Tap to reset —
          otherwise pinching back down to exactly 1x is fiddly. */}
      {textZoom > 1.01 && (
        <TouchableOpacity style={s.zoomPill} onPress={resetTextZoom} activeOpacity={0.8}>
          <Ionicons name="text" size={13} color="#6D28D9" />
          <Text style={s.zoomPillText}>{Math.round(textZoom * 100)}%</Text>
          <Ionicons name="close" size={13} color="#6D28D9" />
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

        {messages.map(renderMsg)}

        {isTyping && (
          <View style={[s.msgRow, s.naviRow]}>
            <NaviMini size={30} style={s.miniWrap} />
            <View style={[s.bubble, s.naviBubble, { paddingVertical: 14 }]}>
              <View style={s.dots}>
                {[0, 1, 2].map(i => (
                  <Animated.View key={i} style={[s.dot, {
                    opacity: pulseAnim.interpolate({ inputRange: [0, 1], outputRange: [0.3, 1] }),
                    transform: [{ scale: pulseAnim.interpolate({ inputRange: [0, 1], outputRange: [0.8, 1.2] }) }],
                  }]} />
                ))}
              </View>
            </View>
          </View>
        )}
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
            <Ionicons name="close-circle" size={24} color="#EF4444" />
          </TouchableOpacity>
        </View>
      )}

      {/* Input */}
      <View style={s.inputWrap}>
        <View style={s.inputBar}>
          <TouchableOpacity style={s.attachBtn} onPress={pickImage}>
            <Ionicons name="add-circle-outline" size={24} color="#8B5CF6" />
          </TouchableOpacity>
          <TextInput
            style={s.input}
            placeholder="Envoyer un message..."
            placeholderTextColor="#A1A1AA"
            value={inputText}
            onChangeText={setInputText}
            onSubmitEditing={onSend}
            returnKeyType="send"
            multiline
            maxLength={4000}
          />
          <TouchableOpacity style={s.mic}>
            <Ionicons name="mic-outline" size={20} color="#71717A" />
          </TouchableOpacity>
          <TouchableOpacity
            style={[s.send, (inputText.trim() || attachedImage) ? s.sendOn : {}]}
            onPress={onSend}
            disabled={(!inputText.trim() && !attachedImage) || isTyping}
          >
            <Ionicons name="arrow-up" size={18} color={(inputText.trim() || attachedImage) ? '#fff' : '#D4D4D8'} />
          </TouchableOpacity>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#FAFAFF' },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 16, paddingTop: Platform.OS === 'ios' ? 58 : 38, paddingBottom: 12, backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: '#F4F4F5' },
  hLeft: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  hAvatar: { borderRadius: 20, overflow: 'hidden' },
  hName: { fontSize: 17, fontWeight: '600', color: '#18181B' },
  hStatus: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 1 },
  hDot: { width: 6, height: 6, borderRadius: 3 },
  hStatusText: { fontSize: 12, color: '#A1A1AA' },
  hRight: { flexDirection: 'row', gap: 8 },
  soundBtn: { width: 36, height: 36, borderRadius: 18, backgroundColor: '#EDE9FE', justifyContent: 'center', alignItems: 'center' },
  newBtn: { width: 36, height: 36, borderRadius: 18, backgroundColor: '#EDE9FE', justifyContent: 'center', alignItems: 'center' },
  body: { flex: 1 },
  zoomPill: {
    position: 'absolute',
    top: Platform.OS === 'ios' ? 108 : 88,
    alignSelf: 'center',
    zIndex: 20,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#EDE9FE',
    borderWidth: 1,
    borderColor: '#DDD6FE',
  },
  zoomPillText: { fontSize: 12, fontWeight: '700', color: '#6D28D9' },
  bodyC: { padding: 16, paddingBottom: 20 },
  hero: { alignItems: 'center', paddingTop: 10 },
  heroTitle: { fontSize: 22, fontWeight: '700', color: '#1E1B4B', marginTop: 8 },
  heroSub: { fontSize: 15, color: '#71717A', textAlign: 'center', lineHeight: 22, marginTop: 6 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 28, justifyContent: 'center', paddingHorizontal: 8 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#fff', paddingHorizontal: 12, paddingVertical: 9, borderRadius: 20, borderWidth: 1, borderColor: '#DDD6FE' },
  chipE: { fontSize: 15 },
  chipT: { fontSize: 12, color: '#6D28D9', fontWeight: '500' },
  msgRow: { flexDirection: 'row', marginBottom: 12, alignItems: 'flex-end' },
  naviRow: { justifyContent: 'flex-start' },
  userRow: { justifyContent: 'flex-end' },
  miniWrap: { marginRight: 8 },
  bubble: { maxWidth: '80%', paddingHorizontal: 14, paddingVertical: 10, borderRadius: 20 },
  naviBubble: { backgroundColor: '#fff', borderBottomLeftRadius: 6, borderWidth: 1, borderColor: '#F4F4F5' },
  userBubble: { backgroundColor: '#8B5CF6', borderBottomRightRadius: 6 },
  naviLabel: { fontSize: 11, fontWeight: '600', color: '#8B5CF6', marginBottom: 2 },
  bubbleText: { fontSize: 15, lineHeight: 22 },
  naviText: { color: '#3F3F46' },
  userText: { color: '#fff' },
  msgImage: { width: 200, height: 150, borderRadius: 12, marginBottom: 8 },
  speakBtn: { marginTop: 6, alignSelf: 'flex-start', padding: 4 },
  dots: { flexDirection: 'row', gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#8B5CF6' },
  previewBar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 10, backgroundColor: '#fff', borderTopWidth: 1, borderTopColor: '#F4F4F5', gap: 12 },
  previewImg: { width: 56, height: 56, borderRadius: 12 },
  previewInfo: { flex: 1 },
  previewLabel: { fontSize: 13, fontWeight: '600', color: '#18181B' },
  previewHint: { fontSize: 11, color: '#A1A1AA', marginTop: 2 },
  previewClose: { padding: 4 },
  inputWrap: { backgroundColor: '#fff', paddingHorizontal: 12, paddingTop: 8, paddingBottom: Platform.OS === 'ios' ? 32 : 12, borderTopWidth: 1, borderTopColor: '#F4F4F5' },
  inputBar: { flexDirection: 'row', alignItems: 'flex-end', backgroundColor: '#F4F4F5', borderRadius: 24, paddingLeft: 6, paddingRight: 4, paddingVertical: 4 },
  attachBtn: { width: 36, height: 36, borderRadius: 18, justifyContent: 'center', alignItems: 'center' },
  input: { flex: 1, fontSize: 15, color: '#18181B', paddingVertical: 8, maxHeight: 100 },
  mic: { width: 36, height: 36, borderRadius: 18, justifyContent: 'center', alignItems: 'center' },
  send: { width: 36, height: 36, borderRadius: 18, justifyContent: 'center', alignItems: 'center', backgroundColor: '#E4E4E7' },
  sendOn: { backgroundColor: '#8B5CF6' },
});
