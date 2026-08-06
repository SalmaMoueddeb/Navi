/**
 * NAVI — scanner: photo, gallery or PDF → adapted reading view.
 *
 * Same presentation core as the app UI and web pages (`presentationFor`).
 * Document lives only in `scanSession` for this screen — clear on leave.
 */

import ScanBlockView from '@/components/ScanBlockView';
import naviVoice from '@/components/NaviVoice';
import GlassCard from '@/components/ui/GlassCard';
import NaviOrb from '@/components/ui/NaviOrb';
import NaviScreenBackground from '@/components/ui/NaviScreenBackground';
import { NAVI_TAB_BAR_SPACE } from '@/components/ui/NaviTabBar';
import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import { presentationFor } from '@/services/calculations/contentPresentation';
import {
  blocksAsText,
  readAloudLabelFor,
  readAloudTextFor,
} from '@/services/calculations/scanReadAloud';
import { hasScanContent, readScanDocument } from '@/services/scanRead';
import {
  clearScanSession,
  setScanDocument,
} from '@/services/scanSession';
import { NaviRadii } from '@/constants/naviDesignSystem';
import { NaviFonts, NaviType } from '@/constants/naviFonts';
import { Ionicons } from '@expo/vector-icons';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { LinearGradient } from 'expo-linear-gradient';
import * as ImagePicker from 'expo-image-picker';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Platform, Pressable, ScrollView,
  StyleSheet,
  Text, TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';

/** The three places a document can come from. The design's third tab was held
 *  back while it had no picker behind it — a dead tab is worse than two working
 *  ones — and it is drawn now because there is one: PDFs go through
 *  `pickPdf`, which reads the first five pages. */
const SOURCES = [
  { id: 'camera', label: 'Caméra' },
  { id: 'gallery', label: 'Galerie' },
  { id: 'pdf', label: 'PDF' },
];

/** What the drop zone says for each source. The zone is one control that changes
 *  meaning with the segment above it, so its words have to change with it —
 *  « Cadre le document » in front of a file picker would be a lie. */
const SOURCE_COPY = {
  camera: {
    icon: 'scan-outline',
    title: 'Cadre le document',
    hint: 'Je lis le texte pour toi',
    a11y: 'Ouvrir la caméra',
  },
  gallery: {
    icon: 'images-outline',
    title: 'Choisis une image',
    hint: 'Je lis le texte pour toi',
    a11y: 'Choisir une image dans la galerie',
  },
  pdf: {
    icon: 'document-outline',
    title: 'Choisis un PDF',
    hint: 'Je lis les 5 premières pages',
    a11y: 'Ouvrir un PDF',
  },
};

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
  const [doc, setDoc] = useState(null);
  const [loading, setLoading] = useState(false);
  const [viewMode, setViewMode] = useState('adapted'); // adapted | original | simplified
  const [pdfBase64, setPdfBase64] = useState(null);
  const [speaking, setSpeaking] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef(null);
  const { tokens } = useNaviTheme();
  const { colors, surfaces, gradients } = tokens;
  const presentation = useMemo(() => presentationFor(tokens), [tokens]);
  const s = useMemo(
    () => makeStyles(tokens, presentation),
    [tokens, presentation]
  );
  const window = useWindowDimensions();

  // Closing the screen empties the session — no persistence.
  useEffect(() => () => {
    clearScanSession();
    naviVoice.stop?.();
  }, []);

  const processImage = async (uri, base64) => {
    setImage(uri);
    setLoading(true);
    setMode('result');
    setDoc(null);
    setViewMode(presentation.simplify === 'default' ? 'simplified' : 'adapted');
    try {
      if (!base64) {
        Alert.alert('Lecture impossible', 'Navi n’a pas reçu l’image. Réessaie.');
        setMode('menu');
        setImage(null);
        return;
      }
      const result = await readScanDocument({ imageBase64: base64 });
      const stored = setScanDocument({
        ...result,
        imageUri: uri,
        source: 'image',
      });
      setDoc(stored);
      if (
        result.readable &&
        hasScanContent(result) &&
        presentation.speak &&
        (result.simplified || result.summary || blocksAsText(result.blocks))
      ) {
        // Same view rule as the button — the mode was just set above.
        const view = presentation.simplify === 'default' ? 'simplified' : 'adapted';
        const toSpeak = readAloudTextFor(result, view);
        if (toSpeak) {
          setSpeaking(true);
          naviVoice.speak(toSpeak).finally(() => setSpeaking(false));
        }
      }
    } catch {
      Alert.alert(
        'Lecture indisponible',
        'Navi n’a pas pu lire ce document pour le moment. Réessaie plus tard.'
      );
      setMode('menu');
      setImage(null);
    } finally {
      setLoading(false);
    }
  };

  const takePicture = async () => {
    if (!cameraRef.current) return;
    const photo = await cameraRef.current.takePictureAsync({
      quality: 0.7,
      base64: true,
    });
    await processImage(photo.uri, photo.base64);
  };

  const pickFromGallery = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.7,
      base64: true,
    });
    if (!result.canceled && result.assets[0]) {
      await processImage(result.assets[0].uri, result.assets[0].base64);
    }
  };

  const pickPdf = async () => {
    const result = await DocumentPicker.getDocumentAsync({
      type: 'application/pdf',
      copyToCacheDirectory: true,
    });
    if (result.canceled || !result.assets?.[0]?.uri) return;

    setImage(null);
    setLoading(true);
    setMode('result');
    setDoc(null);
    setViewMode(presentation.simplify === 'default' ? 'simplified' : 'adapted');
    try {
      const file = new File(result.assets[0].uri);
      const b64 = await file.base64();
      setPdfBase64(b64);
      const read = await readScanDocument({
        pdfBase64: b64,
        pageFrom: 1,
        pageTo: 5,
      });
      const stored = setScanDocument({
        ...read,
        source: 'pdf',
        nextPageFrom: (read.pages_read?.slice(-1)[0] || 5) + 1,
      });
      setDoc(stored);
      if (
        read.readable &&
        hasScanContent(read) &&
        presentation.speak &&
        (read.simplified || read.summary || blocksAsText(read.blocks))
      ) {
        const view = presentation.simplify === 'default' ? 'simplified' : 'adapted';
        const toSpeak = readAloudTextFor(read, view);
        if (toSpeak) {
          setSpeaking(true);
          naviVoice.speak(toSpeak).finally(() => setSpeaking(false));
        }
      }
    } catch {
      Alert.alert(
        'Lecture indisponible',
        'Navi n’a pas pu lire ce PDF pour le moment.'
      );
      setMode('menu');
      setPdfBase64(null);
    } finally {
      setLoading(false);
    }
  };

  const readMorePdf = async () => {
    if (!pdfBase64 || !doc?.nextPageFrom) return;
    setLoading(true);
    try {
      const from = doc.nextPageFrom;
      const more = await readScanDocument({
        pdfBase64,
        pageFrom: from,
        pageTo: from + 4,
      });
      if (!more.pages_read?.length) {
        Alert.alert('Fin du document', 'Il n’y a plus de pages à lire.');
        return;
      }
      const merged = setScanDocument({
        ...doc,
        ...more,
        title: doc.title || more.title,
        blocks: [...(doc.blocks || []), ...(more.blocks || [])].slice(0, 120),
        summary: [doc.summary, more.summary].filter(Boolean).join(' '),
        simplified: [doc.simplified, more.simplified].filter(Boolean).join('\n\n'),
        key_facts: [...(doc.key_facts || []), ...(more.key_facts || [])].slice(0, 40),
        pages_read: [...(doc.pages_read || []), ...(more.pages_read || [])],
        nextPageFrom: (more.pages_read.slice(-1)[0] || from + 4) + 1,
        source: 'pdf',
      });
      setDoc(merged);
    } catch {
      Alert.alert('Suite indisponible', 'Réessaie dans un moment.');
    } finally {
      setLoading(false);
    }
  };

  const openCamera = async () => {
    if (!permission?.granted) {
      const result = await requestPermission();
      if (!result.granted) {
        Alert.alert(
          'Permission requise',
          'Navi a besoin de la caméra pour scanner un document.'
        );
        return;
      }
    }
    setMode('camera');
  };

  /** The drop zone and the segmented control both lead here. */
  const startCapture = () => {
    if (source === 'gallery') return pickFromGallery();
    if (source === 'pdf') return pickPdf();
    return openCamera();
  };

  // ── Reset ────────────────────────────────
  const reset = () => {
    naviVoice.stop?.();
    setSpeaking(false);
    clearScanSession();
    setMode('menu');
    setImage(null);
    setDoc(null);
    setPdfBase64(null);
    setLoading(false);
  };

  // One button, two jobs: read what is on screen, or stop reading it.
  //
  // A speaker button with no stop is a trap for the reader this screen exists
  // for — four thousand characters of administrative French with no way out but
  // closing the app. Same control, so there is nothing new to find.
  const handleReadAloud = async () => {
    if (speaking) {
      await naviVoice.stop?.();
      setSpeaking(false);
      return;
    }
    const text = readAloudTextFor(doc, viewMode);
    if (!text) return;
    setSpeaking(true);
    try {
      await naviVoice.speak(text);
    } finally {
      // Resolves on done, error AND stopped, so the icon always comes back.
      setSpeaking(false);
    }
  };

  const [speakingBlock, setSpeakingBlock] = useState(-1);

  const speakBlock = async (text, index) => {
    const spoken = String(text || '').trim();
    if (!spoken) return;
    await naviVoice.stop?.();
    if (speakingBlock === index) {
      setSpeakingBlock(-1);
      return;
    }
    setSpeakingBlock(index);
    try {
      await naviVoice.speak(spoken);
    } finally {
      setSpeakingBlock(-1);
    }
  };

  // Switching view while it talks would leave the voice reading the view the
  // reader just left — the exact mismatch this is here to remove.
  const changeViewMode = (next) => {
    if (next === viewMode) return;
    if (speaking || speakingBlock >= 0) {
      naviVoice.stop?.();
      setSpeaking(false);
      setSpeakingBlock(-1);
    }
    setViewMode(next);
  };

  const captureSize = Math.max(
    72,
    presentation.minTouchTarget * (presentation.minTouchTarget > 52 ? 1.35 : 1)
  );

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
            accessibilityLabel={SOURCE_COPY[source].a11y}
            accessibilityHint="Navi lira le texte à ta place"
            style={s.dropZone}
          >
            <HatchedField color={surfaces.trackIdle} />
            <View style={[s.bracket, s.bracketTL, { borderColor: colors.secondary }]} />
            <View style={[s.bracket, s.bracketBR, { borderColor: colors.accent }]} />
            <Ionicons name={SOURCE_COPY[source].icon} size={30} color={colors.accent} />
            <Text style={s.dropText}>{SOURCE_COPY[source].title}</Text>
            <Text style={s.dropHint}>{SOURCE_COPY[source].hint}</Text>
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

            <View style={s.scanGuide}>
              <View style={[s.corner, s.cornerTL]} />
              <View style={[s.corner, s.cornerTR]} />
              <View style={[s.corner, s.cornerBL]} />
              <View style={[s.corner, s.cornerBR]} />
              <Text style={s.scanText}>Place le document dans le cadre</Text>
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
                style={[
                  s.captureBtn,
                  { width: captureSize, height: captureSize, borderRadius: captureSize / 2 },
                ]}
                accessibilityRole="button"
                accessibilityLabel="Prendre la photo"
              >
                <View
                  style={[
                    s.captureBtnInner,
                    {
                      width: captureSize * 0.78,
                      height: captureSize * 0.78,
                      borderRadius: (captureSize * 0.78) / 2,
                    },
                  ]}
                />
              </TouchableOpacity>
              <View style={{ width: Math.max(48, presentation.minTouchTarget) }} />
            </View>
          </View>
        </CameraView>
      </View>
    );
  }

  // ── RESULT ───────────────────────────────
  const usable = !!(doc?.readable && hasScanContent(doc));
  const bodyText = (() => {
    if (!doc || !usable) return '';
    if (viewMode === 'simplified') {
      return doc.simplified || doc.summary || blocksAsText(doc.blocks);
    }
    if (viewMode === 'original') {
      return blocksAsText(doc.blocks) || doc.summary;
    }
    return null;
  })();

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

        {/* The four views, in the menu's own segmented control — the active one
            carries the gradient AND the bolder weight, so which view you are in
            is never signalled by colour alone. SECTIONS FIRST: one passage at a
            time is what this screen is for; the other three are whole-document
            views. */}
        {usable && (
          <View style={s.segment}>
            {[
              { id: 'sections', label: 'Sections' },
              { id: 'adapted', label: 'Adapté' },
              { id: 'simplified', label: 'Simplifié' },
              { id: 'original', label: 'Original' },
            ].map((opt) => {
              const active = viewMode === opt.id;
              return (
                <Pressable
                  key={opt.id}
                  onPress={() => changeViewMode(opt.id)}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: active }}
                  accessibilityLabel={opt.label}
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
                        {opt.label}
                      </Text>
                    </LinearGradient>
                  ) : (
                    <View style={s.segmentFill}>
                      <Text style={[s.segmentTextIdle, { color: colors.textSecondary }]}>
                        {opt.label}
                      </Text>
                    </View>
                  )}
                </Pressable>
              );
            })}
          </View>
        )}

        <GlassCard depth="base" radius={30} style={s.textCard} contentStyle={s.introPad}>
          <View style={s.introHead}>
            <NaviOrb size={30} mode={loading ? 'thinking' : speaking ? 'speaking' : 'idle'} />
            <View style={{ flex: 1 }}>
              <Text style={[NaviType.displaySm, s.introTitle]}>Texte reconnu</Text>
              <Text style={s.introMeta}>
                {loading ? 'Navi analyse le document…' : 'En clair, à ta taille de lecture'}
              </Text>
            </View>
          </View>

          {loading ? (
            <View style={s.loadingWrap} accessibilityLiveRegion="polite">
              <ActivityIndicator size="small" color={colors.accent} />
              <Text style={s.loadingText}>Navi lit le document…</Text>
            </View>
          ) : !usable ? (
            <View accessibilityLiveRegion="polite">
              <Text style={s.recognizedText}>
                {doc?.summary ||
                  'Document illisible — photo floue ou page vide. Reprends la photo.'}
              </Text>
              <GradientButton
                label="Reprendre"
                onPress={openCamera}
                height={46}
                style={{ marginTop: 14 }}
              />
            </View>
          ) : viewMode === 'sections' ? (
            <ScanBlockView
              blocks={doc.blocks}
              imageUri={image}
              presentation={presentation}
              onSpeak={speakBlock}
              speakingIndex={speakingBlock}
            />
          ) : viewMode === 'adapted' ? (
            <AdaptedBody doc={doc} styles={s} />
          ) : (
            <Text style={s.recognizedText}>
              {bodyText || doc.summary || 'Aucun texte à afficher dans ce mode.'}
            </Text>
          )}
        </GlassCard>

        {/* A PDF is read five pages at a time, so the way to the rest of it has
            to be on screen — not behind a second trip through the picker. */}
        {!loading && usable && doc?.source === 'pdf' && (
          <GradientButton
            label="Lire la suite"
            onPress={readMorePdf}
            height={46}
            style={{ marginBottom: 14 }}
          />
        )}

        {!loading && (
          <View style={s.resultActions}>
            {/* One button, two jobs — the label is the state, so a reader who
                cannot see the icon still knows which one they are about to get.
                The hint names the view being read, which is what changes under
                the segmented control above. */}
            <GradientButton
              label={speaking ? 'Arrêter la lecture' : 'Lire à voix haute'}
              onPress={handleReadAloud}
              disabled={!usable}
              height={46}
              style={{ flex: 1, minWidth: 150 }}
              accessibilityHint={
                speaking ? undefined : `Lit ${readAloudLabelFor(viewMode)}`
              }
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
 * The adapted view: the document's own shape — title, summary, the facts worth
 * pulling out, then the body — rather than one undifferentiated wall of OCR.
 */
function AdaptedBody({ doc, styles: s }) {
  const blocks = (doc.blocks || []).filter((b) => b?.text);
  const hasBlocks = blocks.length > 0;
  return (
    <View>
      {doc.title ? <Text style={s.docTitle}>{doc.title}</Text> : null}
      {doc.summary ? <Text style={s.docSummary}>{doc.summary}</Text> : null}
      {doc.key_facts?.length ? (
        <View style={s.factsWrap}>
          {doc.key_facts.map((f, i) => (
            <View key={`${f.label}-${i}`} style={s.factRow}>
              <Text style={s.factLabel}>{f.label}</Text>
              <Text style={s.factValue}>{f.value}</Text>
            </View>
          ))}
        </View>
      ) : null}
      {hasBlocks
        ? blocks.map((b, i) => (
            <Text
              key={i}
              style={b.kind === 'heading' ? s.blockHeading : s.recognizedText}
            >
              {b.text}
            </Text>
          ))
        : !doc.summary && !doc.title
          ? (
            <Text style={s.recognizedText}>
              {doc.simplified || 'Aucun texte à afficher.'}
            </Text>
            )
          : null}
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
function makeStyles(t, presentation) {
  const { colors: c, surfaces: sf, font, minTouchTarget: tap } = t;
  // The reading scale on top of the theme's own. `font()` already carries the
  // user's text-size preference; `scale`/`lh` are the document-reading profile,
  // and they apply only to the scanned text — not to the app chrome around it.
  const scale = presentation?.fontScale || 1;
  const lh = presentation?.lineHeight || 1.55;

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

    cameraContainer: { flex: 1, backgroundColor: '#000' },
    camera: { flex: 1 },
    cameraOverlay: { flex: 1, justifyContent: 'space-between' },
    cameraTop: {
      flexDirection: 'row',
      justifyContent: 'flex-start',
      paddingTop: Platform.OS === 'ios' ? 60 : 40,
      paddingHorizontal: 20,
    },
    cameraCloseBtn: {
      width: Math.max(44, tap),
      height: Math.max(44, tap),
      borderRadius: Math.max(44, tap) / 2,
      backgroundColor: 'rgba(0,0,0,0.5)',
      justifyContent: 'center',
      alignItems: 'center',
    },
    scanGuide: {
      alignSelf: 'center',
      width: 280,
      height: 180,
      justifyContent: 'center',
      alignItems: 'center',
    },
    scanGuide: { alignSelf: 'center', width: 280, height: 180, justifyContent: 'center', alignItems: 'center' },
    scanText: { color: 'rgba(255,255,255,0.85)', fontFamily: NaviFonts.semibold, fontSize: font(13), marginTop: 8 },
    corner: { position: 'absolute', width: 30, height: 30, borderColor: c.accent, borderWidth: 3 },
    cornerTL: { top: 0, left: 0, borderRightWidth: 0, borderBottomWidth: 0, borderTopLeftRadius: 8 },
    cornerTR: { top: 0, right: 0, borderLeftWidth: 0, borderBottomWidth: 0, borderTopRightRadius: 8 },
    cornerBL: { bottom: 0, left: 0, borderRightWidth: 0, borderTopWidth: 0, borderBottomLeftRadius: 8 },
    cornerBR: { bottom: 0, right: 0, borderLeftWidth: 0, borderTopWidth: 0, borderBottomRightRadius: 8 },
    cameraBottom: {
      flexDirection: 'row',
      justifyContent: 'space-around',
      alignItems: 'center',
      paddingBottom: Platform.OS === 'ios' ? 50 : 30,
      paddingHorizontal: 40,
    },
    cameraSecondaryBtn: {
      width: Math.max(48, tap),
      height: Math.max(48, tap),
      borderRadius: Math.max(48, tap) / 2,
      backgroundColor: 'rgba(255,255,255,0.2)',
      justifyContent: 'center',
      alignItems: 'center',
    },
    captureBtn: {
      borderWidth: 4,
      borderColor: '#fff',
      justifyContent: 'center',
      alignItems: 'center',
    },
    captureBtnInner: { backgroundColor: '#fff' },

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
    resultActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    ghostBtn: {
      flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
      height: 46, paddingHorizontal: 18, borderRadius: NaviRadii.pill,
      backgroundColor: sf.glass,
      borderWidth: StyleSheet.hairlineWidth * 2, borderColor: sf.glassStrongBorder,
    },
    ghostBtnText: { fontFamily: NaviFonts.bold, fontSize: font(13.5), color: c.textSecondary },

    // THE DOCUMENT ITSELF, and the only text on this screen that takes the
    // reading scale on top of the app's. Someone who opened the scanner because
    // the print was too small must not be handed the result at chrome size.
    docTitle: {
      fontFamily: NaviFonts.bold,
      fontSize: font(20) * scale,
      color: c.textPrimary,
      marginBottom: 10,
      lineHeight: font(20) * scale * lh,
    },
    docSummary: {
      fontFamily: NaviFonts.regular,
      fontSize: font(15) * scale,
      color: c.textSecondary,
      marginBottom: 14,
      lineHeight: font(15) * scale * lh,
    },
    factsWrap: { marginBottom: 16, gap: 8 },
    factRow: { marginBottom: 4 },
    factLabel: {
      fontFamily: NaviFonts.semibold,
      fontSize: font(12) * scale,
      color: c.textMuted,
    },
    factValue: {
      fontFamily: NaviFonts.regular,
      fontSize: font(16) * scale,
      color: c.textPrimary,
      lineHeight: font(16) * scale * lh,
    },
    blockHeading: {
      fontFamily: NaviFonts.bold,
      fontSize: font(17) * scale,
      color: c.textPrimary,
      marginTop: 14,
      marginBottom: 6,
      lineHeight: font(17) * scale * lh,
    },
    recognizedText: {
      fontFamily: NaviFonts.regular,
      fontSize: font(15) * scale,
      color: c.textPrimary,
      lineHeight: font(15) * scale * lh,
      marginBottom: 10,
    },
  });
}
