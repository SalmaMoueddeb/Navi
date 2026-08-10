/**
 * NAVI — the palette, and the rules that make it usable.
 *
 * This app is for people who find interfaces hard to operate. Its default
 * appearance therefore has to clear the accessibility bar BEFORE any profiling
 * has happened — the first screen a user sees is the one we know least about
 * them on. The previous palette did not: muted text sat at about 2.4:1 against
 * the background, where the WCAG AA floor for body text is 4.5:1.
 *
 * WHY THIS IS PLAIN JS AND NOT PART OF naviDesignSystem.ts. Every pair below is
 * asserted by services/__manual__/naviPalette.check.js, which runs under plain
 * Node. A palette whose contrast is claimed in a comment drifts; one that fails
 * a check script when someone "just brightens the grey a little" does not.
 *
 * DARK IS NOT INVERTED LIGHT. Pure #000 with pure #fff is a glare source, and
 * the brand gradient at full chroma on a dark surface vibrates badly. The dark
 * palette uses a lifted near-black and desaturated accents.
 *
 * NOTHING HERE MAY CARRY MEANING BY COLOUR ALONE — see STATUS_TONES, whose
 * entries each pair a colour with an icon, so a deuteranopic user reads the
 * same information.
 */

// --- WCAG contrast -----------------------------------------------------------

function channelLuminance(value) {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function relativeLuminance(hex) {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return (
    0.2126 * channelLuminance(r) + 0.7152 * channelLuminance(g) + 0.0722 * channelLuminance(b)
  );
}

/** WCAG 2.1 contrast ratio between two opaque colours, 1..21. */
function contrastRatio(foreground, background) {
  const a = relativeLuminance(foreground);
  const b = relativeLuminance(background);
  const lighter = Math.max(a, b);
  const darker = Math.min(a, b);
  return (lighter + 0.05) / (darker + 0.05);
}

// The two bars that matter. Body text is the strict one; icons, borders and
// large text only have to clear 3:1.
const AA_TEXT = 4.5;
const AA_LARGE = 3;

// --- Palettes ----------------------------------------------------------------

const LIGHT = {
  scheme: 'light',

  // Landing page's brand hues are #1877F2 blue / #702DED purple. Neither
  // survives as a fill under white text at the 4.5:1 the app holds `primary`
  // to (`textOnPrimary` on `primary` is asserted in naviPalette.check.js) —
  // #1877F2 white-on-fill is ~4.0:1. `primary` is therefore the same blue
  // calibrated for that pairing (5.96:1); the exact landing hex lives on
  // `secondary`/`focusRing`, which the check only holds to the 3:1 UI bar —
  // and `accent` gets the exact landing purple outright, since #702DED
  // already clears 4.5:1 on its own (6.4:1).
  //
  // The Claude Design mobile spec states these same three hues in OKLCH —
  // oklch(.6 .2 259), oklch(.48 .28 289) and oklch(.75 .13 315) round-trip to
  // #1877F2 / #702DED / #CC94E7 — so the design's brand layer and this
  // palette's are the same colours, not two systems to reconcile.
  primary: '#0B5FCC',      // 5.96:1 with white text — landing blue, contrast-calibrated
  secondary: '#1877F2',    // the exact landing blue
  accent: '#702DED',       // the exact landing purple

  // The design replaces the flat white page with a lavender ambient ground
  // (see SURFACES.light.ambient). `background` is that ground's DARKEST stop,
  // not its average: every ratio asserted against it is then the worst pixel a
  // user can actually meet, and text drawn on the lighter stops or on glass
  // only ever does better.
  background: '#F3E8FE',   // ambient ground, worst-case stop
  surface: '#FFFFFF',      // the opaque white content cards
  surfaceAlt: '#F3F4FC',   // input fill
  cardBorder: '#7C87A7',   // 3.02:1 on the ground — lavender-grey, matching the design's tint

  // The design's ink and greys. `textMuted` is the one value that could not be
  // taken literally: the spec's oklch(.55 .05 270) is 4.11:1 on the lavender
  // ground, under the 4.5:1 floor. It is darkened to oklch(.528 .05 270), a
  // step small enough to be invisible side by side and enough to clear the
  // bar. The design's still-lighter greys (its .58 and .60 tiers, used for tab
  // labels and metadata) collapse into this same token for the same reason.
  textPrimary: '#121932',  // design ink — 14.7:1
  textSecondary: '#586280', // 5.12:1
  textMuted: '#606A89',    // 4.54:1 — the design's muted grey, AA-corrected
  textOnPrimary: '#FFFFFF',

  // Deliberately dark enough to be read as text, not just seen as a tint.
  success: '#0F7A4A',
  error: '#C0243C',
  warning: '#8A5A00',
  info: '#5B3DF5',

  focusRing: '#7C5CFF',    // only ever drawn as an outline, not as text
  overlay: 'rgba(20, 18, 31, 0.45)',

  glowPurple: 'rgba(112, 45, 237, 0.28)',
  glowBlue: 'rgba(24, 119, 242, 0.20)',
  glowPink: 'rgba(204, 148, 231, 0.28)',

  // Star-rating gold. A deeper amber than a typical UI gold (#FFB800) because
  // that one is ~1.5:1 on white — invisible-thin for anyone with low vision.
  rating: '#B07C00', // 3.67:1

  // Voice-status chip backgrounds (listening / speaking). Tints of `error`/
  // `success` chosen so the tone's own text colour reads at ≥4.5:1 on them —
  // see the LISTENING/SPEAKING check in naviPalette.check.js.
  listeningBg: '#FDE8EA', // error on this: 5.03:1
  speakingBg: '#E3F5EA',  // success on this: 4.74:1
};

const DARK = {
  scheme: 'dark',

  // navi-redesign.html, hex for hex, with one correction noted below.
  primary: '#8B7CFF',      // --violet   5.78:1 on background
  secondary: '#5B8CFF',    // --blue
  accent: '#5EEAD4',       // --teal     12.78:1 — the "it worked" colour

  background: '#111018',   // --bg       lifted off pure black; #000 under light text glares
  surface: '#1C1A28',      // --surface
  surfaceAlt: '#26233A',   // --surface-2
  // --surface-3 (#312D4C) IS THE MOCKUP'S BORDER, and it measures 1.31:1 on
  // `surface` — an edge that is technically drawn and practically invisible.
  // The mockup gets away with it at 1.5px next to a heavy shadow; a phone in
  // sunlight, in the hands of the user this app is for, does not. Lifted to
  // 3.48:1, the same hue. `surfaceAlt` keeps #26233A for FILLS, which is what
  // --surface-2 is actually for.
  cardBorder: '#7169A6',

  textPrimary: '#F5F3FA',  // --ink        17.2:1
  textSecondary: '#BDB9D4', // --ink-muted  9.9:1
  // --ink-dim IS #8983AC IN THE MOCKUP, and it measures 4.27:1 on `surfaceAlt`
  // — under the 4.5:1 this file asserts. Lightened by three steps to 4.74:1.
  // The design's intent is "quieter than the body text", which survives; a
  // label nobody can read does not.
  textMuted: '#918BB4',
  textOnPrimary: '#12101A', // 5.76:1 under the violet fill

  success: '#5EEAD4',      // --teal
  error: '#FF8B8B',        // the mockup's destructive red
  warning: '#FFB199',      // --coral-soft
  info: '#8B7CFF',

  focusRing: '#8B7CFF',
  overlay: 'rgba(12, 11, 18, 0.6)',

  glowPurple: 'rgba(196, 181, 253, 0.20)',
  glowBlue: 'rgba(147, 197, 253, 0.16)',
  glowPink: 'rgba(233, 213, 255, 0.16)',

  rating: '#F0C05A', // same value as `warning` — already 4.5:1+ on this background

  listeningBg: '#3A1E22', // error on this: 6.74:1
  speakingBg: '#1B3327',  // success on this: 7.89:1
};

/**
 * READING MODE — the colours a WEB PAGE is repainted in, not the app's own.
 *
 * WHY THEY LIVE HERE. `themeCoverage.check.js` flags every literal outside this
 * file, and it was right to flag these: cream-on-near-black is a considered
 * choice, not an implementation detail. Naming them here is also what puts them
 * under `naviPalette.check.js`, so the pairing is held to a contrast ratio
 * instead of to somebody's memory of what looked nice.
 *
 * WHY THEY ARE NOT `LIGHT`/`DARK`. These do not follow the app's scheme. A page
 * is repainted for READING — warm paper, low glare, generous letter spacing —
 * and that is the same decision whether the app around it is light or dark. The
 * user asked to read this page, not to theme it.
 *
 * Ratios measured, not hoped for:
 *   ink on paper   15.71:1      link on paper   8.07:1
 *   ink on white   21.00:1      link on white   9.40:1
 *   accent on paper 6.72:1      white on accent 7.45:1
 */
const READING = {
  /** Warm off-white. Lower glare than #FFF, which is the point for long text. */
  paper: '#F7F3E9',
  ink: '#1A1A1A',
  link: '#0B4F6C',
  /** The "Navi adapted this page" ribbon. */
  accent: '#5B4B8A',
  onAccent: '#FFFFFF',
  /** The lift behind the paragraph the reader is on. Tint, not just opacity. */
  focusTint: '#FFF3C4',

  // FOR THE PARTS OF A PAGE THAT STAY DARK.
  //
  // The adaptation paints `paper` onto html/body and the reading columns, but a
  // section that sets its own background keeps it — fnac.com's footer is black
  // through the whole adaptation. `ink` on that is unreadable, so `textContrast`
  // picks between the two by measurement.
  //
  //   inkOnDark on #000  19.0:1      linkOnDark on #000  12.4:1
  //   inkOnDark on #222  14.4:1      linkOnDark on #222   9.4:1
  //
  // `inkOnDark` is `paper` rather than pure white on purpose: the same warmth as
  // the reading surface, so the two halves of a patchwork page look like one
  // decision instead of two.
  inkOnDark: '#F7F3E9',
  linkOnDark: '#8FD0F0',

  /** When the profile asks for high contrast, paper gives way to plain black on white. */
  highContrast: {
    paper: '#FFFFFF',
    ink: '#000000',
    link: '#0000EE',
    accent: '#000000',
    onAccent: '#FFFFFF',
    focusTint: '#FFFF00',
    //   inkOnDark on #000  21.0:1      linkOnDark on #000  19.6:1
    inkOnDark: '#FFFFFF',
    linkOnDark: '#FFFF00',
  },
};

const GRADIENTS = {
  light: {
    // Adapta's lavender wash, top-left to bottom-right.
    ethereal: ['#EDE7FF', '#C9B6FF', '#7C5CFF'],
    etherealLocations: [0.0, 0.45, 1.0],

    // The design's action gradient, quoted exactly:
    //   linear-gradient(135deg,#1877f2 0%,#702ded 55%,#cc94e7 100%)
    // It runs blue→purple→pink, i.e. the reverse of `ethereal`, and the 55%
    // midpoint matters: it keeps the pale pink in the trailing corner so
    // centred white label text sits over the #702DED band (6.4:1) rather than
    // over the pink (which alone would be ~2:1 and unreadable).
    action: ['#1877F2', '#702DED', '#CC94E7'],
    actionLocations: [0.0, 0.55, 1.0],
  },
  dark: {
    // The mockup's orb: violet through blue into the deep violet. Desaturated
    // against the dark surface — the light gradient at full chroma vibrates
    // and is genuinely uncomfortable to look at.
    ethereal: ['#8B7CFF', '#6558E0', '#3C3470'],
    etherealLocations: [0.0, 0.45, 1.0],

    action: ['#2F5A96', '#5B4494', '#8B6BA8'],
    actionLocations: [0.0, 0.55, 1.0],
  },
};

/**
 * THE AMBIENT GROUND AND THE GLASS ON TOP OF IT.
 *
 * The design is one continuous surface system rather than a set of screens: a
 * lavender gradient ground, three slow-drifting colour blobs above it, and
 * frosted white panels floating over both. Screens compose from these tokens
 * instead of restating the gradient — the ground is drawn once, and every card
 * is the same glass at one of three depths.
 *
 * WHY THESE ARE rgba AND NOT PALETTE ROLES. Glass is a translucency, not a
 * colour: what the user actually reads it against is whichever ambient stop
 * and blob happen to sit behind it. That is why `background` above is pinned to
 * the ground's darkest stop — the contrast assertions then hold for glass too,
 * because glass only ever lightens what is behind it.
 *
 * NOTHING HERE CARRIES MEANING. These are all decorative depth cues; the
 * information is always in the text and icons drawn on top.
 */
const SURFACES = {
  light: {
    // linear-gradient(160deg,#e8f0fe 0%,#f3e8fe 50%,#fce8f5 100%)
    ambient: ['#E8F0FE', '#F3E8FE', '#FCE8F5'],
    ambientLocations: [0.0, 0.5, 1.0],

    // The three drifting blobs, in the order the design layers them.
    // `radial` blobs fade from white at 30%/28%; `linear` blobs are a flat
    // 135° sweep. Opacity is carried here so a screen cannot quietly brighten
    // one past the point where text over it stops clearing contrast.
    blobs: [
      { kind: 'radial', colors: ['#FFFFFF', '#CC94E7', '#702DED'], locations: [0, 0.32, 0.72], opacity: 0.5 },
      { kind: 'linear', colors: ['#73B2E9', '#1877F2'], locations: [0, 1], opacity: 0.4 },
      { kind: 'linear', colors: ['#CC94E7', '#702DED'], locations: [0, 1], opacity: 0.34 },
    ],

    // Frosted panels, at the three depths the design actually uses.
    glass: 'rgba(255, 255, 255, 0.66)',
    glassBorder: 'rgba(255, 255, 255, 0.76)',
    glassSoft: 'rgba(255, 255, 255, 0.58)',
    glassSoftBorder: 'rgba(255, 255, 255, 0.70)',
    glassStrong: 'rgba(255, 255, 255, 0.82)',
    glassStrongBorder: 'rgba(255, 255, 255, 0.90)',
    blurTint: 'light',

    // Structure drawn on glass.
    hairline: 'rgba(220, 220, 235, 0.5)',
    inputFill: '#F3F4FC',
    inputBorder: '#DBDDEB',
    trackIdle: '#E3E3F2',   // progress / trait bars
    switchOff: '#D6D6E5',
    barIdle: '#CECFE4',     // agent-ribbon step bars, not yet reached

    // Full-screen scrims: the pale one behind the listening overlay, the navy
    // one behind the insight sheet.
    scrimLight: 'rgba(251, 251, 255, 0.72)',
    scrimDark: 'rgba(32, 38, 70, 0.28)',

    // Tab bar. `tabActive` is the design's oklch(.4 .16 285); `tabInactive` is
    // its oklch(.58 .04 272) darkened to clear 4.5:1 on the ground, since a tab
    // label is body-size text and has to be readable, not merely visible.
    tabActive: '#443198',
    tabInactive: '#636A83',
    tabDotIdle: '#999DB2',

    // Depth. The design shadows everything in the same purple-navy rather than
    // black — black shadow over a lavender ground reads as dirt.
    shadow: '#282095',

    /**
     * THE ORB, in full. Transcribed from the `Navi Orb` component
     * specification — every value below is quoted from it, and none of them is
     * a judgement call. See components/ui/NaviOrb.js for how the six layers
     * stack.
     *
     * The spec's own rule: "Gradients — never substitute these." Nothing here
     * may be swapped for a near-enough colour, because the orb is the single
     * most repeated element in the product and any drift shows up eight times
     * on one screen.
     */
    orb: {
      // Sphere + ambient glow, both:
      //   radial-gradient(circle at 30% 28%,#fff 0%,#cc94e7 22%,#702ded 55%,#1877f2 100%)
      // The 30%/28% light origin is fixed — it establishes the single light
      // source shared with every glass panel in the app.
      stops: ['#FFFFFF', '#CC94E7', '#702DED', '#1877F2'],
      locations: [0.0, 0.22, 0.55, 1.0],
      center: { x: 0.3, y: 0.28 },

      // Listening: three 1px rings, hues 259 → 289 → 315, alpha .42/.34/.30.
      rings: [
        { color: '#1877F2', opacity: 0.42 },
        { color: '#702DED', opacity: 0.34 },
        { color: '#CC94E7', opacity: 0.3 },
      ],

      // Speaking: two radial blooms, 259 @ .20 and 315 @ .18. Softer than the
      // rings on purpose — output is gentler than input.
      waves: [
        { color: '#1877F2', opacity: 0.2 },
        { color: '#CC94E7', opacity: 0.18 },
      ],

      // Thinking: conic-gradient(from 180deg at 50% 50%, …). Stored as
      // angle/colour pairs because RN has no conic gradient and the renderer
      // has to interpolate between them itself.
      aurora: [
        { deg: 0, color: '#1877F2' },
        { deg: 110, color: '#702DED' },
        { deg: 200, color: '#CC94E7' },
        { deg: 290, color: '#73B2E9' },
        { deg: 360, color: '#1877F2' },
      ],
      auroraFrom: 180,

      // The two opposed inset shadows that sculpt the sphere. `rimLight` is
      // `inset -14px -20px 46px oklch(1 0 0/.55)` — offset up-left, so the
      // light lands on the bottom-right inner edge. `coreShade` is
      // `inset 16px 22px 50px oklch(.45 .22 262/.55)` — offset down-right, so
      // the shading lands top-left. Never replace the pair with a flat shadow.
      rimLight: { color: '#FFFFFF', opacity: 0.55 },
      coreShade: { color: '#0042CC', opacity: 0.55 },

      // 0 26px 70px -26px oklch(.48 .28 289/.55), grounding the sphere.
      castShadow: { color: '#702DED', opacity: 0.55 },

      // left 20% / top 14%, 32% × 21% — the wet-glass cue. Without it the orb
      // reads as a flat gradient circle.
      specular: { color: '#FFFFFF', opacity: 0.82, x: 0.2, y: 0.14, w: 0.32, h: 0.21 },
    },
  },

  dark: {
    // The design ships light only. Dark keeps its structure — ground, blobs,
    // glass at three depths — but inverts the material: glass becomes a light
    // film over a deep indigo rather than a white one, and blob opacity drops,
    // because the same blobs at light-mode strength glare against a dark
    // ground and destroy the contrast of anything laid over them.
    ambient: ['#12131A', '#181A27', '#1E1826'],
    ambientLocations: [0.0, 0.5, 1.0],

    blobs: [
      { kind: 'radial', colors: ['#C4B5FD', '#8B6BA8', '#5B4494'], locations: [0, 0.32, 0.72], opacity: 0.18 },
      { kind: 'linear', colors: ['#2F5A96', '#93C5FD'], locations: [0, 1], opacity: 0.14 },
      { kind: 'linear', colors: ['#8B6BA8', '#5B4494'], locations: [0, 1], opacity: 0.14 },
    ],

    glass: 'rgba(255, 255, 255, 0.07)',
    glassBorder: 'rgba(255, 255, 255, 0.13)',
    glassSoft: 'rgba(255, 255, 255, 0.05)',
    glassSoftBorder: 'rgba(255, 255, 255, 0.10)',
    glassStrong: 'rgba(255, 255, 255, 0.12)',
    glassStrongBorder: 'rgba(255, 255, 255, 0.18)',
    blurTint: 'dark',

    hairline: 'rgba(255, 255, 255, 0.10)',
    inputFill: '#252834',
    inputBorder: '#3A3F52',
    trackIdle: '#2B2F3E',
    switchOff: '#3A3F52',
    barIdle: '#333849',

    scrimLight: 'rgba(18, 19, 26, 0.82)',
    scrimDark: 'rgba(8, 9, 14, 0.62)',

    tabActive: '#C4B5FD',
    tabInactive: '#98A0B0',
    tabDotIdle: '#4A5064',

    shadow: '#000000',

    /**
     * The same six-layer orb, desaturated. Structure, proportions, motion and
     * the light origin are identical — only the hues move, because the light
     * palette's chroma vibrates against a dark ground and the rim light at
     * white/.55 blows out to a hard white edge.
     */
    orb: {
      stops: ['#FFFFFF', '#C4B5FD', '#8B6BA8', '#5B4494'],
      locations: [0.0, 0.22, 0.55, 1.0],
      center: { x: 0.3, y: 0.28 },

      rings: [
        { color: '#93C5FD', opacity: 0.34 },
        { color: '#C4B5FD', opacity: 0.28 },
        { color: '#E9D5FF', opacity: 0.24 },
      ],

      waves: [
        { color: '#93C5FD', opacity: 0.16 },
        { color: '#E9D5FF', opacity: 0.14 },
      ],

      aurora: [
        { deg: 0, color: '#2F5A96' },
        { deg: 110, color: '#5B4494' },
        { deg: 200, color: '#8B6BA8' },
        { deg: 290, color: '#4A7FB5' },
        { deg: 360, color: '#2F5A96' },
      ],
      auroraFrom: 180,

      rimLight: { color: '#FFFFFF', opacity: 0.3 },
      coreShade: { color: '#0F1830', opacity: 0.6 },

      castShadow: { color: '#000000', opacity: 0.5 },

      specular: { color: '#FFFFFF', opacity: 0.6, x: 0.2, y: 0.14, w: 0.32, h: 0.21 },
    },
  },
};

/**
 * Status colours, each paired with a non-colour cue.
 *
 * A green dot and an amber dot are the same dot to a user with deuteranopia.
 * Every consumer of this map must render the `icon` (or the `label`) too — the
 * colour is the redundant channel, not the primary one.
 */
const STATUS_TONES = {
  online: { tone: 'success', icon: 'checkmark-circle', label: 'en ligne' },
  busy: { tone: 'warning', icon: 'ellipsis-horizontal-circle', label: 'écrit' },
  offline: { tone: 'error', icon: 'close-circle', label: 'hors ligne' },
};

// --- Adaptive tokens ---------------------------------------------------------

// 44pt is the documented minimum on both platforms. It is the BASE here, not an
// adaptation: nobody should have to be profiled to get a tappable button.
const BASE_TOUCH_TARGET = 44;
const BASE_SPACING = 8;

const TEXT_SIZE_SCALE = {
  small: 0.9,
  normal: 1,
  large: 1.2,
  xlarge: 1.45,
};

/** Compte Police preference → presentation / WebView font key. */
const PREFERENCE_FONT_MAP = {
  system: 'system',
  lisible: 'atkinson',
  dyslexie: 'dyslexia',
  atkinson: 'atkinson',
  dyslexia: 'dyslexia',
};

// Bounded so an adaptation can never render the app unusable in the other
// direction — a 3x font with fixed layouts is its own accessibility failure.
const MIN_FONT_SCALE = 0.9;
const MAX_FONT_SCALE = 1.6;

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

/**
 * Resolve the effective visual settings.
 *
 * PRECEDENCE IS THE WHOLE POINT: explicit preference > accepted adaptation >
 * default. Someone who has deliberately set their text size must not have
 * profiling quietly overrule them — being second-guessed by the software is the
 * experience this app exists to remove.
 *
 * `adaptation` here is always one the user has ACCEPTED. A pending proposal is
 * not passed in; it goes to the prompt instead.
 */
function deriveAdaptiveTokens({
  adaptation = null,
  preferences = null,
  systemScheme = 'light',
  systemFontScale = 1,
  systemReduceMotion = false,
  capabilities = null,
  contentFontFamily = null,
} = {}) {
  const { presentationFor } = require('../services/calculations/contentPresentation');
  const { buildAppFonts, fontKeyFromPresentation } = require('../services/calculations/appFonts');

  const prefs = preferences || {};
  const adapt = adaptation || {};

  const themePreference = prefs.theme || 'auto';
  const scheme =
    themePreference === 'light' || themePreference === 'dark'
      ? themePreference
      : systemScheme === 'dark'
        ? 'dark'
        : 'light';

  const colors = scheme === 'dark' ? DARK : LIGHT;

  // The OS font scale is a statement of need in its own right and is always
  // respected; preference and adaptation apply on top of it.
  //
  // THE DEFAULT IS NOT A CHOICE, and reading it as one is what kept adapted
  // pages at 1×. Every profile is merged over `DEFAULT_PREFERENCES`, whose
  // `textSize` is 'normal' — so `prefs.textSize` is never absent, and the old
  // `preferredScale !== null` test was true for every account alive. The
  // measured adaptation was therefore discarded for everyone who had never
  // opened the size setting, however low their reading_comfort.
  //
  // 'small' STILL WINS OUTRIGHT. Someone who deliberately asked for smaller
  // text must get it — profiling must never overrule a deliberate choice, which
  // is the rule the whole design hangs on.
  //
  // Otherwise the two are lower bounds on the same reader's need, so the larger
  // applies. They are NOT multiplied: 'large' and a 1.45 profile describe one
  // person's eyesight twice, and compounding them to 1.74 would be reading the
  // same fact as two.
  const preferredScale = TEXT_SIZE_SCALE[prefs.textSize] ?? null;
  const adaptiveScale = Number.isFinite(adapt.fontScale) ? adapt.fontScale : 1;
  const requestedScale =
    preferredScale !== null && preferredScale < 1
      ? preferredScale
      : Math.max(preferredScale === null ? 1 : preferredScale, adaptiveScale);
  const fontScale = clamp(
    systemFontScale * requestedScale,
    MIN_FONT_SCALE,
    MAX_FONT_SCALE
  );

  const minTouchTarget = Math.max(
    BASE_TOUCH_TARGET,
    Number.isFinite(adapt.minTouchTarget) ? adapt.minTouchTarget : 0
  );

  const highContrast =
    prefs.contrast === 'high' || (prefs.contrast == null && adapt.contrast === 'high');

  // `null` means "follow the OS", which is the default: someone who turned
  // reduce-motion on at the system level has already answered this question.
  const reduceMotion =
    typeof prefs.reduceMotion === 'boolean'
      ? prefs.reduceMotion
      : systemReduceMotion || adapt.reduceMotion === true;

  const caps = Array.isArray(capabilities) ? capabilities : [];
  const presentationOpts = { capabilities: caps, fontScale };
  // Explicit Compte Police wins; Adapter session override next; then capabilities.
  const prefFontKey = PREFERENCE_FONT_MAP[prefs.fontFamily];
  if (prefFontKey && prefFontKey !== 'system') {
    presentationOpts.fontFamily = prefFontKey;
  } else if (contentFontFamily != null && contentFontFamily !== '') {
    presentationOpts.fontFamily = contentFontFamily;
  } else if (adapt.fontFamily && adapt.fontFamily !== 'system') {
    presentationOpts.fontFamily = adapt.fontFamily;
  }
  const presentation = presentationFor(presentationOpts);
  const fontFamily = fontKeyFromPresentation(presentation);
  const fonts = buildAppFonts(fontFamily);

  return {
    scheme,
    // The UI language. It sat in `preferences` and was read by NOTHING — the
    // Langue control in Compte wrote a value that no screen ever looked at, so
    // choosing English changed the radio button and nothing else. Surfacing it
    // here puts it where `scheme` and `fonts` already are, so a component asks
    // one object what to draw rather than reaching into preferences itself.
    language: prefs.language === 'en' ? 'en' : 'fr',
    colors,
    gradients: GRADIENTS[scheme],
    surfaces: SURFACES[scheme],
    fontScale,
    textSize: prefs.textSize || 'normal',
    // Raw Compte value (system | lisible | dyslexie) for Adapter / Compte UI.
    readingFontPreference: prefs.fontFamily || 'system',
    adaptationFontScale: Number.isFinite(adapt.fontScale) ? adapt.fontScale : null,
    minTouchTarget,
    spacing: Math.round(BASE_SPACING * clamp(fontScale, 1, 1.35)),
    highContrast,
    reduceMotion,
    profileId: adapt.profile_id || adapt.profileId || null,
    fontFamily,
    fonts,
    /** Scale a base font size by the effective factor. */
    font: (size) => Math.round(size * fontScale),
  };
}

module.exports = {
  LIGHT,
  DARK,
  READING,
  GRADIENTS,
  SURFACES,
  STATUS_TONES,
  TEXT_SIZE_SCALE,
  BASE_TOUCH_TARGET,
  BASE_SPACING,
  MIN_FONT_SCALE,
  MAX_FONT_SCALE,
  AA_TEXT,
  AA_LARGE,
  contrastRatio,
  relativeLuminance,
  deriveAdaptiveTokens,
};
