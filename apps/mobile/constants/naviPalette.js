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
  primary: '#0B5FCC',      // 5.96:1 with white text — landing blue, contrast-calibrated
  secondary: '#1877F2',    // the exact landing blue
  accent: '#702DED',       // the exact landing purple

  background: '#FFFFFF',   // landing's page background
  surface: '#FFFFFF',
  surfaceAlt: '#F7F9FF',
  cardBorder: '#8B8B8B',   // 3.4:1 on surface — neutral grey, not the old blue-slate tint

  textPrimary: '#000000',  // landing's heading black — 21:1
  textSecondary: '#575757', // 7.2:1 — neutral grey, landing's rgba(0,0,0,.55) look at an AA-safe depth
  textMuted: '#6D6D6D',    // 5.2:1 — neutral grey, landing's rgba(0,0,0,.4-.5) look at an AA-safe depth
  textOnPrimary: '#FFFFFF',

  // Deliberately dark enough to be read as text, not just seen as a tint.
  success: '#0F7A4A',
  error: '#C0243C',
  warning: '#8A5A00',
  info: '#0B5FCC',

  focusRing: '#1877F2',    // the exact landing blue — only ever drawn as an outline, not text
  overlay: 'rgba(0, 0, 0, 0.45)',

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

  // Same landing blue/purple identity as LIGHT, kept blue-forward — light-on-dark
  // means the roles invert and the accent carries the text weight.
  primary: '#93C5FD',
  secondary: '#C4B5FD',
  accent: '#E9D5FF',

  background: '#12131A',   // lifted off pure black — #000 against light text is a glare source
  surface: '#1C1E27',
  surfaceAlt: '#252834',
  cardBorder: '#616A82',   // 3.1:1 on surface

  textPrimary: '#F2F4F8',  // 16.8:1
  textSecondary: '#C2C8D4', // 11.0:1
  textMuted: '#98A0B0',    // 7.1:1
  textOnPrimary: '#12131A',

  success: '#5EDCA0',
  error: '#FF8A9B',
  warning: '#F0C05A',
  info: '#93C5FD',

  focusRing: '#93C5FD',
  overlay: 'rgba(0, 0, 0, 0.6)',

  glowPurple: 'rgba(196, 181, 253, 0.20)',
  glowBlue: 'rgba(147, 197, 253, 0.16)',
  glowPink: 'rgba(233, 213, 255, 0.16)',

  rating: '#F0C05A', // same value as `warning` — already 4.5:1+ on this background

  listeningBg: '#3A1E22', // error on this: 6.74:1
  speakingBg: '#1B3327',  // success on this: 7.89:1
};

const GRADIENTS = {
  light: {
    ethereal: ['#CC94E7', '#702DED', '#1877F2'],
    etherealLocations: [0.0, 0.45, 1.0],
  },
  dark: {
    // Desaturated: the light gradient at full chroma vibrates against a dark
    // surface and is genuinely uncomfortable to look at.
    ethereal: ['#8B6BA8', '#5B4494', '#2F5A96'],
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
