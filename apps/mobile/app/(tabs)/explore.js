import NaviMascot from '@/components/NaviMascot';
import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import { Ionicons } from '@expo/vector-icons';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as ImagePicker from 'expo-image-picker';
import { useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert,
  Image,
  Platform, ScrollView,
  StyleSheet,
  Text, TouchableOpacity,
  View,
} from 'react-native';

export default function OcrScreen() {
  const [mode, setMode] = useState('menu'); // menu | camera | result
  const [image, setImage] = useState(null);
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef(null);
  const { tokens } = useNaviTheme();
  const { colors } = tokens;
  const s = useMemo(() => makeStyles(tokens), [tokens]);

  // ── Simuler l'OCR (remplacer par un vrai service plus tard) ──
  const processOCR = async (uri) => {
    setImage(uri);
    setLoading(true);
    setMode('result');
    // TODO: Envoyer l'image à un vrai service OCR (Google Vision, Tesseract, etc.)
    // Simulation :
    setTimeout(() => {
      setText(
        "Texte détecté par Navi :\n\n" +
        "Ceci est un exemple de texte reconnu par l'OCR. " +
        "Dans la version finale, l'image sera envoyée à un service " +
        "de reconnaissance de texte (Google Cloud Vision, Tesseract, etc.) " +
        "et le résultat sera affiché ici.\n\n" +
        "Navi pourra ensuite adapter l'affichage du texte reconnu " +
        "selon tes besoins d'accessibilité."
      );
      setLoading(false);
    }, 2000);
  };

  // ── Prendre une photo ────────────────────
  const takePicture = async () => {
    if (!cameraRef.current) return;
    const photo = await cameraRef.current.takePictureAsync({ quality: 0.7 });
    await processOCR(photo.uri);
  };

  // ── Choisir depuis la galerie ────────────
  const pickFromGallery = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.7,
    });
    if (!result.canceled && result.assets[0]) {
      await processOCR(result.assets[0].uri);
    }
  };

  // ── Ouvrir la caméra ─────────────────────
  const openCamera = async () => {
    if (!permission?.granted) {
      const result = await requestPermission();
      if (!result.granted) {
        Alert.alert('Permission requise', 'Navi a besoin de la caméra pour scanner du texte.');
        return;
      }
    }
    setMode('camera');
  };

  // ── Reset ────────────────────────────────
  const reset = () => {
    setMode('menu');
    setImage(null);
    setText('');
    setLoading(false);
  };

  // ── MENU ─────────────────────────────────
  if (mode === 'menu') {
    return (
      <View style={s.container}>
        <View style={s.header}>
          <Text style={s.headerTitle}>Paper Scanner</Text>
          <Text style={s.headerSub}>Extraire du texte depuis une image</Text>
        </View>

        <View style={s.heroWrap}>
          <NaviMascot size={120} mood="happy" style={{}} />
          <Text style={s.heroText}>
            Prends une photo ou choisis une image,{'\n'}je lis le texte pour toi !
          </Text>
        </View>

        <View style={s.actionsWrap}>
          <TouchableOpacity
            style={s.actionCard}
            onPress={openCamera}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel="Scanner du texte avec la caméra"
          >
            <View style={[s.actionIcon, { backgroundColor: colors.surfaceAlt }]}>
              <Ionicons name="scan-outline" size={28} color={colors.primary} />
            </View>
            <Text style={s.actionTitle}>Scanner</Text>
            <Text style={s.actionSub}>Pointer la caméra sur du texte</Text>
          </TouchableOpacity>

          <TouchableOpacity style={s.actionCard} onPress={async () => {
            if (!permission?.granted) {
              const result = await requestPermission();
              if (!result.granted) return;
            }
            openCamera();
          }} activeOpacity={0.8}>
            <View style={[s.actionIcon, { backgroundColor: colors.surfaceAlt }]}>
              <Ionicons name="camera-outline" size={28} color={colors.accent} />
            </View>
            <Text style={s.actionTitle}>Photo</Text>
            <Text style={s.actionSub}>Prendre une photo du texte</Text>
          </TouchableOpacity>

          <TouchableOpacity style={s.actionCard} onPress={pickFromGallery} activeOpacity={0.8}>
            <View style={[s.actionIcon, { backgroundColor: colors.surfaceAlt }]}>
              <Ionicons name="images-outline" size={28} color={colors.secondary} />
            </View>
            <Text style={s.actionTitle}>Galerie</Text>
            <Text style={s.actionSub}>Choisir une image existante</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  // ── CAMERA ───────────────────────────────
  if (mode === 'camera') {
    return (
      <View style={s.cameraContainer}>
        <CameraView ref={cameraRef} style={s.camera} facing="back">
          {/* Overlay */}
          <View style={s.cameraOverlay}>
            <View style={s.cameraTop}>
              <TouchableOpacity onPress={reset} style={s.cameraCloseBtn}>
                <Ionicons name="close" size={24} color="#fff" />
              </TouchableOpacity>
            </View>

            {/* Guide rectangle */}
            <View style={s.scanGuide}>
              <View style={[s.corner, s.cornerTL]} />
              <View style={[s.corner, s.cornerTR]} />
              <View style={[s.corner, s.cornerBL]} />
              <View style={[s.corner, s.cornerBR]} />
              <Text style={s.scanText}>Place le texte dans le cadre</Text>
            </View>

            <View style={s.cameraBottom}>
              <TouchableOpacity onPress={pickFromGallery} style={s.cameraSecondaryBtn}>
                <Ionicons name="images" size={24} color="#fff" />
              </TouchableOpacity>
              <TouchableOpacity onPress={takePicture} style={s.captureBtn}>
                <View style={s.captureBtnInner} />
              </TouchableOpacity>
              <View style={{ width: 48 }} />
            </View>
          </View>
        </CameraView>
      </View>
    );
  }

  // ── RESULT ───────────────────────────────
  return (
    <ScrollView style={s.container} contentContainerStyle={s.resultContent}>
      <View style={s.resultHeader}>
        <TouchableOpacity onPress={reset} style={s.backBtn}>
          <Ionicons name="arrow-back" size={22} color={colors.primary} />
        </TouchableOpacity>
        <Text style={s.resultTitle}>Résultat OCR</Text>
        <View style={{ width: 36 }} />
      </View>

      {image && (
        <View style={s.imagePreview}>
          <Image source={{ uri: image }} style={s.previewImg} resizeMode="cover" />
        </View>
      )}

      <View style={s.textCard}>
        <View style={s.textCardHeader}>
          <Ionicons name="document-text-outline" size={18} color={colors.primary} />
          <Text style={s.textCardTitle}>Texte reconnu</Text>
        </View>
        {loading ? (
          <View style={s.loadingWrap}>
            <NaviMascot size={80} mood="thinking" style={{}} />
            <Text style={s.loadingText}>Navi analyse l'image...</Text>
            <ActivityIndicator size="small" color={colors.accent} style={{ marginTop: 12 }} />
          </View>
        ) : (
          <Text style={s.recognizedText}>{text}</Text>
        )}
      </View>

      {!loading && (
        <View style={s.resultActions}>
          <TouchableOpacity style={s.resultBtn} onPress={() => {}}>
            <Ionicons name="copy-outline" size={18} color={colors.accent} />
            <Text style={s.resultBtnText}>Copier</Text>
          </TouchableOpacity>
          <TouchableOpacity style={s.resultBtn} onPress={() => {}}>
            <Ionicons name="share-outline" size={18} color={colors.accent} />
            <Text style={s.resultBtnText}>Partager</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[s.resultBtn, s.resultBtnPrimary]} onPress={() => {}}>
            <Ionicons name="sparkles" size={18} color="#fff" />
            <Text style={[s.resultBtnText, { color: '#fff' }]}>Adapter</Text>
          </TouchableOpacity>
        </View>
      )}
    </ScrollView>
  );
}

/**
 * The camera surfaces stay dark in both schemes — a viewfinder is a viewfinder,
 * and lightening the chrome around a live preview only makes the preview harder
 * to judge. Everything outside the camera follows the theme.
 *
 * The recognised text is the whole point of this screen, so it is rendered at
 * the user's full text scale rather than at a fixed size: someone using the
 * scanner because print is hard to read should not receive the result in 15pt.
 */
function makeStyles(t) {
  const { colors: c, font, minTouchTarget: tap } = t;

  return StyleSheet.create({
    container: { flex: 1, backgroundColor: c.background },

    // Header
    header: { paddingHorizontal: 24, paddingTop: Platform.OS === 'ios' ? 70 : 50 },
    headerTitle: { fontSize: font(24), fontWeight: '700', color: c.textPrimary },
    headerSub: { fontSize: font(14), color: c.textSecondary, marginTop: 4 },

    // Hero
    heroWrap: { alignItems: 'center', marginTop: 20 },
    heroText: { fontSize: font(15), color: c.textSecondary, textAlign: 'center', lineHeight: font(22), marginTop: 8 },

    // Actions menu
    actionsWrap: { flexDirection: 'row', paddingHorizontal: 16, gap: 10, marginTop: 28 },
    actionCard: {
      flex: 1, backgroundColor: c.surface, borderRadius: 18, padding: 16, alignItems: 'center',
      borderWidth: 1, borderColor: c.cardBorder, minHeight: tap * 2.5,
    },
    actionIcon: { width: 56, height: 56, borderRadius: 16, justifyContent: 'center', alignItems: 'center', marginBottom: 10 },
    actionTitle: { fontSize: font(14), fontWeight: '600', color: c.textPrimary },
    actionSub: { fontSize: font(11), color: c.textMuted, textAlign: 'center', marginTop: 4 },

    // Camera — deliberately dark in both schemes.
    cameraContainer: { flex: 1, backgroundColor: '#000' },
    camera: { flex: 1 },
    cameraOverlay: { flex: 1, justifyContent: 'space-between' },
    cameraTop: { flexDirection: 'row', justifyContent: 'flex-start', paddingTop: Platform.OS === 'ios' ? 60 : 40, paddingHorizontal: 20 },
    cameraCloseBtn: {
      width: Math.max(44, tap), height: Math.max(44, tap), borderRadius: Math.max(44, tap) / 2,
      backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', alignItems: 'center',
    },
    scanGuide: { alignSelf: 'center', width: 280, height: 180, justifyContent: 'center', alignItems: 'center' },
    scanText: { color: 'rgba(255,255,255,0.85)', fontSize: font(13), marginTop: 8 },
    corner: { position: 'absolute', width: 30, height: 30, borderColor: c.accent, borderWidth: 3 },
    cornerTL: { top: 0, left: 0, borderRightWidth: 0, borderBottomWidth: 0, borderTopLeftRadius: 8 },
    cornerTR: { top: 0, right: 0, borderLeftWidth: 0, borderBottomWidth: 0, borderTopRightRadius: 8 },
    cornerBL: { bottom: 0, left: 0, borderRightWidth: 0, borderTopWidth: 0, borderBottomLeftRadius: 8 },
    cornerBR: { bottom: 0, right: 0, borderLeftWidth: 0, borderTopWidth: 0, borderBottomRightRadius: 8 },
    cameraBottom: { flexDirection: 'row', justifyContent: 'space-around', alignItems: 'center', paddingBottom: Platform.OS === 'ios' ? 50 : 30, paddingHorizontal: 40 },
    cameraSecondaryBtn: {
      width: Math.max(48, tap), height: Math.max(48, tap), borderRadius: Math.max(48, tap) / 2,
      backgroundColor: 'rgba(255,255,255,0.2)', justifyContent: 'center', alignItems: 'center',
    },
    captureBtn: { width: 72, height: 72, borderRadius: 36, borderWidth: 4, borderColor: '#fff', justifyContent: 'center', alignItems: 'center' },
    captureBtnInner: { width: 56, height: 56, borderRadius: 28, backgroundColor: '#fff' },

    // Result
    resultContent: { paddingBottom: 40 },
    resultHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingTop: Platform.OS === 'ios' ? 60 : 40, paddingBottom: 12 },
    backBtn: {
      width: Math.max(36, tap), height: Math.max(36, tap), borderRadius: Math.max(36, tap) / 2,
      backgroundColor: c.surfaceAlt, justifyContent: 'center', alignItems: 'center',
    },
    resultTitle: { fontSize: font(17), fontWeight: '600', color: c.textPrimary },
    imagePreview: { marginHorizontal: 20, borderRadius: 16, overflow: 'hidden', height: 200, marginBottom: 16 },
    previewImg: { width: '100%', height: '100%' },
    textCard: { marginHorizontal: 20, backgroundColor: c.surface, borderRadius: 18, padding: 20, borderWidth: 1, borderColor: c.cardBorder },
    textCardHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 },
    textCardTitle: { fontSize: font(14), fontWeight: '600', color: c.primary },
    loadingWrap: { alignItems: 'center', paddingVertical: 20 },
    loadingText: { fontSize: font(14), color: c.textSecondary, marginTop: 8 },
    recognizedText: { fontSize: font(15), color: c.textPrimary, lineHeight: font(24) },
    resultActions: { flexDirection: 'row', paddingHorizontal: 20, gap: 10, marginTop: 16 },
    resultBtn: {
      flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
      backgroundColor: c.surfaceAlt, minHeight: tap, borderRadius: 12,
    },
    resultBtnPrimary: { backgroundColor: c.primary },
    resultBtnText: { fontSize: font(13), fontWeight: '600', color: c.primary },
    resultBtnTextPrimary: { color: c.textOnPrimary },
  });
}