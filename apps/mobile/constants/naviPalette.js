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

  // ADAPTA. Lavender-violet rather than the old landing blue: the two designs
  // this app follows are one family in two schemes, and blue in the light one
  // against violet in the dark one read as two different products.
  //
  // Every value below is asserted by `naviPalette.check.js`; the ratios in the
  // comments are what it measured, not what was hoped for.
  primary: '#5B3DF5',      // 6.12:1 under white text
  secondary: '#7C5CFF',    // the hero violet — UI bar (3:1) only, never text
  accent: '#5B8CFF',       // the companion blue from the mockup

  background: '#FFFFFF',
  surface: '#FFFFFF',
  surfaceAlt: '#F4F1FE',   // the lavender wash behind cards
  cardBorder: '#8B87A0',   // 3.2:1 on surface — violet-leaning neutral

  textPrimary: '#14121F',  // 18.5:1 — near-black with a violet cast, not pure #000
  textSecondary: '#514C66', // 8.2:1
  textMuted: '#635D7A',    // 6.2:1
  textOnPrimary: '#FFFFFF',

  // Deliberately dark enough to be read as text, not just seen as a tint.
  success: '#0F7A4A',
  error: '#C0243C',
  warning: '#8A5A00',
  info: '#5B3DF5',

  focusRing: '#7C5CFF',    // only ever drawn as an outline, not as text
  overlay: 'rgba(20, 18, 31, 0.45)',

  // Star ratings. The conventional #FFB800 gold is 1.73:1 on white — a shape
  // you can see but a value you cannot read, and ratings are read. Darkened to
  // 3.59:1, which clears the UI bar while still reading as gold.
  rating: '#B57C00',

  glowPurple: 'rgba(124, 92, 255, 0.28)',
  glowBlue: 'rgba(91, 140, 255, 0.20)',
  glowPink: 'rgba(255, 139, 107, 0.22)',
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

  // On a dark surface the conventional gold needs no help: 9.9:1.
  rating: '#FFB800',

  glowPurple: 'rgba(139, 124, 255, 0.28)',
  glowBlue: 'rgba(91, 140, 255, 0.20)',
  glowPink: 'rgba(255, 139, 107, 0.22)',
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

  /** When the profile asks for high contrast, paper gives way to plain black on white. */
  highContrast: {
    paper: '#FFFFFF',
    ink: '#000000',
    link: '#0000EE',
    accent: '#000000',
    onAccent: '#FFFFFF',
    focusTint: '#FFFF00',
  },
};

const GRADIENTS = {
  light: {
    // Adapta's lavender wash, top-left to bottom-right.
    ethereal: ['#EDE7FF', '#C9B6FF', '#7C5CFF'],
    etherealLocations: [0.0, 0.45, 1.0],
  },
  dark: {
    // The mockup's orb: violet through blue into the deep violet. Desaturated
    // against the dark surface — the light gradient at full chroma vibrates
    // and is genuinely uncomfortable to look at.
    ethereal: ['#8B7CFF', '#6558E0', '#3C3470'],
    etherealLocations: [0.0, 0.45, 1.0],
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
} = {}) {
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
  // respected; preference and adaptation multiply on top of it.
  const preferredScale = TEXT_SIZE_SCALE[prefs.textSize] ?? null;
  const adaptiveScale = Number.isFinite(adapt.fontScale) ? adapt.fontScale : 1;
  const fontScale = clamp(
    systemFontScale * (preferredScale !== null ? preferredScale : adaptiveScale),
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

  return {
    scheme,
    colors,
    gradients: GRADIENTS[scheme],
    fontScale,
    minTouchTarget,
    spacing: Math.round(BASE_SPACING * clamp(fontScale, 1, 1.35)),
    highContrast,
    reduceMotion,
    profileId: adapt.profile_id || adapt.profileId || null,
    /** Scale a base font size by the effective factor. */
    font: (size) => Math.round(size * fontScale),
  };
}

module.exports = {
  LIGHT,
  DARK,
  READING,
  GRADIENTS,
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
