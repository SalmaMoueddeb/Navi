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
  c1: '#C0C1FF',
  c2: '#4648D4',
  c3: '#494BD6',
  c4: '#B993FF',

  // The glass redesign lightened the whole world: the panels are now
  // translucent white, so the page behind them has to be pale or the frosting
  // reads as grey. Every ink tier gained contrast in the move.
  bg: '#E7E1FB',
  bgAlt: '#F3F0FD',
  // The tilt labyrinth's arena is deliberately dark in both schemes — it reads
  // as a night sky, and inverting it would lose the one visual joke the games have.
  space: '#241d3a',
  onSpace: '#F4F1FA',

  ink: '#181445',      // 13.9:1 on bg
  inkBody: '#464554',  // 7.5:1
  inkMuted: '#55536A', // 5.6:1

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

  // The glass vocabulary. These are the only place a translucent white is
  // allowed to be spelled out: an inline `rgba(255,255,255,0.7)` is a surface
  // no check can find, and the whole point of the tiers below is that the ink
  // above was contrast-checked against the page colour these frost over.
  glass: 'rgba(255,255,255,0.72)',
  glassDense: 'rgba(255,255,255,0.86)',
  glassSoft: 'rgba(255,255,255,0.55)',
  glassBorder: 'rgba(255,255,255,0.55)',
  // Tinted chips: the timer pill and the Skip button.
  pillBg: 'rgba(70,72,212,0.10)',
  skipBg: 'rgba(227,223,255,0.60)',
  // The two blurred blobs drifting behind every screen.
  orbA: 'rgba(96,99,238,0.22)',
  orbB: 'rgba(109,254,156,0.18)',
  // The "1 min" badge on the welcome screen. `onAccent` is the only text that
  // ever sits on `accent`, and is checked against it like any other pair.
  accent: '#6DFE9C',
  onAccent: '#00532A',

  // The visual challenge's three shape colours, in two tiers.
  //
  // `fill` paints the shapes themselves — graphical objects with a white
  // outline, so they answer to the 3:1 bar. `text` is used when the SAME colour
  // names a shape inside the sentence ("le carré rouge"), which is small text
  // on a near-white card and answers to 4.5:1. The mockup uses one value for
  // both; its green managed 3.20:1 as text and its red 4.37:1, so the text tier
  // is a darker sibling of each — same hue, same "that word means that shape"
  // link, enough luminance to actually read.
  shapes: {
    blue: { fill: '#4648D4', text: '#4648D4' },
    red: { fill: '#C6495E', text: '#A32F45' },
    green: { fill: '#2F9E5C', text: '#1F6B3C' },
  },

  success: LIGHT.success,
  warning: LIGHT.warning,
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

  // Glass inverts rather than dims. A translucent WHITE panel on a dark page
  // is a grey smear that swallows the ink above it, so the frosting here is a
  // translucent light-on-dark wash and the border does the edge-finding that
  // the white rim does in the light scheme.
  glass: 'rgba(255,255,255,0.09)',
  glassDense: 'rgba(255,255,255,0.14)',
  glassSoft: 'rgba(255,255,255,0.06)',
  glassBorder: 'rgba(255,255,255,0.18)',
  pillBg: 'rgba(139,154,216,0.18)',
  skipBg: 'rgba(255,255,255,0.10)',
  orbA: 'rgba(139,154,216,0.20)',
  orbB: 'rgba(94,220,160,0.14)',
  // Desaturated: the light scheme's mint glows on a dark page, and its dark
  // green text would vanish, so the pair swaps to a deep chip with mint text.
  accent: '#123D2A',
  onAccent: '#7FE9AE',

  // The light scheme's shape colours are all mid-to-dark, which is right on a
  // white card and invisible on a dark one, so both tiers lighten. The hues
  // survive the move because the sentence has to keep naming them: "bleu",
  // "rouge", "vert" are the words on screen either way.
  shapes: {
    blue: { fill: '#8B9AD8', text: '#A9AEFF' },
    red: { fill: '#E0596F', text: '#FF9DAC' },
    green: { fill: '#3FBF75', text: '#7FE9AE' },
  },

  success: DARK.success,
  warning: DARK.warning,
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
    // The water in the balance game's glass, top-of-surface to bottom.
    water: [c.c3, c.c2],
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
