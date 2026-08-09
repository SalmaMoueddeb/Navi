/**
 * THE AMBIENT GROUND.
 *
 * Every screen in the design sits on the same thing: a 160° lavender gradient
 * with three enormous, slow-drifting colour blobs above it. It is drawn once,
 * per screen, behind everything — which is why it lives here rather than being
 * restated as three absolutely-positioned Views in each screen (it was, twice,
 * with different numbers, before `NaviAmbientGlow`).
 *
 * WHY THE BLOBS ARE SVG AND NOT VIEWS. React Native has no `filter: blur()`,
 * and the design's glows are pure falloff — a rounded `View` with a translucent
 * `backgroundColor` gives a hard, visible edge exactly where the design has
 * none, which reads as a coloured pill lying on the screen rather than as light
 * behind it. Each blob is therefore an `<Ellipse>` filled with a radial
 * gradient that runs from the palette's glow token to fully transparent, so the
 * edge is a genuine gradient with nothing to clip.
 *
 * The glow tokens are authored as `rgba()` strings, and SVG wants colour and
 * alpha separately — `splitColor` below does that split, so the palette stays
 * the single source of truth and nothing is re-typed as a near-enough hex.
 *
 * THEY TRAVEL THE EDGES. Each glow orbits the perimeter of the screen — out
 * past the bounds at every corner, so what you see is light bleeding in from
 * the sides rather than a shape sliding about in the middle. The container
 * clips them, which is what turns a moving ellipse into a moving edge-wash.
 *
 * A lap takes 38–54 seconds and the three run at different periods, from
 * different corners, with the pink one counter-rotating — so the trio never
 * settles into a visible formation the way three identical orbits would.
 *
 * EACH LEG IS WEIGHTED BY ITS TRUE LENGTH. Dividing the lap into four equal
 * quarters would make the glow sprint along the short top and bottom edges of a
 * phone and crawl down the long sides; `perimeterPath` gives every leg a share
 * of the cycle proportional to its length, so the speed is constant the whole
 * way round.
 *
 * REDUCED MOTION STOPS THE TRAVEL, NOT THE COLOUR. With `reduceMotion` each
 * blob parks at its starting corner and never animates. The screen keeps its
 * light; it simply holds still.
 *
 * NOTHING HERE IS INTERACTIVE OR MEANINGFUL. The whole tree is
 * `pointerEvents="none"` and hidden from accessibility — it is a texture, and a
 * screen reader announcing three decorative gradients before the content would
 * be actively harmful in an app built for assistive tech.
 */

import { useEffect, useMemo, useRef } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Defs, Ellipse, RadialGradient, Stop } from 'react-native-svg';

import { useNaviTheme } from '@/lib/NaviAdaptationProvider';

/**
 * How much brighter than the raw palette token each glow is drawn.
 *
 * The tokens sit at .16–.28 alpha, which is right for a glow standing still and
 * far too faint for one crossing the screen — in motion the eye reads the
 * leading edge, not the core, and at .20 there is no leading edge to read. The
 * ceiling keeps the strongest stop below full opacity so this stays light on
 * the ground rather than paint over it.
 */
const GLOW_GAIN = 2.1;
const GLOW_CEILING = 0.72;

/**
 * Hoisted rather than defaulted inline: an object literal in the parameter list
 * is a new identity on every render, which would rebuild each blob's memoised
 * path every time the screen re-rendered.
 */
const DEFAULT_BOX = { width: 390, height: 844 };

/**
 * Blob geometry, as a fraction of the screen box — kept relative so the ground
 * composes identically on a 390pt phone and a tablet.
 *
 * `rect` is the track the blob's CENTRE follows, and it deliberately extends
 * past 0 and 1 on both axes: the centre goes offscreen at every corner so only
 * the near edge of the glow is ever inside the frame. `start` is which corner
 * it begins at (0 = top-left, clockwise) and `dir` which way it goes.
 *
 * They overlap on purpose — purple sweeping past blue is where the brand's
 * violet comes from, and it cannot happen if the two are kept apart.
 */
/*
 * The track is deliberately shallow and the blobs deliberately wider than the
 * screen. A narrow blob on a track far outside the frame spends the corners
 * almost entirely offscreen — measured over a full lap, that geometry left as
 * little as 13% of the screen lit, and the ground visibly emptied out twice a
 * minute. These numbers hold a 38% floor and 68% average, so the wash is always
 * present and only its colour and direction change.
 */
const BLOBS = [
  {
    colorKey: 'glowPurple',
    w: 1.55, h: 0.92,
    rect: { x0: -0.10, x1: 1.10, y0: -0.06, y1: 1.06 },
    start: 0, dir: 1, period: 38000,
  },
  {
    colorKey: 'glowBlue',
    // Sunk a little so it reads as depth behind the purple rather than as sky.
    shade: 0.78,
    w: 1.5, h: 0.88,
    rect: { x0: -0.08, x1: 1.08, y0: -0.05, y1: 1.05 },
    start: 2, dir: 1, period: 46000,
  },
  {
    colorKey: 'glowPink',
    w: 1.6, h: 0.86,
    rect: { x0: -0.12, x1: 1.12, y0: -0.07, y1: 1.07 },
    start: 1, dir: -1, period: 54000,
  },
];

/**
 * The lap, as an interpolation the native driver can run on its own.
 *
 * Returns the four corners in visiting order (closing back on the first) plus
 * an `input` whose stops are spaced by each leg's share of the total perimeter
 * — that is what keeps the speed constant on a screen whose sides are twice as
 * long as its top.
 */
function perimeterPath(box, spec) {
  const x0 = box.width * spec.rect.x0;
  const x1 = box.width * spec.rect.x1;
  const y0 = box.height * spec.rect.y0;
  const y1 = box.height * spec.rect.y1;

  const corners = [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ];

  const seq = [];
  for (let i = 0; i <= 4; i += 1) {
    seq.push(corners[(((spec.start + spec.dir * i) % 4) + 4) % 4]);
  }

  const legs = [];
  let total = 0;
  for (let i = 0; i < 4; i += 1) {
    const length = Math.hypot(seq[i + 1][0] - seq[i][0], seq[i + 1][1] - seq[i][1]);
    legs.push(length);
    total += length;
  }

  // A zero-area box would give a non-increasing inputRange, which Animated
  // rejects outright. Fall back to equal quarters.
  const input = [0];
  let travelled = 0;
  for (let i = 0; i < 4; i += 1) {
    travelled += legs[i];
    input.push(total > 0 ? travelled / total : (i + 1) / 4);
  }
  input[4] = 1;

  return { input, xs: seq.map((p) => p[0]), ys: seq.map((p) => p[1]) };
}

/**
 * `rgba(112, 45, 237, 0.28)` → `{ color: '#702ded', opacity: 0.28 }`.
 *
 * SVG's `stopColor` will not carry the alpha for us — it has to go on
 * `stopOpacity`, or the blob renders at full strength and the ground looks
 * painted rather than lit. Anything already opaque passes straight through.
 */
/**
 * Multiply a hex toward black. `1` leaves it alone, `0` is black.
 *
 * The blue token is the landing blue at `#1877F2`, which is a bright, slightly
 * cyan blue — spread across half a screen it reads as sky rather than as depth,
 * and it was the one glow that flattened the other two. Shading it keeps it the
 * SAME hue (every channel is scaled by the same factor, so nothing rotates on
 * the colour wheel) and simply sinks it, which is what lets the purple sit in
 * front of it.
 */
function shade(hex, amount) {
  const clean = String(hex || '').replace('#', '');
  if (clean.length !== 6) return hex;
  return (
    '#' +
    [0, 2, 4]
      .map((i) => {
        const channel = parseInt(clean.slice(i, i + 2), 16);
        return Math.max(0, Math.min(255, Math.round(channel * amount)))
          .toString(16)
          .padStart(2, '0');
      })
      .join('')
  );
}

function splitColor(value) {
  const match = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(
    String(value || '')
  );
  if (!match) return { color: value, opacity: 1 };

  const hex =
    '#' +
    [match[1], match[2], match[3]]
      .map((n) => Math.round(Number(n)).toString(16).padStart(2, '0'))
      .join('');
  return { color: hex, opacity: match[4] === undefined ? 1 : Number(match[4]) };
}

function Blob({ spec, box, tint, animate, uid }) {
  const lap = useRef(new Animated.Value(0)).current;

  const path = useMemo(() => perimeterPath(box, spec), [box, spec]);

  useEffect(() => {
    if (!animate) {
      lap.setValue(0);
      return undefined;
    }
    // ONE DIRECTION, LINEAR, AND RESET BY HAND EACH LAP. The orbit is a loop in
    // the literal sense — it ends where it began — so there is no back-swing to
    // ease, and any easing would make the glow visibly hesitate at the corner
    // it happens to start from. `Animated.loop` restarts from 0 on its own,
    // which is exactly right here because 0 and 1 are the same point.
    const animation = Animated.loop(
      Animated.timing(lap, {
        toValue: 1,
        duration: spec.period,
        easing: Easing.linear,
        useNativeDriver: true,
      })
    );
    animation.start();
    return () => animation.stop();
  }, [animate, lap, spec.period]);

  const width = box.width * spec.w;
  const height = box.height * spec.h;
  const { color, opacity } = splitColor(tint);
  const peak = Math.min(GLOW_CEILING, opacity * GLOW_GAIN);
  const hue = spec.shade ? shade(color, spec.shade) : color;

  // react-native-svg resolves `url(#id)` against a document-wide table, so two
  // backgrounds mounted at once would make the second adopt the first's tints.
  const id = `${uid}-${spec.colorKey}`;

  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: 'absolute',
        // Offset by half its own size, so the translation below positions the
        // blob's CENTRE on the track rather than its top-left corner.
        left: -width / 2,
        top: -height / 2,
        width,
        height,
        transform: [
          { translateX: lap.interpolate({ inputRange: path.input, outputRange: path.xs }) },
          { translateY: lap.interpolate({ inputRange: path.input, outputRange: path.ys }) },
        ],
      }}
    >
      <Svg width={width} height={height}>
        <Defs>
          <RadialGradient id={id} cx="50%" cy="50%" rx="50%" ry="50%">
            <Stop offset="0" stopColor={hue} stopOpacity={peak} />
            <Stop offset="0.45" stopColor={hue} stopOpacity={peak * 0.62} />
            <Stop offset="1" stopColor={hue} stopOpacity="0" />
          </RadialGradient>
        </Defs>
        <Ellipse
          cx={width / 2}
          cy={height / 2}
          rx={width / 2}
          ry={height / 2}
          fill={`url(#${id})`}
        />
      </Svg>
    </Animated.View>
  );
}

/**
 * @param {object} props.box Screen box the background is drawn against.
 *                            Defaults to a phone; pass the real one from
 *                            `useWindowDimensions()` when it matters.
 */
export default function NaviScreenBackground({ box = DEFAULT_BOX, children, style }) {
  const { tokens } = useNaviTheme();
  const { colors, surfaces, reduceMotion } = tokens;

  const uid = useRef(`bg-${Math.random().toString(36).slice(2, 9)}`).current;

  return (
    <View style={[StyleSheet.absoluteFill, style]} pointerEvents="box-none">
      <LinearGradient
        colors={surfaces.ambient}
        locations={surfaces.ambientLocations}
        // 160°: mostly vertical, tipped slightly left-to-right.
        start={{ x: 0.18, y: 0 }}
        end={{ x: 0.82, y: 1 }}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />

      {/* A texture, never content. Clipped to the screen box so a blob hanging
          off the edge cannot widen a scroll view. */}
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[StyleSheet.absoluteFill, { overflow: 'hidden' }]}
      >
        {BLOBS.map((spec) => (
          <Blob
            key={spec.colorKey}
            spec={spec}
            box={box}
            tint={colors[spec.colorKey]}
            animate={!reduceMotion}
            uid={uid}
          />
        ))}
      </View>

      {children}
    </View>
  );
}
