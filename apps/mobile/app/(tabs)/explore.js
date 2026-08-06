/**
 * NAVI — scanner: photo or gallery → adapted reading view.
 *
 * Same presentation core as the app UI and web pages (`presentationFor`).
 * Document lives only in `scanSession` for this screen — clear on leave.
 */

import NaviMascot from '@/components/NaviMascot';
import ScanBlockView from '@/components/ScanBlockView';
import naviVoice from '@/components/NaviVoice';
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
import { Ionicons } from '@expo/vector-icons';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';

export default function OcrScreen() {
  const [mode, setMode] = useState('menu'); // menu | camera | result
  const [image, setImage] = useState(null);
  const [doc, setDoc] = useState(null);
  const [loading, setLoading] = useState(false);
  const [viewMode, setViewMode] = useState('adapted'); // adapted | original | simplified
  const [pdfBase64, setPdfBase64] = useState(null);
  const [speaking, setSpeaking] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef(null);
  const { tokens } = useNaviTheme();
  const { colors } = tokens;
  const presentation = useMemo(
    () => presentationFor(tokens),
    [tokens]
  );
  const s = useMemo(
    () => makeStyles(tokens, presentation),
    [tokens, presentation]
  );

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
      <View style={s.container}>
        <View style={s.header}>
          <Text style={s.headerTitle}>Scanner</Text>
          <Text style={s.headerSub}>
            Photo d’un document — Navi le lit et l’adapte pour toi
          </Text>
        </View>

        <View style={s.heroWrap}>
          <NaviMascot size={120} mood="happy" style={{}} />
          <Text style={s.heroText}>
            Prends une photo nette d’un courrier ou d’une facture.
          </Text>
        </View>

        <View style={s.actionsWrap}>
          <TouchableOpacity
            style={s.actionCard}
            onPress={openCamera}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel="Scanner avec la caméra"
          >
            <View style={[s.actionIcon, { backgroundColor: colors.surfaceAlt }]}>
              <Ionicons name="scan-outline" size={28} color={colors.primary} />
            </View>
            <Text style={s.actionTitle}>Scanner</Text>
            <Text style={s.actionSub}>Pointer la caméra</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={s.actionCard}
            onPress={pickFromGallery}
            activeOpacity={0.8}
          >
            <View style={[s.actionIcon, { backgroundColor: colors.surfaceAlt }]}>
              <Ionicons name="images-outline" size={28} color={colors.secondary} />
            </View>
            <Text style={s.actionTitle}>Galerie</Text>
            <Text style={s.actionSub}>Choisir une image</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={s.actionCard}
            onPress={pickPdf}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel="Ouvrir un PDF"
          >
            <View style={[s.actionIcon, { backgroundColor: colors.surfaceAlt }]}>
              <Ionicons name="document-outline" size={28} color={colors.accent} />
            </View>
            <Text style={s.actionTitle}>PDF</Text>
            <Text style={s.actionSub}>5 premières pages</Text>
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
          <View style={s.cameraOverlay}>
            <View style={s.cameraTop}>
              <TouchableOpacity onPress={reset} style={s.cameraCloseBtn}>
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
              <TouchableOpacity onPress={pickFromGallery} style={s.cameraSecondaryBtn}>
                <Ionicons name="images" size={24} color="#fff" />
              </TouchableOpacity>
              <TouchableOpacity
                onPress={takePicture}
                style={[
                  s.captureBtn,
                  { width: captureSize, height: captureSize, borderRadius: captureSize / 2 },
                ]}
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
    <ScrollView style={s.container} contentContainerStyle={s.resultContent}>
      <View style={s.resultHeader}>
        <TouchableOpacity onPress={reset} style={s.backBtn}>
          <Ionicons name="arrow-back" size={22} color={colors.primary} />
        </TouchableOpacity>
        <Text style={s.resultTitle}>Document</Text>
        <TouchableOpacity
          onPress={handleReadAloud}
          disabled={!usable}
          style={s.backBtn}
          accessibilityRole="button"
          accessibilityLabel={
            speaking
              ? 'Arrêter la lecture'
              : `Lire ${readAloudLabelFor(viewMode)} à voix haute`
          }
          accessibilityState={{ disabled: !usable, selected: speaking }}
        >
          <Ionicons
            name={speaking ? 'stop-circle' : 'volume-high-outline'}
            size={20}
            color={usable ? colors.primary : colors.textMuted}
          />
        </TouchableOpacity>
      </View>

      {image ? (
        <View style={s.imagePreview}>
          <Image source={{ uri: image }} style={s.previewImg} resizeMode="cover" />
        </View>
      ) : null}

      {usable ? (
        <View style={s.toggleRow}>
          {[
            // SECTIONS FIRST — one passage at a time is what this screen is for
            // now; the other three are whole-document views.
            { id: 'sections', label: 'Sections' },
            { id: 'adapted', label: 'Adapté' },
            { id: 'simplified', label: 'Simplifié' },
            { id: 'original', label: 'Original' },
          ].map((opt) => (
            <TouchableOpacity
              key={opt.id}
              style={[s.toggleBtn, viewMode === opt.id && s.toggleBtnOn]}
              onPress={() => changeViewMode(opt.id)}
              accessibilityRole="button"
              accessibilityState={{ selected: viewMode === opt.id }}
            >
              <Text style={[s.toggleText, viewMode === opt.id && s.toggleTextOn]}>
                {opt.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      ) : null}

      <View style={s.textCard}>
        {loading ? (
          <View style={s.loadingWrap}>
            <NaviMascot size={80} mood="thinking" style={{}} />
            <Text style={s.loadingText}>Navi lit le document…</Text>
            <ActivityIndicator
              size="small"
              color={colors.accent}
              style={{ marginTop: 12 }}
            />
          </View>
        ) : !usable ? (
          <View style={s.loadingWrap}>
            <NaviMascot size={80} mood="sad" style={{}} />
            <Text style={s.loadingText}>
              {doc?.summary ||
                'Document illisible — photo floue ou page vide. Reprends la photo.'}
            </Text>
            <TouchableOpacity style={[s.resultBtn, s.retryBtn]} onPress={openCamera}>
              <Ionicons name="camera-outline" size={18} color="#fff" />
              <Text style={[s.resultBtnText, { color: '#fff' }]}>Reprendre</Text>
            </TouchableOpacity>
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
      </View>

      {!loading && usable && doc?.source === 'pdf' ? (
        <TouchableOpacity style={[s.resultBtn, s.retryBtn, { marginHorizontal: 20 }]} onPress={readMorePdf}>
          <Ionicons name="book-outline" size={18} color="#fff" />
          <Text style={[s.resultBtnText, { color: '#fff' }]}>Lire la suite</Text>
        </TouchableOpacity>
      ) : null}
    </ScrollView>
  );
}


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

function makeStyles(t, presentation) {
  const { colors: c, font, minTouchTarget: tap } = t;
  const scale = presentation?.fontScale || 1;
  const lh = presentation?.lineHeight || 1.55;

  return StyleSheet.create({
    container: { flex: 1, backgroundColor: c.background },

    header: { paddingHorizontal: 24, paddingTop: Platform.OS === 'ios' ? 70 : 50 },
    headerTitle: { fontSize: font(24), fontWeight: '700', color: c.textPrimary },
    headerSub: { fontSize: font(14), color: c.textSecondary, marginTop: 4 },

    heroWrap: { alignItems: 'center', marginTop: 20 },
    heroText: {
      fontSize: font(15),
      color: c.textSecondary,
      textAlign: 'center',
      lineHeight: font(22),
      marginTop: 8,
      paddingHorizontal: 24,
    },

    actionsWrap: { flexDirection: 'row', paddingHorizontal: 16, gap: 10, marginTop: 28 },
    actionCard: {
      flex: 1,
      backgroundColor: c.surface,
      borderRadius: 18,
      padding: 16,
      alignItems: 'center',
      borderWidth: 1,
      borderColor: c.cardBorder,
      minHeight: tap * 2.5,
    },
    actionIcon: {
      width: 56,
      height: 56,
      borderRadius: 16,
      justifyContent: 'center',
      alignItems: 'center',
      marginBottom: 10,
    },
    actionTitle: { fontSize: font(14), fontWeight: '600', color: c.textPrimary },
    actionSub: { fontSize: font(11), color: c.textMuted, textAlign: 'center', marginTop: 4 },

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
    scanText: { color: 'rgba(255,255,255,0.85)', fontSize: font(13), marginTop: 8 },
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

    resultContent: { paddingBottom: 40 },
    resultHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 20,
      paddingTop: Platform.OS === 'ios' ? 60 : 40,
      paddingBottom: 12,
    },
    backBtn: {
      width: Math.max(36, tap),
      height: Math.max(36, tap),
      borderRadius: Math.max(36, tap) / 2,
      backgroundColor: c.surfaceAlt,
      justifyContent: 'center',
      alignItems: 'center',
    },
    resultTitle: { fontSize: font(17), fontWeight: '600', color: c.textPrimary },
    imagePreview: {
      marginHorizontal: 20,
      borderRadius: 16,
      overflow: 'hidden',
      height: 160,
      marginBottom: 12,
    },
    previewImg: { width: '100%', height: '100%' },

    toggleRow: {
      flexDirection: 'row',
      marginHorizontal: 20,
      marginBottom: 12,
      gap: 8,
    },
    toggleBtn: {
      flex: 1,
      minHeight: tap,
      borderRadius: 12,
      backgroundColor: c.surfaceAlt,
      justifyContent: 'center',
      alignItems: 'center',
    },
    toggleBtnOn: { backgroundColor: c.primary },
    toggleText: { fontSize: font(13), fontWeight: '600', color: c.primary },
    toggleTextOn: { color: '#fff' },

    textCard: {
      marginHorizontal: 20,
      backgroundColor: c.surface,
      borderRadius: 18,
      padding: 20,
      borderWidth: 1,
      borderColor: c.cardBorder,
    },
    loadingWrap: { alignItems: 'center', paddingVertical: 20 },
    loadingText: {
      fontSize: font(14),
      color: c.textSecondary,
      marginTop: 8,
      textAlign: 'center',
      paddingHorizontal: 12,
    },
    docTitle: {
      fontSize: font(20) * scale,
      fontWeight: '700',
      color: c.textPrimary,
      marginBottom: 10,
      lineHeight: font(20) * scale * lh,
    },
    docSummary: {
      fontSize: font(15) * scale,
      color: c.textSecondary,
      marginBottom: 14,
      lineHeight: font(15) * scale * lh,
    },
    factsWrap: { marginBottom: 16, gap: 8 },
    factRow: { marginBottom: 4 },
    factLabel: { fontSize: font(12) * scale, color: c.textMuted, fontWeight: '600' },
    factValue: {
      fontSize: font(16) * scale,
      color: c.textPrimary,
      lineHeight: font(16) * scale * lh,
    },
    blockHeading: {
      fontSize: font(17) * scale,
      fontWeight: '700',
      color: c.textPrimary,
      marginTop: 14,
      marginBottom: 6,
      lineHeight: font(17) * scale * lh,
    },
    recognizedText: {
      fontSize: font(15) * scale,
      color: c.textPrimary,
      lineHeight: font(15) * scale * lh,
      marginBottom: 10,
    },
    resultBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      backgroundColor: c.surfaceAlt,
      minHeight: tap,
      borderRadius: 12,
      paddingHorizontal: 16,
      marginTop: 16,
    },
    retryBtn: { backgroundColor: c.primary },
    resultBtnText: { fontSize: font(13), fontWeight: '600', color: c.primary },
  });
}
