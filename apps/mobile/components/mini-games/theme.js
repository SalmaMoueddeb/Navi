/**
 * NAVI — the mini-games palette.
 *
 * The games look different from the rest of the app on purpose: a soft lavender
 * world that reads as "this is a short, low-stakes thing" rather than as another
 * form to fill in. That identity lives in the surfaces and gradients below.
 *
 * WHAT IS *NOT* ALLOWED TO BE DIFFERENT is legibility. This file used to declare
 * its own `ink` and then mute it with `opacity: 0.5`, which composites to about
 * 2.7:1 — below the 4.5:1 floor — and no check could see it, because an alpha
 * is not a colour. The text tiers are explicit now, and
 * services/__manual__/naviPalette.check.js asserts every one of them against the
 * surface it actually sits on, in both schemes.
 *
 * Semantic colours (success, error, focus) are taken straight from the app
 * palette rather than redefined: an accessibility fix should never have to be
 * made twice.
 */

const { LIGHT, DARK } = require('../../constants/naviPalette');

const LIGHT_GAME = {
  scheme: 'light',

  // The gradient family that gives the games their identity. c2/c3 also carry
  // state (the timer pill, the primary button), so they are darkened to clear
  // 3:1 against `bg` — the softer originals sat at about 2.4:1.
  c1: '#cfe8ff',
  c2: '#5464B8',
  c3: '#7D52B3',
  c4: '#D97FB0',

  bg: '#d9c9ee',
  bgAlt: '#e7dcf7',
  // The tilt labyrinth's arena is deliberately dark in both schemes — it reads
  // as a night sky, and inverting it would lose the one visual joke the games have.
  space: '#241d3a',
  onSpace: '#F4F1FA',

  ink: '#2b2540',      // 9.4:1 on bg
  inkBody: '#3D3557',  // 7.3:1
  inkMuted: '#554A75', // 5.2:1

  surface: 'rgba(255,255,255,0.72)',
  border: '#6F5F98',  // 3.6:1 on bg — a card edge you can actually see

  // Game state colours. Named rather than inlined at the call sites, because
  // "off the path" is a concept the games share and it was previously three
  // different pinks in three files.
  //
  // Every one of these is the REDUNDANT channel: off-path is also announced in
  // the footer text, and a right/wrong answer also carries an icon. Colour
  // alone would tell a deuteranopic player nothing.
  offTrack: '#C4365A',
  offTrackSoft: '#E39FB0',
  trackShadow: '#5a46a0',
  correctFill: '#CDEED9',
  correctBorder: '#2E7D52',
  wrongFill: '#F6CDD6',
  wrongBorder: '#B03050',

  success: LIGHT.success,
  error: LIGHT.error,
  focusRing: LIGHT.focusRing,
};

const DARK_GAME = {
  scheme: 'dark',

  // Desaturated to match: these accents sit on a dark surface, where the light
  // scheme's chroma vibrates.
  c1: '#7FA8CC',
  c2: '#8B9AD8',
  c3: '#A98FD0',
  c4: '#D49FBE',

  bg: '#171326',
  bgAlt: '#1F1930',
  space: '#100C1C',
  onSpace: '#EDEAF5',

  ink: '#F2EFF8',      // light-on-dark: the tiers invert
  inkBody: '#D3CDE2',
  inkMuted: '#A79FBC',

  surface: 'rgba(255,255,255,0.07)',
  border: '#6A5F86',

  // The fills invert: on a dark surface a pale wash reads as the highlight, so
  // the tinted panel becomes a dark tint and the border carries the meaning.
  offTrack: '#FF8A9B',
  offTrackSoft: '#B4677A',
  trackShadow: '#000000',
  correctFill: '#1E3A2C',
  correctBorder: '#5EDCA0',
  wrongFill: '#3D2028',
  wrongBorder: '#FF8A9B',

  success: DARK.success,
  error: DARK.error,
  focusRing: DARK.focusRing,
};

function gameTheme(scheme) {
  return scheme === 'dark' ? DARK_GAME : LIGHT_GAME;
}

function gameGradients(scheme) {
  const c = gameTheme(scheme);
  return {
    screenBg: [c.bgAlt, c.bg],
    timerPill: [c.c2, c.c3],
    primaryButton: [c.c2, c.c3],
  };
}

// Transitional light-scheme exports, for modules that read the palette outside a
// React tree (the check script) and for any call site not yet converted to
// useGameTheme().
const COLORS = LIGHT_GAME;
const GRADIENTS = gameGradients('light');

module.exports = {
  gameTheme,
  gameGradients,
  LIGHT_GAME,
  DARK_GAME,
  COLORS,
  GRADIENTS,
};
