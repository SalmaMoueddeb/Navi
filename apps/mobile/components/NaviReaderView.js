/**
 * NAVI — the article, on a surface Navi owns.
 *
 * WHY THIS EXISTS ALONGSIDE THE CSS INJECT. Adapting a page in place keeps the
 * site recognisable, and that is the right default. But it can only push
 * against what the site already does — its own `!important` rules, its scripts
 * re-applying styles, its layout. On a dense article that fight is visible and
 * we do not always win it. Reading the text onto a React surface ends the
 * fight: the type, the measure, the colours and the focus are ours.
 *
 * IT IS OFFERED, NEVER IMPOSED. The extraction is blunt on purpose (see
 * `READER_EXTRACT_SCRIPT`), so on a paywalled or client-rendered page it finds
 * little. That is why it opens from a button rather than automatically, and why
 * `ok: false` says "rien à lire ici" instead of showing an empty screen — an
 * empty screen is indistinguishable from a crash for the reader this is for.
 *
 * NOTHING IS REWRITTEN. The words are the page's own. `simplifiedSummary` sits
 * at the top, clearly labelled as Navi's summary, so the two are never confused.
 */

import { Ionicons } from '@expo/vector-icons';
import { useEffect, useMemo, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { READING } from '@/constants/naviPalette';
import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import { presentationFor } from '@/services/calculations/contentPresentation';

import { resolveNativeFontFamily } from '@/constants/accessibleFonts';

const LEVEL_LABEL = {
  simple: 'Texte simple',
  intermediaire: 'Texte intermédiaire',
  standard: 'Texte standard',
};

export default function NaviReaderView({
  document: doc,
  summary,
  readingLevel,
  onClose,
  onSpeakBlock,
  onReadFrom,
  onStopReading,
  speakingIndex = -1,
}) {
  const { tokens } = useNaviTheme();
  const presentation = useMemo(() => presentationFor(tokens), [tokens]);
  const palette = presentation.theme === 'highContrast' ? READING.highContrast : READING;
  const s = useMemo(
    () => makeStyles(presentation, palette, tokens.fontFamily),
    [presentation, palette, tokens.fontFamily]
  );

  // Which paragraph the reader is on. Same idea as `focusMode` in the page —
  // driven by `hesitation_rate` / low `reading_comfort` — but here the DOM is
  // ours, so it costs nothing and cannot break a site.
  const [focused, setFocused] = useState(0);

  // The highlight follows the voice. Without this a chained read moves through
  // the article with nothing on screen changing, which is exactly the "where am
  // I" problem the focus mode exists to solve.
  useEffect(() => {
    if (speakingIndex >= 0) setFocused(speakingIndex);
  }, [speakingIndex]);
  const focusOn = presentation.focusMode !== 'none';
  const dim = presentation.focusMode === 'sentence' ? 0.35 : 0.6;

  const blocks = Array.isArray(doc?.blocks) ? doc.blocks : [];

  return (
    <View style={s.screen}>
      <View style={s.bar}>
        <Pressable
          onPress={onClose}
          style={s.barBtn}
          accessibilityRole="button"
          accessibilityLabel="Revenir à la page"
        >
          <Ionicons name="arrow-back" size={22} color={palette.ink} />
        </Pressable>
        <Text style={s.barTitle} numberOfLines={1}>
          Lecture
        </Text>
        {/* ONE CONTROL FOR THE WHOLE ARTICLE. Reading from the focused block
            rather than always from the top: someone who has read half of it and
            wants the rest should not have to hear the first half again. */}
        <Pressable
          onPress={() =>
            speakingIndex >= 0 ? onStopReading?.() : onReadFrom?.(focused)
          }
          style={s.barBtn}
          accessibilityRole="button"
          accessibilityLabel={
            speakingIndex >= 0 ? 'Arrêter la lecture' : 'Lire à partir d’ici'
          }
          accessibilityState={{ selected: speakingIndex >= 0 }}
        >
          <Ionicons
            name={speakingIndex >= 0 ? 'stop-circle' : 'play-circle-outline'}
            size={26}
            color={palette.accent}
          />
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={s.body}>
        {doc?.title ? <Text style={s.title}>{doc.title}</Text> : null}

        {/* NAVI'S WORDS, LABELLED AS SUCH. A summary that looks like the article
            is a summary the reader may take for the article. */}
        {summary ? (
          <View style={s.summary}>
            <View style={s.summaryHead}>
              <Ionicons name="sparkles-outline" size={16} color={palette.accent} />
              <Text style={s.summaryLabel}>Résumé de Navi</Text>
              {readingLevel && LEVEL_LABEL[readingLevel] ? (
                <Text style={s.badge}>{LEVEL_LABEL[readingLevel]}</Text>
              ) : null}
            </View>
            <Text style={s.summaryText}>{summary}</Text>
          </View>
        ) : null}

        {blocks.map((block, index) => {
          const isHeading = block?.kind === 'heading';
          const faded = focusOn && index !== focused;
          return (
            <Pressable
              key={`${index}-${(block?.text || '').slice(0, 24)}`}
              onPress={() => {
                setFocused(index);
                onSpeakBlock?.(block?.text || '', index);
              }}
              accessibilityRole="text"
              // The label says what a tap does, because the gesture is not
              // discoverable and the people who need it most cannot see a hint.
              accessibilityHint={
                onSpeakBlock ? 'Toucher pour écouter ce passage' : undefined
              }
              style={[
                s.blockWrap,
                faded && { opacity: dim },
                focusOn && index === focused && s.blockFocused,
                speakingIndex === index && s.blockSpeaking,
              ]}
            >
              <Text
                style={[
                  s.block,
                  isHeading && s.heading,
                  isHeading && block.level === 1 && s.headingBig,
                  block?.kind === 'quote' && s.quote,
                  block?.kind === 'list' && s.listItem,
                ]}
              >
                {block?.kind === 'list' ? `•  ${block.text}` : block?.text}
              </Text>
            </Pressable>
          );
        })}

        {/* Where the article stops, said plainly rather than by running out. */}
        <Text style={s.end}>Fin de l’article</Text>
      </ScrollView>
    </View>
  );
}

function makeStyles(presentation, palette, fontFamilyKey) {
  const base = 17 * (presentation.fontScale || 1);
  const line = presentation.lineHeight || 1.6;
  const family = resolveNativeFontFamily(fontFamilyKey ?? presentation.fontFamily);
  const tap = Math.max(44, presentation.minTouchTarget || 44);

  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: palette.paper },
    bar: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 8,
      paddingVertical: 8,
      borderBottomWidth: 1,
      borderBottomColor: palette.accent,
    },
    barBtn: {
      width: tap,
      height: tap,
      alignItems: 'center',
      justifyContent: 'center',
    },
    barTitle: {
      flex: 1,
      textAlign: 'center',
      color: palette.ink,
      fontSize: base * 0.95,
      fontWeight: '600',
      fontFamily: family,
    },
    body: { padding: 20, paddingBottom: 64 },
    title: {
      color: palette.ink,
      fontSize: base * 1.55,
      lineHeight: base * 1.55 * 1.25,
      fontWeight: '700',
      fontFamily: family,
      marginBottom: 16,
    },
    summary: {
      backgroundColor: palette.focusTint,
      borderRadius: 12,
      padding: 14,
      marginBottom: 22,
      gap: 8,
    },
    summaryHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    summaryLabel: {
      color: palette.accent,
      fontSize: base * 0.8,
      fontWeight: '700',
      fontFamily: family,
    },
    badge: {
      marginLeft: 'auto',
      color: palette.ink,
      fontSize: base * 0.7,
      fontFamily: family,
    },
    summaryText: {
      color: palette.ink,
      fontSize: base * 0.95,
      lineHeight: base * 0.95 * line,
      fontFamily: family,
    },
    blockWrap: {
      // A tap target, so the focus/speak gesture is reachable for someone with
      // low `motor_precision` — the same floor the rest of the app uses.
      minHeight: tap,
      justifyContent: 'center',
      marginBottom: 4,
      paddingHorizontal: 6,
      paddingVertical: 4,
      borderRadius: 8,
    },
    blockFocused: { backgroundColor: palette.focusTint },
    blockSpeaking: { borderLeftWidth: 4, borderLeftColor: palette.accent },
    block: {
      color: palette.ink,
      fontSize: base,
      lineHeight: base * line,
      fontFamily: family,
      // Letter spacing helps at every level and costs nothing.
      letterSpacing: 0.3,
    },
    heading: {
      fontWeight: '700',
      fontSize: base * 1.2,
      lineHeight: base * 1.2 * 1.3,
      marginTop: 18,
    },
    headingBig: { fontSize: base * 1.35, lineHeight: base * 1.35 * 1.3 },
    quote: {
      fontStyle: 'italic',
      borderLeftWidth: 3,
      borderLeftColor: palette.accent,
      paddingLeft: 12,
    },
    listItem: { paddingLeft: 6 },
    end: {
      marginTop: 28,
      textAlign: 'center',
      color: palette.link,
      fontSize: base * 0.8,
      fontFamily: family,
    },
  });
}
