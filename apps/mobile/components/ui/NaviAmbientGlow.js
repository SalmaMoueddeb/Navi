import { View } from 'react-native';

/**
 * Soft background glow circles — decorative only, `pointerEvents="none"`, and
 * never the sole carrier of anything a screen reader or a colour-blind user
 * needs. First built inline (twice, with slightly different numbers) in
 * NaviWelcomeScreen and compte.js; extracted here so a third screen reuses
 * rather than reinvents.
 *
 * `blobs` lets each screen pick its own layout while sharing the render path.
 * Each entry is an absolute-position style (top/bottom/left/right/width/
 * height/borderRadius) plus a `colorKey` naming a palette glow token.
 */
const DEFAULT_BLOBS = [
  { top: -50, right: -60, width: 220, height: 220, borderRadius: 110, colorKey: 'glowPurple' },
  { bottom: -40, left: -70, width: 220, height: 220, borderRadius: 110, colorKey: 'glowBlue' },
  { top: 260, right: -40, width: 120, height: 120, borderRadius: 60, colorKey: 'glowPink' },
];

export default function NaviAmbientGlow({ tokens, blobs = DEFAULT_BLOBS }) {
  const { colors } = tokens;
  return (
    <>
      {blobs.map(({ colorKey, ...position }, i) => (
        <View
          key={i}
          pointerEvents="none"
          style={[{ position: 'absolute' }, position, { backgroundColor: colors[colorKey] }]}
        />
      ))}
    </>
  );
}
