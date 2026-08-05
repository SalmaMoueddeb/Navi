/**
 * NAVI — a model's reply, laid out the way it was written.
 *
 * WHAT IT REPLACES. `<Text>{message.text}</Text>`. The chat model answers in
 * markdown, so that single line put `**Voici :**` and `- Dr Ben Ali` on screen
 * with their punctuation showing — in an app whose users are the ones least able
 * to look past it.
 *
 * WHY IT TAKES COLOURS AND SIZES AS PROPS INSTEAD OF READING THE THEME. The same
 * reply is drawn on two backgrounds: Navi's surface bubble and the user's
 * primary-coloured one. `textPrimary` is correct on the first and invisible on
 * the second. The caller already knows which bubble it is drawing, so it passes
 * the resolved colours down — and the pinch-to-zoom factor with them, which is
 * the chat tab's and has no meaning inside a theme token.
 *
 * WHAT IT DELIBERATELY DOES NOT DO. Tables, images, nested blockquotes,
 * task lists. `markdown.js` does not parse them, this does not draw them, and a
 * reply containing one degrades to readable prose rather than to a broken
 * layout.
 */

import React, { useMemo } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';

import { parseMarkdown } from '@/services/calculations/markdown';
import { NaviDisplayFonts, NaviFonts } from '@/constants/naviFonts';

/** Display face, shifted up a weight: headings start at 600 and bold to 700. */
const HEADING_FAMILY = {
  regular: NaviDisplayFonts.semibold,
  bold: NaviDisplayFonts.bold,
};

// Multipliers on the caller's base size. Relative rather than absolute so a user
// on "grand texte" gets a proportionally larger heading, not the same one.
const HEADING_SCALE = { 1: 1.28, 2: 1.15, 3: 1.06 };

export default function NaviMarkdownText({
  text,
  fontSize,
  lineHeight,
  color,
  accentColor,
  mutedColor,
  codeBackground,
  style,
  // The whole reply as one string, for the caller to supply — it is the only
  // one that knows whether the bubble is Navi's or the user's. Applied only
  // when the reply has no links; see `hasLinks` below.
  accessibilityLabel,
}) {
  const blocks = useMemo(() => parseMarkdown(text), [text]);

  // A reply with links must NOT be collapsed into one accessibility node, or a
  // screen-reader user hears the whole message and cannot reach any of the links
  // inside it. A reply without them should be collapsed, because the alternative
  // is hearing a three-item list as six unrelated fragments. So the caller
  // supplies the label and this decides whether to use it.
  const hasLinks = useMemo(
    () => blocks.some((block) => (block.spans || []).some((span) => span.href)),
    [blocks]
  );

  // Nothing parseable — a reply that was pure punctuation, or a caller that
  // rendered before any token arrived. Show the raw text rather than nothing, so
  // an unexpected shape is visible instead of silently swallowed.
  if (blocks.length === 0) {
    return text ? (
      <Text
        style={[{ fontFamily: NaviFonts.regular, fontSize, lineHeight, color }, style]}
        accessible={!hasLinks}
        accessibilityLabel={hasLinks ? undefined : accessibilityLabel}
      >
        {text}
      </Text>
    ) : null;
  }

  const openLink = (href) => {
    if (!href) return;
    Linking.openURL(href).catch(() => {
      // A malformed or unhandled scheme. Failing silently is right here: the
      // alternative is an alert about a link the user may have hit by accident.
    });
  };

  /**
   * `family` lets a block choose which typeface its runs are set in — headings
   * pass the display face. Without it the span's own `fontFamily` would win
   * over the parent Text's (RN resolves the innermost declaration), and every
   * heading would silently fall back to body Manrope.
   */
  const renderSpans = (spans, inheritedColor, family = NaviFonts) =>
    spans.map((span, index) => {
      // Manrope ships each weight as its own file, so bold is a different
      // FAMILY, not a `fontWeight` — setting the number instead would leave
      // every **bold** run rendering at regular on Android and synthesised on
      // iOS. Italic has no Manrope cut, so it stays a style flag and RN obliques
      // the regular face.
      const spanStyle = {
        color: span.href ? accentColor : inheritedColor,
        fontFamily: span.bold ? family.bold : family.regular,
        fontStyle: span.italic ? 'italic' : undefined,
        textDecorationLine: span.href ? 'underline' : undefined,
      };

      if (span.code) {
        return (
          <Text
            key={index}
            style={[
              styles.code,
              spanStyle,
              {
                backgroundColor: codeBackground,
                // Monospace narrows the glyphs; a small step down here would
                // make code the least legible run in the bubble.
                fontSize: fontSize * 0.95,
              },
            ]}
          >
            {span.text}
          </Text>
        );
      }

      return (
        <Text
          key={index}
          style={spanStyle}
          onPress={span.href ? () => openLink(span.href) : undefined}
          accessibilityRole={span.href ? 'link' : undefined}
          accessibilityHint={span.href ? `Ouvre ${span.href}` : undefined}
        >
          {span.text}
        </Text>
      );
    });

  return (
    <View style={style} accessible={!hasLinks}
      accessibilityLabel={hasLinks ? undefined : accessibilityLabel}>
      {blocks.map((block, index) => {
        const isFirst = index === 0;

        if (block.type === 'rule') {
          return (
            <View
              key={index}
              style={[styles.rule, { backgroundColor: mutedColor, marginVertical: lineHeight / 3 }]}
            />
          );
        }

        if (block.type === 'code') {
          return (
            <View
              key={index}
              style={[
                styles.codeBlock,
                {
                  backgroundColor: codeBackground,
                  borderColor: mutedColor,
                  marginTop: isFirst ? 0 : lineHeight / 3,
                },
              ]}
            >
              <Text
                style={[
                  styles.code,
                  styles.codeBlockText,
                  { color, fontSize: fontSize * 0.9, lineHeight: lineHeight * 0.9 },
                ]}
              >
                {block.text}
              </Text>
            </View>
          );
        }

        if (block.type === 'heading') {
          const scale = HEADING_SCALE[block.level] || 1;
          return (
            <Text
              key={index}
              accessibilityRole="header"
              style={{
                fontSize: fontSize * scale,
                lineHeight: lineHeight * scale,
                // Headings inside a reply take the display face, the same as
                // every other heading in the app.
                fontFamily: NaviDisplayFonts.semibold,
                letterSpacing: -0.02 * fontSize * scale,
                color,
                marginTop: isFirst ? 0 : lineHeight / 2,
                marginBottom: 2,
              }}
            >
              {/* A heading's baseline weight is 600, not 400 — Sora regular is
                  far too light to read as a heading — so plain runs take the
                  semibold cut and **bold** runs step up to 700. */}
              {renderSpans(block.spans, color, HEADING_FAMILY)}
            </Text>
          );
        }

        if (block.type === 'quote') {
          return (
            <View
              key={index}
              style={[
                styles.quote,
                {
                  borderLeftColor: accentColor,
                  marginTop: isFirst ? 0 : lineHeight / 3,
                  paddingLeft: fontSize * 0.6,
                },
              ]}
            >
              <Text style={{ fontSize, lineHeight, color: mutedColor, fontStyle: 'italic' }}>
                {renderSpans(block.spans, mutedColor)}
              </Text>
            </View>
          );
        }

        if (block.type === 'listItem') {
          return (
            <View
              key={index}
              style={[styles.listRow, { marginLeft: block.depth * fontSize, marginTop: 2 }]}
            >
              {/* The marker is its own column so a wrapped second line aligns
                  under the text and not under the bullet. */}
              <Text
                style={[
                  styles.listMarker,
                  {
                    fontSize,
                    lineHeight,
                    color: accentColor,
                    // Wide enough for "10." — a numbered list that reflows its
                    // text column at item ten looks like two lists.
                    minWidth: fontSize * (block.ordered ? 1.5 : 0.9),
                  },
                ]}
              >
                {block.marker}
              </Text>
              <Text style={[styles.listText, { fontSize, lineHeight, color }]}>
                {renderSpans(block.spans, color)}
              </Text>
            </View>
          );
        }

        return (
          <Text
            key={index}
            style={{
              fontSize,
              lineHeight,
              color,
              marginTop: isFirst ? 0 : lineHeight / 2,
            }}
          >
            {renderSpans(block.spans, color)}
          </Text>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  // `monospace` on Android, `Menlo` on iOS. Named explicitly because RN's
  // default for an unknown family is the system sans, which would silently make
  // code look like prose.
  code: {
    fontFamily: 'monospace',
    borderRadius: 4,
    paddingHorizontal: 4,
  },
  codeBlock: {
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  codeBlockText: {
    // Already inside a padded container; a second inset would double it.
    paddingHorizontal: 0,
    backgroundColor: 'transparent',
  },
  listRow: { flexDirection: 'row', alignItems: 'flex-start' },
  listMarker: { fontFamily: NaviFonts.bold },
  listText: { flex: 1 },
  quote: { borderLeftWidth: 3 },
  rule: { height: StyleSheet.hairlineWidth, opacity: 0.6 },
});
