import GlassCard from '@/components/ui/GlassCard';
import GradientButton from '@/components/ui/GradientButton';
import NaviOrb from '@/components/ui/NaviOrb';
import NaviScreenBackground from '@/components/ui/NaviScreenBackground';
import { NAVI_TAB_BAR_SPACE } from '@/components/ui/NaviTabBar';
import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import { NaviRadii } from '@/app/naviDesignSystem';
import { NaviFonts, NaviType } from '@/constants/naviFonts';
import { Ionicons } from '@expo/vector-icons';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { LinearGradient } from 'expo-linear-gradient';
import * as ImagePicker from 'expo-image-picker';
import { useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert,
  Image,
  Platform, Pressable, ScrollView,
  StyleSheet,
  Text, TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';

/** The two places an image can come from. The design shows a third, Files,
 *  which this app has no picker for — offering a dead third tab would be worse
 *  than showing the two that work. */
const SOURCES = [
  { id: 'camera', label: 'Caméra' },
  { id: 'gallery', label: 'Galerie' },
];

/**
 * The design's hatched drop zone. `repeating-linear-gradient` has no RN
 * equivalent, so the stripes are drawn as rotated bars — cheap, static, and
 * `pointerEvents="none"` because they are texture, not content.
 */
function HatchedField({ color }) {
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {Array.from({ length: 22 }).map((_, i) => (
        <View
          key={i}
          style={{
            position: 'absolute',
            top: -120,
            left: i * 18 - 60,
            width: 9,
            height: 420,
            backgroundColor: color,
            transform: [{ rotate: '45deg' }],
          }}
        />
      ))}
    </View>
  );
}

export default function OcrScreen() {
  const [mode, setMode] = useState('menu'); // menu | camera | result
  const [source, setSource] = useState('camera');
  const [image, setImage] = useState(null);
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef(null);
  const { tokens } = useNaviTheme();
  const { colors, surfaces, gradients } = tokens;
  const s = useMemo(() => makeStyles(tokens), [tokens]);
  const window = useWindowDimensions();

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

  /** The drop zone and the segmented control both lead here. */
  const startCapture = () => (source === 'gallery' ? pickFromGallery() : openCamera());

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
      <View style={s.screen}>
        <NaviScreenBackground box={window} />
        <ScrollView contentContainerStyle={s.menuContent}>
          <Text style={[NaviType.displayLg, s.title]}>Scanner</Text>
          <Text style={s.subtitle}>Pointe vers tout ce que tu préfères ne pas lire.</Text>

          {/* Source picker. The active segment carries the gradient AND the
              bolder weight, so the choice is not signalled by colour alone. */}
          <View style={s.segment}>
            {SOURCES.map((item) => {
              const active = item.id === source;
              return (
                <Pressable
                  key={item.id}
                  onPress={() => setSource(item.id)}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: active }}
                  accessibilityLabel={item.label}
                  style={s.segmentItem}
                >
                  {active ? (
                    <LinearGradient
                      colors={gradients.action}
                      locations={gradients.actionLocations}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 1 }}
                      style={s.segmentFill}
                    >
                      <Text style={[s.segmentText, { color: colors.textOnPrimary }]}>
                        {item.label}
                      </Text>
                    </LinearGradient>
                  ) : (
                    <View style={s.segmentFill}>
                      <Text style={[s.segmentTextIdle, { color: colors.textSecondary }]}>
                        {item.label}
                      </Text>
                    </View>
                  )}
                </Pressable>
              );
            })}
          </View>

          <Pressable
            onPress={startCapture}
            accessibilityRole="button"
            accessibilityLabel={
              source === 'gallery' ? 'Choisir une image dans la galerie' : 'Ouvrir la caméra'
            }
            accessibilityHint="Navi lira le texte à ta place"
            style={s.dropZone}
          >
            <HatchedField color={surfaces.trackIdle} />
            <View style={[s.bracket, s.bracketTL, { borderColor: colors.secondary }]} />
            <View style={[s.bracket, s.bracketBR, { borderColor: colors.accent }]} />
            <Ionicons
              name={source === 'gallery' ? 'images-outline' : 'scan-outline'}
              size={30}
              color={colors.accent}
            />
            <Text style={s.dropText}>
              {source === 'gallery' ? 'Choisis une image' : 'Cadre le document'}
            </Text>
            <Text style={s.dropHint}>Je lis le texte pour toi</Text>
          </Pressable>

          <GlassCard depth="base" radius={30} style={s.introCard} contentStyle={s.introPad}>
            <View style={s.introHead}>
              <NaviOrb size={30} mode="idle" />
              <View style={{ flex: 1 }}>
                <Text style={[NaviType.displaySm, s.introTitle]}>Comment ça marche</Text>
                <Text style={s.introMeta}>Photo, ordonnance, courrier — tout se lit</Text>
              </View>
            </View>
            <Text style={s.introBody}>
              Prends une photo ou choisis une image : je reconnais le texte, je te le lis à voix
              haute, et je le réécris en clair si c’est écrit trop petit ou trop compliqué.
            </Text>
          </GlassCard>
        </ScrollView>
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
              <TouchableOpacity
                onPress={reset}
                style={s.cameraCloseBtn}
                accessibilityRole="button"
                accessibilityLabel="Fermer la caméra"
              >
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
              <TouchableOpacity
                onPress={pickFromGallery}
                style={s.cameraSecondaryBtn}
                accessibilityRole="button"
                accessibilityLabel="Choisir dans la galerie"
              >
                <Ionicons name="images" size={24} color="#fff" />
              </TouchableOpacity>
              <TouchableOpacity
                onPress={takePicture}
                style={s.captureBtn}
                accessibilityRole="button"
                accessibilityLabel="Prendre la photo"
              >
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
    <View style={s.screen}>
      <NaviScreenBackground box={window} />
      <ScrollView contentContainerStyle={s.resultContent}>
        <View style={s.resultHeader}>
          <TouchableOpacity
            onPress={reset}
            style={s.backBtn}
            accessibilityRole="button"
            accessibilityLabel="Revenir au scanner"
          >
            <Ionicons name="arrow-back" size={20} color={colors.accent} />
          </TouchableOpacity>
          <Text style={[NaviType.displaySm, s.resultTitle]}>Résultat</Text>
          <View style={{ width: 40 }} />
        </View>

        {image && (
          <View style={s.imagePreview}>
            <Image source={{ uri: image }} style={s.previewImg} resizeMode="cover" />
          </View>
        )}

        <GlassCard depth="base" radius={30} style={s.textCard} contentStyle={s.introPad}>
          <View style={s.introHead}>
            <NaviOrb size={30} mode={loading ? 'thinking' : 'speaking'} />
            <View style={{ flex: 1 }}>
              <Text style={[NaviType.displaySm, s.introTitle]}>Texte reconnu</Text>
              <Text style={s.introMeta}>
                {loading ? 'Navi analyse l’image…' : 'En clair, à ta taille de lecture'}
              </Text>
            </View>
          </View>

          {loading ? (
            <View style={s.loadingWrap} accessibilityLiveRegion="polite">
              <ActivityIndicator size="small" color={colors.accent} />
              <Text style={s.loadingText}>Navi analyse l&apos;image…</Text>
            </View>
          ) : (
            <Text style={s.recognizedText}>{text}</Text>
          )}
        </GlassCard>

        {!loading && (
          <View style={s.resultActions}>
            <GradientButton
              label="Lire à voix haute"
              onPress={() => {}}
              height={46}
              style={{ flex: 1, minWidth: 150 }}
            />
            <TouchableOpacity
              style={s.ghostBtn}
              onPress={() => {}}
              accessibilityRole="button"
              accessibilityLabel="Copier le texte"
            >
              <Ionicons name="copy-outline" size={17} color={colors.textSecondary} />
              <Text style={s.ghostBtnText}>Copier</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={s.ghostBtn}
              onPress={() => {}}
              accessibilityRole="button"
              accessibilityLabel="Partager le texte"
            >
              <Ionicons name="share-outline" size={17} color={colors.textSecondary} />
              <Text style={s.ghostBtnText}>Partager</Text>
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>
    </View>
  );
}

/**
 * The camera surfaces stay dark in both schemes — a viewfinder is a viewfinder,
 * and lightening the chrome around a live preview only makes the preview harder
 * to judge. Everything outside the camera follows the theme and sits on the
 * ambient ground.
 *
 * The recognised text is the whole point of this screen, so it is rendered at
 * the user's full text scale rather than at a fixed size: someone using the
 * scanner because print is hard to read should not receive the result in 15pt.
 */
function makeStyles(t) {
  const { colors: c, surfaces: sf, font, minTouchTarget: tap } = t;

  return StyleSheet.create({
    screen: { flex: 1 },

    menuContent: {
      paddingHorizontal: 18,
      paddingTop: Platform.OS === 'ios' ? 62 : 46,
      paddingBottom: NAVI_TAB_BAR_SPACE + 24,
    },
    title: { fontSize: font(27), lineHeight: font(31), color: c.textPrimary },
    subtitle: {
      fontFamily: NaviFonts.regular, fontSize: font(13.5),
      color: c.textSecondary, marginTop: 4, marginBottom: 18,
    },

    segment: {
      flexDirection: 'row', gap: 7, padding: 5, marginBottom: 16,
      borderRadius: 20,
      backgroundColor: sf.glassSoft,
      borderWidth: StyleSheet.hairlineWidth * 2, borderColor: sf.glassBorder,
    },
    segmentItem: { flex: 1 },
    segmentFill: {
      height: Math.max(42, tap - 2), borderRadius: 16,
      alignItems: 'center', justifyContent: 'center',
    },
    segmentText: { fontFamily: NaviFonts.bold, fontSize: font(12.5) },
    segmentTextIdle: { fontFamily: NaviFonts.semibold, fontSize: font(12.5) },

    dropZone: {
      height: 186, borderRadius: 26, overflow: 'hidden',
      alignItems: 'center', justifyContent: 'center', gap: 6,
      backgroundColor: sf.glassSoft,
      borderWidth: StyleSheet.hairlineWidth * 2, borderColor: sf.glassBorder,
      marginBottom: 14,
    },
    dropText: { fontFamily: NaviFonts.bold, fontSize: font(14), color: c.textPrimary, marginTop: 4 },
    dropHint: { fontFamily: NaviFonts.regular, fontSize: font(12), color: c.textSecondary },
    // The design's two corner brackets: blue top-left, pink bottom-right.
    bracket: { position: 'absolute', width: 26, height: 26, borderWidth: 2 },
    bracketTL: {
      left: 16, top: 16, borderRightWidth: 0, borderBottomWidth: 0, borderTopLeftRadius: 8,
    },
    bracketBR: {
      right: 16, bottom: 16, borderLeftWidth: 0, borderTopWidth: 0, borderBottomRightRadius: 8,
    },

    introCard: { marginBottom: 14 },
    introPad: { padding: 20 },
    introHead: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 14 },
    introTitle: { fontSize: font(15), color: c.textPrimary },
    introMeta: {
      fontFamily: NaviFonts.semibold, fontSize: font(11), color: c.textMuted, marginTop: 2,
    },
    introBody: {
      fontFamily: NaviFonts.regular, fontSize: font(14.5),
      lineHeight: font(22.5), color: c.textPrimary,
    },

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
    scanText: { color: 'rgba(255,255,255,0.85)', fontFamily: NaviFonts.semibold, fontSize: font(13), marginTop: 8 },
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
    resultContent: {
      paddingHorizontal: 18,
      paddingTop: Platform.OS === 'ios' ? 58 : 42,
      paddingBottom: NAVI_TAB_BAR_SPACE + 24,
    },
    resultHeader: {
      flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
      marginBottom: 14,
    },
    backBtn: {
      width: Math.max(40, tap * 0.86), height: Math.max(40, tap * 0.86),
      borderRadius: Math.max(40, tap * 0.86) / 2,
      backgroundColor: sf.glass,
      borderWidth: StyleSheet.hairlineWidth * 2, borderColor: sf.glassBorder,
      justifyContent: 'center', alignItems: 'center',
    },
    resultTitle: { fontSize: font(17), color: c.textPrimary },
    imagePreview: { borderRadius: 26, overflow: 'hidden', height: 190, marginBottom: 14 },
    previewImg: { width: '100%', height: '100%' },
    textCard: { marginBottom: 14 },
    loadingWrap: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10 },
    loadingText: { fontFamily: NaviFonts.semibold, fontSize: font(14), color: c.textSecondary },
    recognizedText: {
      fontFamily: NaviFonts.regular, fontSize: font(15),
      color: c.textPrimary, lineHeight: font(24),
    },
    resultActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    ghostBtn: {
      flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
      height: 46, paddingHorizontal: 18, borderRadius: NaviRadii.pill,
      backgroundColor: sf.glass,
      borderWidth: StyleSheet.hairlineWidth * 2, borderColor: sf.glassStrongBorder,
    },
    ghostBtnText: { fontFamily: NaviFonts.bold, fontSize: font(13.5), color: c.textSecondary },
  });
}
