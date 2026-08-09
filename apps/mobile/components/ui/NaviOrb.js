/**
 * THE NAVI ORB — a port of the `Navi Orb` component specification.
 *
 * Navi has no face, no avatar, no name badge. It has one object: a sphere lit
 * from within by the brand gradient, breathing slowly whether or not anything
 * is happening. Everything the user needs to know about Navi's attention —
 * asleep, listening, working, talking — is carried by that one object's motion.
 * It is the single most repeated element in the product, so it is built here
 * down to the shadow.
 *
 * SIX LAYERS, back to front (§02 Anatomy). Every dimension is a fraction of the
 * single `size` prop, so the orb is resolution-independent:
 *
 *   1  ring field       listening only   3 × 100%, 1px, ping 3s, staggered 1s
 *   2  wave field       speaking only    2 × 100% radial, wave 1.4s, stagger .45s
 *   3  ambient glow     always           92% of size, blur 24px, opacity .70
 *   4  sphere           always           80% of size, the orb gradient
 *   5  volume shadows   always           two opposed insets + a cast shadow
 *   6  specular         always           20%/14%, 32%×21%, blur 6px, white .82
 *
 * plus the thinking aurora, which lives inside the sphere (inset -28%, clipped).
 *
 * ── WHAT REACT NATIVE CANNOT DO, AND WHAT IS DONE INSTEAD ──────────────────
 *
 * `filter: blur()` — RN has no CSS filter, but react-native-svg 15.12 ships
 * `<FeGaussianBlur>` with native implementations on both platforms, so the
 * glow, the specular and the aurora are genuinely Gaussian-blurred rather than
 * faked with a soft gradient ramp. CSS `blur(N)` is `stdDeviation: N/2`, which
 * is where BLUR_TO_STD_DEV comes from. Two consequences worth knowing: every
 * filter here sets an explicit `-50% … 200%` region, because SVG's default
 * region clips at 110% of the bounding box and a 24px blur would be visibly
 * guillotined at the edge; and each blurred layer gets a canvas larger than the
 * shape it draws, for the same reason.
 *
 * `conic-gradient` — no equivalent in RN or SVG. The thinking aurora is built
 * from AURORA_SEGMENTS wedges whose colours are interpolated between the spec's
 * five angular stops. At 64 wedges each is 5.6°, and the spec's own `blur(9px)`
 * then dissolves what is left of the seams — so the result reads as a true
 * conic sweep rather than a visible fan.
 *
 * `box-shadow: inset` — RN has no inset shadow at all. The two opposed insets
 * are the layer that does the actual sculpting ("Never replace with a flat drop
 * shadow"), so they are rebuilt as two off-centre radial gradients: a gradient
 * centred at the light origin is transparent near its centre and opaque at its
 * far edge, which puts the white rim on the bottom-right and the blue core
 * shade on the top-left — exactly where the CSS offsets place them.
 *
 * ── THE ONE DELIBERATE DEVIATION ───────────────────────────────────────────
 *
 * The spec gives blur radii and shadow offsets in absolute pixels, applied
 * identically at every size. Taken literally, a 26px inline orb would have a
 * 24px blur on a 24px glow and a 46px inset on a 21px sphere — it dissolves.
 * (The spec's own inline demo quietly drops the glow for this reason.) §02
 * states the governing principle: "Every dimension is a fraction of the single
 * size prop, so the orb is resolution-independent from 24px to full screen" —
 * and §03 shows the orb reading identically at 26, 40, 86 and 190px. So every
 * absolute length here is scaled by `size / REFERENCE_SIZE`, where the spec's
 * numbers hold exactly at 160.
 *
 * ── MOTION ─────────────────────────────────────────────────────────────────
 *
 * The float is deliberately started once and never restarted: "The wrapper
 * animation is untouched by state, so the orb keeps its vertical position
 * through every change." The sphere's breathe/pulse changes rate with state and
 * restarts from wherever it currently sits rather than from zero, so the sphere
 * never jumps scale — the spec's transition rule.
 *
 * Under reduced motion every keyframe stops. The orb keeps its gradient and
 * glow, and state is carried by the glow's opacity (REDUCED_GLOW) plus the text
 * label every call site already renders beside it. It never becomes a spinner.
 *
 * ── USING IT ───────────────────────────────────────────────────────────────
 *
 * Decorative by default and hidden from assistive tech: the orb is
 * confirmation, never the only signal, and every state is announced in words by
 * its call site. Pass `accessibilityLabel` only where the orb genuinely is the
 * content.
 *
 * Below 44px it is decorative only — give it a 44×44 tap target with padding,
 * never shrink the target to match the art. Below 24px it stops reading as a
 * sphere; use a gradient dot instead (see NaviTabBar).
 */

import { useEffect, useMemo, useRef } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import Svg, {
  Circle,
  Defs,
  Ellipse,
  FeGaussianBlur,
  Filter,
  G,
  Path,
  RadialGradient,
  Stop,
} from 'react-native-svg';

import { useNaviTheme } from '@/lib/NaviAdaptationProvider';

/** The size at which every absolute value in the spec holds exactly. */
const REFERENCE_SIZE = 160;

/** CSS `blur(N)` is a Gaussian with stdDeviation N/2. */
const BLUR_TO_STD_DEV = 0.5;

/** Wedge count for the conic emulation. 64 → 5.6° each, below the seam threshold. */
const AURORA_SEGMENTS = 64;

/** ping's timing function, hoisted so it is a stable dependency. */
const PING_EASING = Easing.bezier(0, 0, 0.2, 1);
const WAVE_EASING = Easing.out(Easing.ease);

/**
 * Per-state sphere motion (§01). `to` is the peak scale, `half` one half-cycle
 * in ms — so idle is the spec's 6s breathe and speaking its 1.05s pulse.
 */
const SPHERE_MOTION = {
  idle: { to: 1.05, half: 3000 },
  listening: { to: 1.1, half: 950 },
  thinking: { to: 1.05, half: 1600 },
  speaking: { to: 1.1, half: 525 },
};

/**
 * Reduced motion: state moves from movement onto the glow's opacity. The spec
 * gives three steps for four states — resting, working, and in-dialogue, which
 * listening and speaking share.
 */
const REDUCED_GLOW = {
  idle: 0.55,
  thinking: 0.7,
  listening: 0.85,
  speaking: 0.85,
};

/** Ambient glow opacity when the orb is animating normally. */
const GLOW_OPACITY = 0.7;

// ── colour helpers ───────────────────────────────────────────────────────────

function hexToRgb(hex) {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
}

function rgbToHex(rgb) {
  return (
    '#' +
    rgb
      .map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0'))
      .join('')
  );
}

/**
 * Mix two hexes in sRGB. The spec's conic stops are authored as sRGB hexes and
 * browsers interpolate `conic-gradient` in sRGB by default, so matching that
 * space is what keeps the sweep the same colour as the design.
 */
function mixHex(a, b, t) {
  const [r1, g1, b1] = hexToRgb(a);
  const [r2, g2, b2] = hexToRgb(b);
  return rgbToHex([r1 + (r2 - r1) * t, g1 + (g2 - g1) * t, b1 + (b2 - b1) * t]);
}

/** Sample the spec's angular stop list at `deg`. */
function auroraColorAt(stops, deg) {
  const d = ((deg % 360) + 360) % 360;
  for (let i = 0; i < stops.length - 1; i += 1) {
    const from = stops[i];
    const to = stops[i + 1];
    if (d >= from.deg && d <= to.deg) {
      const span = to.deg - from.deg;
      return mixHex(from.color, to.color, span === 0 ? 0 : (d - from.deg) / span);
    }
  }
  return stops[stops.length - 1].color;
}

// ── animation drivers ────────────────────────────────────────────────────────

/**
 * A 0→1→0 loop. Used for the float and for the sphere's breathe/pulse.
 *
 * `restartFromCurrent` is what keeps the sphere from jumping when the state
 * changes its rate: the new loop's first leg runs from wherever the value
 * already is rather than snapping back to 0.
 */
function usePingPong(enabled, half, restartFromCurrent = false) {
  const value = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!enabled) {
      value.setValue(0);
      return undefined;
    }
    if (!restartFromCurrent) value.setValue(0);

    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(value, {
          toValue: 1,
          duration: half,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(value, {
          toValue: 0,
          duration: half,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ])
    );
    animation.start();
    return () => animation.stop();
  }, [enabled, half, restartFromCurrent, value]);

  return value;
}

/**
 * A one-directional 0→1 loop with a one-off lead-in delay.
 *
 * The delay must NOT sit inside the loop: the rings are staggered 1s apart on a
 * 3s cycle, and a delay inside the sequence would make the third ring's period
 * 5s instead of 3s — the trio would drift out of formation within a few cycles.
 */
function useStaggeredLoop(enabled, duration, delay, easing) {
  const value = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!enabled) {
      value.setValue(0);
      return undefined;
    }

    let animation = null;
    const timer = setTimeout(() => {
      animation = Animated.loop(
        Animated.timing(value, { toValue: 1, duration, easing, useNativeDriver: true })
      );
      animation.start();
    }, delay);

    return () => {
      clearTimeout(timer);
      animation?.stop();
      value.setValue(0);
    };
  }, [enabled, duration, delay, easing, value]);

  return value;
}

// ── layers ───────────────────────────────────────────────────────────────────

/**
 * Layer 1 — one listening ring.
 * ping 3s cubic-bezier(0,0,.2,1) ∞ · scale .68 → 1.55 · opacity .75 → 0
 */
function PingRing({ size, spec, delay, enabled }) {
  const progress = useStaggeredLoop(enabled, 3000, delay, PING_EASING);
  if (!enabled) return null;

  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: 'absolute',
        width: size,
        height: size,
        borderRadius: size / 2,
        borderWidth: 1,
        borderColor: spec.color,
        opacity: progress.interpolate({
          inputRange: [0, 1],
          // .75 is the ring field's envelope; each ring's own alpha
          // (.42/.34/.30) scales it, so the trio stays ordered front to back.
          outputRange: [0.75 * (spec.opacity / 0.42), 0],
        }),
        transform: [
          { scale: progress.interpolate({ inputRange: [0, 1], outputRange: [0.68, 1.55] }) },
        ],
      }}
    />
  );
}

/**
 * Layer 2 — one speaking wave.
 * wave 1.4s ease-out ∞ · scale .85 → 1.5 · opacity .6 → 0
 * radial-gradient(circle, hue/alpha, transparent 68%)
 */
function SpeakWave({ size, spec, index, delay, enabled, uid }) {
  const progress = useStaggeredLoop(enabled, 1400, delay, WAVE_EASING);
  if (!enabled) return null;

  const id = `${uid}-wave-${index}`;

  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: 'absolute',
        width: size,
        height: size,
        opacity: progress.interpolate({ inputRange: [0, 1], outputRange: [0.6, 0] }),
        transform: [
          { scale: progress.interpolate({ inputRange: [0, 1], outputRange: [0.85, 1.5] }) },
        ],
      }}
    >
      <Svg width={size} height={size}>
        <Defs>
          <RadialGradient id={id} cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor={spec.color} stopOpacity={spec.opacity} />
            <Stop offset="0.68" stopColor={spec.color} stopOpacity="0" />
          </RadialGradient>
        </Defs>
        <Circle cx={size / 2} cy={size / 2} r={size / 2} fill={`url(#${id})`} />
      </Svg>
    </Animated.View>
  );
}

/**
 * Layer 3 — the ambient glow.
 * 92% of size · the orb gradient · blur(24px) · opacity .70
 *
 * "Lets the orb sit on any background without a border. This is what makes it
 * feel lit rather than pasted." Its canvas is oversized so the blur has room to
 * fall off instead of being clipped square at the filter region's edge.
 */
function AmbientGlow({ size, orb, scale, opacity, uid }) {
  const diameter = size * 0.92;
  const blur = 24 * scale;
  const canvas = diameter + blur * 3;
  const id = `${uid}-glow`;

  return (
    <View
      pointerEvents="none"
      style={{ position: 'absolute', width: canvas, height: canvas, opacity }}
    >
      <Svg width={canvas} height={canvas}>
        <Defs>
          <RadialGradient
            id={id}
            cx={`${orb.center.x * 100}%`}
            cy={`${orb.center.y * 100}%`}
            r="78%"
          >
            {orb.stops.map((color, i) => (
              <Stop key={i} offset={String(orb.locations[i])} stopColor={color} />
            ))}
          </RadialGradient>
          <Filter id={`${id}-f`} x="-50%" y="-50%" width="200%" height="200%">
            <FeGaussianBlur stdDeviation={blur * BLUR_TO_STD_DEV} />
          </Filter>
        </Defs>
        <Circle
          cx={canvas / 2}
          cy={canvas / 2}
          r={diameter / 2}
          fill={`url(#${id})`}
          filter={`url(#${id}-f)`}
        />
      </Svg>
    </View>
  );
}

/**
 * The thinking aurora — `conic-gradient(from 180deg at 50% 50%, …)`, spinning.
 *
 * Drawn at 1.56× the sphere (the spec's `inset: -28%`) and clipped by the
 * sphere's own rounded overflow, so only the calm middle of the sweep shows.
 * The rotation is a View transform, which keeps the 64-wedge SVG static and
 * rasterised once rather than re-rendered every frame.
 */
function ThinkingAurora({ sphere, orb, scale, enabled, uid }) {
  const spin = useRef(new Animated.Value(0)).current;
  const canvas = sphere * 1.56;
  const blur = 9 * scale;
  // The spec's `conic-gradient(from 180deg …)`. Defaulted so a theme that omits
  // it still draws the spec's orientation rather than starting at 3 o'clock.
  const auroraFrom = orb.auroraFrom ?? 180;

  useEffect(() => {
    if (!enabled) return undefined;
    const animation = Animated.loop(
      Animated.timing(spin, {
        toValue: 1,
        duration: 3200,
        // Constant velocity — "no ease, or it reads as stalling".
        easing: Easing.linear,
        useNativeDriver: true,
      })
    );
    animation.start();
    return () => animation.stop();
  }, [enabled, spin]);

  const wedges = useMemo(() => {
    const r = canvas / 2;
    const step = 360 / AURORA_SEGMENTS;
    // A hair of overlap between neighbours, so antialiasing cannot leave a
    // background-coloured hairline along each seam.
    const half = step / 2 + 0.35;

    return Array.from({ length: AURORA_SEGMENTS }, (_, i) => {
      const conicMid = (i + 0.5) * step;
      // CSS conic 0° points up and runs clockwise; SVG 0° points right, hence
      // the −90. The spec's `from 180deg` then rotates the start to 6 o'clock,
      // and it is READ FROM THE PALETTE rather than folded into a literal +90:
      // `auroraFrom` was declared in both themes and used by nothing, so the
      // one value the spec calls out by name was the one value that could not
      // actually be changed.
      const mid = conicMid - 90 + auroraFrom;
      const a0 = ((mid - half) * Math.PI) / 180;
      const a1 = ((mid + half) * Math.PI) / 180;
      return {
        color: auroraColorAt(orb.aurora, conicMid),
        d:
          `M ${r} ${r} ` +
          `L ${r + r * Math.cos(a0)} ${r + r * Math.sin(a0)} ` +
          `A ${r} ${r} 0 0 1 ${r + r * Math.cos(a1)} ${r + r * Math.sin(a1)} Z`,
      };
    });
  }, [canvas, orb.aurora, auroraFrom]);

  if (!enabled) return null;

  const id = `${uid}-aurora`;

  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: 'absolute',
        width: canvas,
        height: canvas,
        left: (sphere - canvas) / 2,
        top: (sphere - canvas) / 2,
        opacity: 0.8,
        transform: [
          { rotate: spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) },
        ],
      }}
    >
      <Svg width={canvas} height={canvas}>
        <Defs>
          <Filter id={id} x="-20%" y="-20%" width="140%" height="140%">
            <FeGaussianBlur stdDeviation={blur * BLUR_TO_STD_DEV} />
          </Filter>
        </Defs>
        {/* The blur goes on the GROUP, not on each wedge. Filtering wedges
            individually would fade each one's edges away from its neighbours
            and reopen every seam as a translucent gap — the exact artefact the
            blur is here to remove. */}
        <G filter={`url(#${id})`}>
          {/* A base disc under the fan, so sub-pixel rounding at the shared
              apex cannot show the sphere through the middle. */}
          <Circle cx={canvas / 2} cy={canvas / 2} r={canvas / 2} fill={wedges[0].color} />
          {wedges.map((w, i) => (
            <Path key={i} d={w.d} fill={w.color} />
          ))}
        </G>
      </Svg>
    </Animated.View>
  );
}

// ── the orb ──────────────────────────────────────────────────────────────────

/**
 * `float` exists for ONE situation: an orb whose position is the information.
 *
 * The idle bob is a 9px drift on a 9s cycle, and everywhere else in the app it
 * is exactly right — the orb is anchored, and the drift is what stops it
 * reading as a sticker. But "Suis le chemin" uses the orb as the dot the player
 * drags along a line, and there the orb's own vertical drift is a few pixels of
 * lag between the finger and the thing that is supposed to be under it, in a
 * game that exists to measure precisely that relationship. Pass `float={false}`
 * only when something else already owns the orb's position.
 *
 * Everything else — the breathe, the glow, the sculpting — is untouched.
 */
export default function NaviOrb({ size = 160, mode = 'idle', style, accessibilityLabel, float: floats = true }) {
  const { tokens } = useNaviTheme();
  const { surfaces, reduceMotion } = tokens;
  const orb = surfaces.orb;

  const animate = !reduceMotion;
  const motion = SPHERE_MOTION[mode] || SPHERE_MOTION.idle;

  // Every absolute length in the spec, relative to the size it was authored at.
  const scale = size / REFERENCE_SIZE;
  const sphere = size * 0.8;

  // The float runs on a constant 4.5s half-cycle, so this effect never
  // re-subscribes on a state change and the orb holds its vertical position.
  const float = usePingPong(animate && floats, 4500);
  const breath = usePingPong(animate, motion.half, true);

  // react-native-svg resolves `url(#id)` against a document-wide table, so two
  // orbs sharing an id would make the second adopt the first one's gradients.
  const uid = useRef(`orb-${Math.random().toString(36).slice(2, 9)}`).current;

  const specular = orb.specular;
  const specularBlur = 6 * scale;

  return (
    <Animated.View
      // Decorative unless a call site says otherwise: the orb is confirmation,
      // never the only signal, and each state is announced in words beside it.
      accessible={!!accessibilityLabel}
      accessibilityRole={accessibilityLabel ? 'image' : undefined}
      accessibilityLabel={accessibilityLabel}
      accessibilityElementsHidden={!accessibilityLabel}
      importantForAccessibility={accessibilityLabel ? 'yes' : 'no-hide-descendants'}
      pointerEvents="none"
      style={[
        {
          width: size,
          height: size,
          alignItems: 'center',
          justifyContent: 'center',
          transform: [
            // float 9s ease-in-out ∞ · −9px, scaled with the orb.
            {
              translateY: float.interpolate({
                inputRange: [0, 1],
                outputRange: [0, -9 * scale],
              }),
            },
          ],
        },
        style,
      ]}
    >
      {/* 1 · ring field — listening */}
      {orb.rings.map((spec, i) => (
        <PingRing
          key={`ring-${i}`}
          size={size}
          spec={spec}
          delay={i * 1000}
          enabled={animate && mode === 'listening'}
        />
      ))}

      {/* 2 · wave field — speaking */}
      {orb.waves.map((spec, i) => (
        <SpeakWave
          key={`wave-${i}`}
          size={size}
          spec={spec}
          index={i}
          delay={i * 450}
          enabled={animate && mode === 'speaking'}
          uid={uid}
        />
      ))}

      {/* 3 · ambient glow */}
      <AmbientGlow
        size={size}
        orb={orb}
        scale={scale}
        opacity={reduceMotion ? REDUCED_GLOW[mode] ?? GLOW_OPACITY : GLOW_OPACITY}
        uid={uid}
      />

      {/* The cast shadow lives on this wrapper: the sphere below clips its own
          children to a circle, and on iOS that becomes `masksToBounds`, which
          erases any shadow set on the same layer. */}
      <Animated.View
        pointerEvents="none"
        style={{
          position: 'absolute',
          width: sphere,
          height: sphere,
          borderRadius: sphere / 2,
          shadowColor: orb.castShadow.color,
          shadowOpacity: orb.castShadow.opacity,
          // CSS blur 70px ≈ RN shadowRadius 35; the -26px spread has no RN
          // equivalent, so the radius is pulled in to compensate for it.
          shadowRadius: 26 * scale,
          shadowOffset: { width: 0, height: 26 * scale },
          elevation: 12,
          transform: [
            { scale: breath.interpolate({ inputRange: [0, 1], outputRange: [1, motion.to] }) },
          ],
        }}
      >
        <View
          style={{
            width: sphere,
            height: sphere,
            borderRadius: sphere / 2,
            overflow: 'hidden',
          }}
        >
          {/* 4 · the sphere */}
          <Svg width={sphere} height={sphere} style={StyleSheet.absoluteFill}>
            <Defs>
              <RadialGradient
                id={`${uid}-sphere`}
                cx={`${orb.center.x * 100}%`}
                cy={`${orb.center.y * 100}%`}
                r="78%"
              >
                {orb.stops.map((color, i) => (
                  <Stop key={i} offset={String(orb.locations[i])} stopColor={color} />
                ))}
              </RadialGradient>
            </Defs>
            <Circle cx={sphere / 2} cy={sphere / 2} r={sphere / 2} fill={`url(#${uid}-sphere)`} />
          </Svg>

          {/* 5 · volume shadows — the two opposed insets.
              A radial gradient centred at the light origin is transparent near
              that centre and reaches full alpha at its far edge, which puts the
              white rim on the bottom-right; the second is centred opposite,
              putting the blue core shade on the top-left. */}
          <Svg width={sphere} height={sphere} style={StyleSheet.absoluteFill}>
            <Defs>
              <RadialGradient id={`${uid}-rim`} cx="30%" cy="22%" r="85%">
                <Stop offset="0.45" stopColor={orb.rimLight.color} stopOpacity="0" />
                <Stop
                  offset="0.75"
                  stopColor={orb.rimLight.color}
                  stopOpacity={orb.rimLight.opacity * 0.3}
                />
                <Stop
                  offset="0.9"
                  stopColor={orb.rimLight.color}
                  stopOpacity={orb.rimLight.opacity * 0.7}
                />
                <Stop offset="1" stopColor={orb.rimLight.color} stopOpacity={orb.rimLight.opacity} />
              </RadialGradient>
              <RadialGradient id={`${uid}-shade`} cx="72%" cy="80%" r="87%">
                <Stop offset="0.45" stopColor={orb.coreShade.color} stopOpacity="0" />
                <Stop
                  offset="0.75"
                  stopColor={orb.coreShade.color}
                  stopOpacity={orb.coreShade.opacity * 0.32}
                />
                <Stop
                  offset="0.9"
                  stopColor={orb.coreShade.color}
                  stopOpacity={orb.coreShade.opacity * 0.72}
                />
                <Stop
                  offset="1"
                  stopColor={orb.coreShade.color}
                  stopOpacity={orb.coreShade.opacity}
                />
              </RadialGradient>
            </Defs>
            <Circle cx={sphere / 2} cy={sphere / 2} r={sphere / 2} fill={`url(#${uid}-shade)`} />
            <Circle cx={sphere / 2} cy={sphere / 2} r={sphere / 2} fill={`url(#${uid}-rim)`} />
          </Svg>

          {/* the thinking aurora, clipped by the sphere */}
          <ThinkingAurora
            sphere={sphere}
            orb={orb}
            scale={scale}
            enabled={animate && mode === 'thinking'}
            uid={uid}
          />

          {/* 6 · specular highlight — the wet-glass cue */}
          <Svg width={sphere} height={sphere} style={StyleSheet.absoluteFill}>
            <Defs>
              <Filter id={`${uid}-spec`} x="-50%" y="-50%" width="200%" height="200%">
                <FeGaussianBlur stdDeviation={specularBlur * BLUR_TO_STD_DEV} />
              </Filter>
            </Defs>
            <Ellipse
              cx={sphere * (specular.x + specular.w / 2)}
              cy={sphere * (specular.y + specular.h / 2)}
              rx={sphere * (specular.w / 2)}
              ry={sphere * (specular.h / 2)}
              fill={specular.color}
              fillOpacity={specular.opacity}
              filter={`url(#${uid}-spec)`}
            />
          </Svg>
        </View>
      </Animated.View>
    </Animated.View>
  );
}
