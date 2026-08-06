/**
 * NAVI — one section of a document at a time.
 *
 * WHY NOT JUST ZOOM. Pinching a photo of an administrative letter magnifies the
 * noise with the text: the ink bleed, the skew, the grey background, the fold.
 * And at a useful magnification the reader is navigating a plane — scrolling
 * sideways to finish every line, losing their place at every return. Lifting
 * one block out and re-setting it in Navi's own type solves both: no noise, no
 * sideways scroll, and the same `presentationFor` settings as the browser and
 * the app, so nothing about it is a surprise.
 *
 * TWO WAYS TO PICK A BLOCK, AND THE SECOND IS THE FALLBACK.
 *
 *   With geometry — the photo stays on screen and each block is a tappable
 *   region on it. The reader points at the thing they are looking at, which
 *   needs no explanation.
 *
 *   Without — a plain vertical list. A VLM places boxes approximately, and
 *   `_safe_bbox` on the server drops any it cannot vouch for, so this is not a
 *   rare path. A highlight 5% off makes the reader tap the wrong block, which
 *   is worse than not offering the gesture at all.
 *
 * NOTHING OPENS BY ITSELF. Blocks are outlined, never expanded, until a tap —
 * the same "propose, never impose" as `NaviAdaptationPrompt`.
 */

import { Ionicons } from '@expo/vector-icons';
import { useMemo, useState } from 'react';
import {
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { READING } from '@/constants/naviPalette';
import { useNaviTheme } from '@/lib/NaviAdaptationProvider';

import { resolveNativeFontFamily } from '@/constants/accessibleFonts';

const KIND_LABEL = {
  heading: 'Titre',
  paragraph: 'Paragraphe',
  list: 'Liste',
  table: 'Tableau',
  field: 'Champ',
};

/** Blocks the server vouched for the position of. */
export function blocksWithGeometry(blocks) {
  return (Array.isArray(blocks) ? blocks : []).filter(
    (b) => Array.isArray(b?.bbox) && b.bbox.length === 4
  );
}

export default function ScanBlockView({
  blocks = [],
  imageUri,
  presentation,
  onSpeak,
  speakingIndex = -1,
}) {
  const { tokens } = useNaviTheme();
  const palette = presentation?.theme === 'highContrast' ? READING.highContrast : READING;
  const s = useMemo(
    () => makeStyles(presentation, palette, tokens.fontFamily),
    [presentation, palette, tokens.fontFamily]
  );
  const [open, setOpen] = useState(-1);
  const [frame, setFrame] = useState({ width: 0, height: 0 });

  const usable = (Array.isArray(blocks) ? blocks : []).filter((b) => b?.text);
  const positioned = blocksWithGeometry(usable);
  // All-or-nothing: a photo with three of nine blocks outlined suggests the
  // other six are not there, which is a worse lie than showing no outlines.
  const showOverlay = !!imageUri && positioned.length === usable.length && usable.length > 0;

  const openBlock = usable[open];

  return (
    <ScrollView contentContainerStyle={s.wrap}>
      {showOverlay ? (
        <View
          style={s.photoWrap}
          onLayout={(e) => setFrame(e.nativeEvent.layout)}
        >
          <Image source={{ uri: imageUri }} style={s.photo} resizeMode="contain" />
          {usable.map((block, index) => {
            const [x, y, w, h] = block.bbox;
            return (
              <Pressable
                key={index}
                onPress={() => setOpen(index === open ? -1 : index)}
                accessibilityRole="button"
                accessibilityLabel={`${KIND_LABEL[block.kind] || 'Bloc'} : ${String(
                  block.text
                ).slice(0, 60)}`}
                accessibilityHint="Toucher pour lire ce passage en grand"
                accessibilityState={{ selected: index === open }}
                style={[
                  s.region,
                  {
                    left: x * frame.width,
                    top: y * frame.height,
                    width: Math.max(w * frame.width, 24),
                    height: Math.max(h * frame.height, 24),
                  },
                  index === open && s.regionOpen,
                ]}
              />
            );
          })}
        </View>
      ) : null}

      {/* THE BLOCK, IN NAVI'S TYPE. This is the point of the screen: not a
          bigger photo, a different rendering. */}
      {openBlock ? (
        <View style={s.opened}>
          <View style={s.openedHead}>
            <Text style={s.openedKind}>
              {KIND_LABEL[openBlock.kind] || 'Passage'}
            </Text>
            <Pressable
              onPress={() => onSpeak?.(openBlock.text, open)}
              style={s.speakBtn}
              accessibilityRole="button"
              accessibilityLabel={
                speakingIndex === open ? 'Arrêter la lecture' : 'Lire ce passage'
              }
            >
              <Ionicons
                name={speakingIndex === open ? 'stop-circle' : 'volume-high-outline'}
                size={22}
                color={palette.accent}
              />
            </Pressable>
            <Pressable
              onPress={() => setOpen(-1)}
              style={s.speakBtn}
              accessibilityRole="button"
              accessibilityLabel="Fermer ce passage"
            >
              <Ionicons name="close" size={22} color={palette.ink} />
            </Pressable>
          </View>
          <Text style={s.openedText}>{openBlock.text}</Text>
        </View>
      ) : null}

      {/* The list is always present, overlay or not: it is the only way through
          the document for someone who cannot aim at a region on a photo. */}
      <Text style={s.listHint}>
        {showOverlay
          ? 'Touchez une zone de la photo, ou un passage ci-dessous.'
          : 'Touchez un passage pour l’agrandir.'}
      </Text>

      {usable.map((block, index) => (
        <Pressable
          key={index}
          onPress={() => setOpen(index === open ? -1 : index)}
          accessibilityRole="button"
          accessibilityState={{ selected: index === open }}
          style={[s.row, index === open && s.rowOpen]}
        >
          <Text style={s.rowKind}>{KIND_LABEL[block.kind] || 'Passage'}</Text>
          <Text
            style={[s.rowText, block.kind === 'heading' && s.rowHeading]}
            numberOfLines={index === open ? undefined : 2}
          >
            {block.text}
          </Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

function makeStyles(presentation = {}, palette, fontFamilyKey) {
  const base = 17 * (presentation.fontScale || 1);
  const line = presentation.lineHeight || 1.6;
  const family = resolveNativeFontFamily(fontFamilyKey ?? presentation.fontFamily);
  const tap = Math.max(44, presentation.minTouchTarget || 44);

  return StyleSheet.create({
    wrap: { padding: 16, paddingBottom: 48, gap: 12 },
    photoWrap: { width: '100%', aspectRatio: 3 / 4, borderRadius: 12, overflow: 'hidden' },
    photo: { width: '100%', height: '100%' },
    region: {
      position: 'absolute',
      borderWidth: 2,
      borderColor: palette.accent,
      borderRadius: 6,
      // Outlined, not filled: the reader has to be able to see the document
      // through the thing offering to enlarge it.
      backgroundColor: 'transparent',
    },
    regionOpen: { borderWidth: 3, backgroundColor: palette.focusTint + '55' },

    opened: {
      backgroundColor: palette.paper,
      borderRadius: 12,
      borderWidth: 2,
      borderColor: palette.accent,
      padding: 16,
      gap: 10,
    },
    openedHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    openedKind: {
      flex: 1,
      color: palette.accent,
      fontSize: base * 0.8,
      fontWeight: '700',
      fontFamily: family,
    },
    speakBtn: {
      width: tap,
      height: tap,
      alignItems: 'center',
      justifyContent: 'center',
    },
    openedText: {
      color: palette.ink,
      // Deliberately larger than the list: this is the magnified view, and the
      // difference has to be obvious or the tap felt like it did nothing.
      fontSize: base * 1.3,
      lineHeight: base * 1.3 * line,
      letterSpacing: 0.3,
      fontFamily: family,
    },

    listHint: {
      color: palette.link,
      fontSize: base * 0.8,
      fontFamily: family,
      marginTop: 4,
    },
    row: {
      minHeight: tap,
      justifyContent: 'center',
      paddingVertical: 10,
      paddingHorizontal: 12,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: palette.accent + '44',
      gap: 4,
    },
    rowOpen: { borderColor: palette.accent, borderWidth: 2, backgroundColor: palette.focusTint },
    rowKind: {
      color: palette.accent,
      fontSize: base * 0.7,
      fontWeight: '700',
      fontFamily: family,
    },
    rowText: {
      color: palette.ink,
      fontSize: base,
      lineHeight: base * line,
      fontFamily: family,
    },
    rowHeading: { fontWeight: '700' },
  });
}
