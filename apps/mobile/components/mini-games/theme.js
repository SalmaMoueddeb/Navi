/**
 * NAVI — the mini-games palette.
 *
 * THE GAMES USED TO BE THEIR OWN WORLD: a separate lavender ground, a separate
 * indigo gradient family, a separate glass vocabulary. The intent was "this is
 * a short, low-stakes thing rather than another form to fill in" — but the
 * games are the FIRST thing a new user meets, before the auth screen, and
 * arriving into a different product and then being moved into the real one is
 * not a softer landing. It is two first impressions.
 *
 * So this now reads from the app's own palette. Same ambient ground, same
 * blue→violet→pink brand ramp, same glass tiers, same ink. What still differs
 * is only what the games actually need and the app has no word for: the dark
 * arena, the off-track and right/wrong states, the three shape colours.
 *
 * WHAT THAT COST, AND WHY IT IS CHECKED. Moving the ground from `#E7E1FB` to
 * the app's `#F3E8FE` changes every contrast ratio in this file, and the dark
 * scheme's `border` fell to 2.96:1 against the app's lighter dark ground — just
 * under the 3:1 bar for a UI edge. Every value below was recomputed against
 * `services/__manual__/naviPalette.check.js` before it was written, not after.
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

const { LIGHT, DARK, SURFACES } = require('../../constants/naviPalette');

const LIGHT_GAME = {
  scheme: 'light',

  // THE APP'S BRAND RAMP, not a private indigo one. These are the same four
  // stops the orb, the tab bar and every gradient button are built from:
  // #1877F2 → #702DED → #CC94E7, with the pale blue that opens the orb's
  // gradient as c1. c2/c3 also carry state (the timer pill, the primary
  // button), and both clear 3:1 on `bg` — 3.59:1 and 5.41:1.
  c1: '#73B2E9',
  c2: '#1877F2',
  c3: '#702DED',
  c4: '#CC94E7',

  // The app's ambient ground, exactly: `bg` is `LIGHT.background`, `bgAlt` the
  // first stop of `SURFACES.light.ambient`. The games and every other screen
  // now sit on the same lavender.
  bg: '#F3E8FE',
  bgAlt: '#E8F0FE',
  // The ground's third stop, so `screenBg` below is the app's ambient ramp in
  // full rather than two thirds of it. Checked like the others: the weakest ink
  // tier reads 4.59:1 on it.
  bgWarm: '#FCE8F5',
  // The tilt labyrinth's arena is deliberately dark in both schemes — it reads
  // as a night sky, and inverting it would lose the one visual joke the games have.
  space: '#241d3a',
  onSpace: '#F4F1FA',

  // The app's own text tiers, so a label reads identically in a game and in
  // Compte. 14.69:1 / 5.12:1 / 4.54:1 on `bg`.
  ink: LIGHT.textPrimary,
  inkBody: LIGHT.textSecondary,
  inkMuted: LIGHT.textMuted,

  surface: SURFACES.light.glass,
  border: '#6F5F98',  // 4.72:1 on bg — a card edge you can actually see

  // Game state colours. Named rather than inlined at the call sites, because
  // "off the path" is a concept the games share and it was previously three
  // different pinks in three files.
  //
  // Every one of these is the REDUNDANT channel: off-path is also announced in
  // the footer text, and a right/wrong answer also carries an icon. Colour
  // alone would tell a deuteranopic player nothing.
  // Taken from the app's semantics now rather than invented here: the fills are
  // the same tints the voice-status chips use, and the borders are the app's
  // own success/error. "Wrong" should be the colour "wrong" is everywhere else.
  offTrack: LIGHT.error,
  offTrackSoft: '#E39FB0',
  trackShadow: '#5a46a0',
  correctFill: LIGHT.speakingBg,
  correctBorder: LIGHT.success,
  wrongFill: LIGHT.listeningBg,
  wrongBorder: LIGHT.error,

  // The glass vocabulary. These are the only place a translucent white is
  // allowed to be spelled out: an inline `rgba(255,255,255,0.7)` is a surface
  // no check can find, and the whole point of the tiers below is that the ink
  // above was contrast-checked against the page colour these frost over.
  glass: SURFACES.light.glass,
  glassDense: SURFACES.light.glassStrong,
  glassSoft: SURFACES.light.glassSoft,
  glassBorder: SURFACES.light.glassBorder,

  // THE PLAY SURFACES — thinner than any tier the app has.
  //
  // The app's lightest glass is 0.58 white, which is right for a card holding a
  // paragraph and wrong for the arenas: those are big rectangles covering most
  // of the screen, and at 0.58 they read as solid white panels that hide the
  // ambient ground and the drifting glows behind them entirely. The whole point
  // of putting the games on the app's background was to see it.
  //
  // SAFE FOR CONTRAST, and not by luck. Every ink tier in this file was checked
  // against `bg` — the ground's DARKEST stop — and glass only ever lightens
  // what is behind it. Thinning the glass moves the surface toward `bg`, i.e.
  // toward the value the checks already assert against, so it cannot take a
  // pair below its measured ratio. Alpha 0 would be the checked baseline.
  veil: 'rgba(255, 255, 255, 0.30)',
  veilBorder: 'rgba(255, 255, 255, 0.55)',
  // Tinted chips: the timer pill and the Skip button.
  pillBg: 'rgba(24, 119, 242, 0.10)',
  skipBg: SURFACES.light.glassSoft,

  // ── THE BALANCE GAME'S CUP, AS THE ORB'S MATERIAL ──────────────────────────
  //
  // The cup used to be the same neutral white glass as every card: a translucent
  // white body inside a translucent white rim. Which was consistent with the
  // panels around it and wrong for the one object on screen that is meant to be
  // Navi — the water inside it is the orb's own gradient, and a colourless glass
  // around it made the liquid look like it had been poured into someone else's
  // cup.
  //
  // These are the orb's stops, in the orb's order. `cupRim` is the mid stop
  // solid rather than washed out: a 3px edge at 0.42 alpha measures 1.95:1 on
  // this ground, and the solid violet is 5.41:1. `cupBody` is the empty air
  // above the waterline, so it stays a wash — pale violet at the top falling
  // through the orb's violet into its blue, which is what makes the glass look
  // lit from the same source as the liquid rather than painted over it.
  cupRim: '#702DED',
  cupBase: 'rgba(204, 148, 231, 0.14)',
  cupBody: ['rgba(204, 148, 231, 0.32)', 'rgba(112, 45, 237, 0.16)', 'rgba(24, 119, 242, 0.10)'],
  // The orb's specular, run down the glass instead of pooled in one ellipse:
  // the highlight on a tall curved surface is a streak, not a dot. Its alpha is
  // the orb's `rimLight`, which is the value that makes the sphere look wet.
  sheen: 'rgba(255, 255, 255, 0.55)',
  sheenFade: 'rgba(255, 255, 255, 0)',
  // The orb's own `castShadow`, so the cup is grounded the way the orb is.
  cupShadow: '#702DED',
  // The two blurred blobs drifting behind every screen — the same glows
  // `NaviScreenBackground` orbits around the rest of the app.
  orbA: LIGHT.glowPurple,
  orbB: LIGHT.glowBlue,
  // The "1 min" badge on the welcome screen. `onAccent` is the only text that
  // ever sits on `accent`, and is checked against it like any other pair. It
  // was a mint chip from nowhere in the palette; it is the brand violet now,
  // with white on it at 6.39:1.
  accent: LIGHT.accent,
  onAccent: '#FFFFFF',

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
    // Blue is the app's blue now — the fill is `secondary`, the text tier
    // `primary`, which is that same blue already darkened for text elsewhere.
    blue: { fill: '#1877F2', text: '#0B5FCC' },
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

  // The app's dark brand family: `secondary` and `primary` carry the gradient,
  // desaturated the same way the app desaturates them, because the light
  // scheme's chroma vibrates on a dark surface. 5.46:1 and 5.28:1 on `bg`.
  c1: '#93C5FD',
  c2: '#5B8CFF',
  c3: '#8B7CFF',
  c4: '#C4B5FD',

  // The app's dark ambient ground, middle and first stop.
  bg: '#181A27',
  bgAlt: '#12131A',
  bgWarm: '#1E1826', // 5.40:1 for the weakest ink tier
  space: '#100C1C',
  onSpace: '#EDEAF5',

  ink: DARK.textPrimary,      // light-on-dark: the tiers invert
  inkBody: DARK.textSecondary,
  inkMuted: DARK.textMuted,

  surface: SURFACES.dark.glass,
  // WAS `#6A5F86`, which measured 2.96:1 against the app's dark ground — just
  // under the 3:1 a UI edge needs. Lightened until it cleared: 4.24:1.
  border: '#8078A6',

  // The fills invert: on a dark surface a pale wash reads as the highlight, so
  // the tinted panel becomes a dark tint and the border carries the meaning.
  offTrack: DARK.error,
  offTrackSoft: '#B4677A',
  trackShadow: '#000000',
  correctFill: DARK.speakingBg,
  correctBorder: DARK.success,
  wrongFill: DARK.listeningBg,
  wrongBorder: DARK.error,

  // Glass inverts rather than dims. A translucent WHITE panel on a dark page
  // is a grey smear that swallows the ink above it, so the frosting here is a
  // translucent light-on-dark wash and the border does the edge-finding that
  // the white rim does in the light scheme.
  glass: SURFACES.dark.glass,
  glassDense: SURFACES.dark.glassStrong,
  glassSoft: SURFACES.dark.glassSoft,
  glassBorder: SURFACES.dark.glassBorder,

  // The same thinning, on the dark scheme's much smaller numbers — a dark
  // panel's glass is a 0.05–0.12 light wash, so the arena's is 0.04 and the
  // border does the edge-finding, exactly as it does for the other tiers.
  veil: 'rgba(255, 255, 255, 0.04)',
  veilBorder: 'rgba(255, 255, 255, 0.11)',
  pillBg: 'rgba(91, 140, 255, 0.18)',
  skipBg: 'rgba(255, 255, 255, 0.10)',

  // The cup in the dark scheme's brand family — c4 → c3 → c2, exactly as above.
  // The washes are weaker and the sheen much weaker: the same alphas that read
  // as "glass" over a pale ground read as a grey film over a dark one.
  cupRim: '#8B7CFF',
  cupBase: 'rgba(139, 124, 255, 0.10)',
  cupBody: ['rgba(196, 181, 253, 0.22)', 'rgba(139, 124, 255, 0.13)', 'rgba(91, 140, 255, 0.09)'],
  sheen: 'rgba(255, 255, 255, 0.26)',
  sheenFade: 'rgba(255, 255, 255, 0)',
  cupShadow: '#000000',
  orbA: DARK.glowPurple,
  orbB: DARK.glowBlue,
  // The badge keeps the app's dark `accent` (its teal) as the chip, with a deep
  // ink on it — 9.50:1. The light scheme puts white on violet; both are the
  // app's own accent for their scheme rather than a colour only the games know.
  accent: DARK.accent,
  onAccent: '#04322A',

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
    // The app's ambient ground, all three stops. `NaviScreenBackground` paints
    // every other screen with exactly this ramp; the games no longer stop two
    // thirds of the way through it.
    screenBg: [c.bgAlt, c.bg, c.bgWarm],
    timerPill: [c.c2, c.c3],
    primaryButton: [c.c2, c.c3],
    // The water in the balance game's glass, top-of-surface to bottom.
    //
    // THIS IS THE ORB'S OWN RAMP. The sphere is
    // `#fff 0% → #cc94e7 22% → #702ded 55% → #1877f2 100%`, and the liquid is
    // that gradient with the white dropped and the remaining three stops
    // renormalised onto 0…1 — (0.22, 0.55, 1) rescaled by (x-0.22)/0.78. So the
    // water is lit by the same violet the orb is lit by and settles into the
    // same blue at the bottom of the glass.
    //
    // The white core does NOT come with it. It is the orb's light origin, and
    // at the top of a liquid it would read as the surface being empty rather
    // than as a highlight — the one stop that means something different here.
    water: [c.c4, c.c3, c.c2],
    waterLocations: [0, 0.42, 1],
    // The glass around it, from the same three stops — see `cupBody` above.
    cupBody: c.cupBody,
    cupSheen: [c.sheen, c.sheenFade],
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
