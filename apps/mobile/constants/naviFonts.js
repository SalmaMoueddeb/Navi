/**
 * NAVI TYPEFACES
 *
 * Two families, with different jobs, exactly as the Claude Design spec pairs
 * them:
 *
 *   Sora    — display. Screen titles, the user's name, the orb's "Navi" label.
 *             Always 600, always with negative tracking; it is the voice of the
 *             product speaking.
 *   Manrope — body. Everything the user actually reads or taps: messages,
 *             labels, buttons, captions. 400 through 800.
 *
 * WHY TWO AND NOT ONE. Sora's wide apertures make it legible at 20px+ but its
 * even stroke weight flattens at small sizes; Manrope holds its counters down
 * to 10px, which is where tab labels and eyebrows live. Using one family for
 * both jobs means one of them is done badly, and in this app the small end is
 * the one that must not fail.
 *
 * (This replaces Plus Jakarta Sans, which was adopted to match the landing
 * page. The design spec supersedes it for the app; the landing page is
 * unaffected and still loads its own.)
 *
 * RN CANNOT SYNTHESISE WEIGHTS. Unlike CSS `font-weight`, React Native needs
 * the exact font file per weight — so a style picks a family NAME here rather
 * than pairing `fontWeight: '700'` with a family that has no bold. Setting both
 * does nothing on Android and double-bolds on iOS, so styles set `fontFamily`
 * alone.
 *
 * Every family named here must also be loaded in app/_layout.js before the
 * splash screen is released, or the first paint falls back to the system font
 * and visibly re-lays-out a moment later.
 */

/** Body / UI family — Manrope. */
export const NaviFonts = {
  regular: 'Manrope_400Regular',
  medium: 'Manrope_500Medium',
  semibold: 'Manrope_600SemiBold',
  bold: 'Manrope_700Bold',
  extrabold: 'Manrope_800ExtraBold',
};

/** Display family — Sora. Headings and the few places the product signs its name. */
export const NaviDisplayFonts = {
  regular: 'Sora_400Regular',
  medium: 'Sora_500Medium',
  semibold: 'Sora_600SemiBold',
  bold: 'Sora_700Bold',
};

/** Map a numeric/string `fontWeight` to the body family that actually renders it. */
export function naviFontFamily(weight) {
  const w = String(weight || '400');
  if (w >= '800') return NaviFonts.extrabold;
  if (w >= '700') return NaviFonts.bold;
  if (w >= '600') return NaviFonts.semibold;
  if (w >= '500') return NaviFonts.medium;
  return NaviFonts.regular;
}

/** Same, for the display family. */
export function naviDisplayFamily(weight) {
  const w = String(weight || '600');
  if (w >= '700') return NaviDisplayFonts.bold;
  if (w >= '600') return NaviDisplayFonts.semibold;
  if (w >= '500') return NaviDisplayFonts.medium;
  return NaviDisplayFonts.regular;
}

/**
 * The design's type ramp, as ready-to-spread style objects.
 *
 * Sizes are the spec's own. `letterSpacing` travels with them because the
 * display sizes are set with negative tracking (-.02em to -.03em) and lose
 * their character without it — converted here from em to the points RN wants.
 *
 * These are the UNSCALED bases. Anything the user reads as prose should be
 * scaled through `tokens.font()` at the call site so the reading-size control
 * and the OS font scale both reach it; fixed chrome (tab labels, eyebrows) is
 * deliberately left unscaled so the furniture does not reflow underneath a
 * user who only wanted bigger body text.
 */
export const NaviType = {
  /** 34px — the onboarding hello. */
  displayXL: { fontFamily: NaviDisplayFonts.semibold, fontSize: 34, lineHeight: 36, letterSpacing: -1 },
  /** 27px — screen titles ("Scanner", "Which of these is easiest to read?"). */
  displayLg: { fontFamily: NaviDisplayFonts.semibold, fontSize: 27, lineHeight: 30, letterSpacing: -0.55 },
  /** 21px — the account name. */
  displayMd: { fontFamily: NaviDisplayFonts.semibold, fontSize: 21, lineHeight: 26, letterSpacing: -0.42 },
  /** 17px — the orb's "Navi" label, card titles. */
  displaySm: { fontFamily: NaviDisplayFonts.semibold, fontSize: 17, lineHeight: 22, letterSpacing: -0.17 },

  /** 15px — chat messages, the reading-size sample. The size the ramp is judged on. */
  body: { fontFamily: NaviFonts.regular, fontSize: 15, lineHeight: 22.5 },
  bodyStrong: { fontFamily: NaviFonts.bold, fontSize: 15, lineHeight: 22.5 },
  /** 13.5px — secondary copy, list rows. */
  bodySm: { fontFamily: NaviFonts.regular, fontSize: 13.5, lineHeight: 19.5 },
  /** 12.5px — chips, captions. */
  caption: { fontFamily: NaviFonts.bold, fontSize: 12.5, lineHeight: 17 },
  /** 11.5px — the line under a title. */
  captionSm: { fontFamily: NaviFonts.semibold, fontSize: 11.5, lineHeight: 16 },

  /**
   * 10px, 800, +.11em, uppercase — the eyebrow above every glass card
   * ("YOUR PROFILE, AS I UNDERSTAND IT"). The one place the design lets type go
   * this small, and it is always short, always uppercase, and always in the
   * accent purple, which clears 6.4:1.
   */
  eyebrow: {
    fontFamily: NaviFonts.extrabold,
    fontSize: 10,
    lineHeight: 14,
    letterSpacing: 1.1,
    textTransform: 'uppercase',
  },

  /** 11px — tab labels. Active steps up a weight as well as a colour, so the
   *  selected tab is not signalled by hue alone. */
  tab: { fontFamily: NaviFonts.bold, fontSize: 11, letterSpacing: 0.11 },
  tabActive: { fontFamily: NaviFonts.extrabold, fontSize: 11, letterSpacing: 0.11 },

  /** 16px, 700 — the label inside a gradient button. */
  button: { fontFamily: NaviFonts.bold, fontSize: 16 },
};

/**
 * Type ramp with profile-driven font families (body + display).
 *
 * @param {ReturnType<import('@/services/calculations/appFonts').buildAppFonts>} fonts
 */
export function buildNaviType(fonts) {
  const f = fonts || NaviFonts;
  const d = fonts
    ? {
        regular: fonts.displayRegular,
        medium: fonts.displayMedium,
        semibold: fonts.displaySemibold,
        bold: fonts.displayBold,
      }
    : NaviDisplayFonts;
  return {
    displayXL: { fontFamily: d.semibold, fontSize: 34, lineHeight: 36, letterSpacing: -1 },
    displayLg: { fontFamily: d.semibold, fontSize: 27, lineHeight: 30, letterSpacing: -0.55 },
    displayMd: { fontFamily: d.semibold, fontSize: 21, lineHeight: 26, letterSpacing: -0.42 },
    displaySm: { fontFamily: d.semibold, fontSize: 17, lineHeight: 22, letterSpacing: -0.17 },
    body: { fontFamily: f.regular, fontSize: 15, lineHeight: 22.5 },
    bodyStrong: { fontFamily: f.bold, fontSize: 15, lineHeight: 22.5 },
    bodySm: { fontFamily: f.regular, fontSize: 13.5, lineHeight: 19.5 },
    caption: { fontFamily: f.bold, fontSize: 12.5, lineHeight: 17 },
    captionSm: { fontFamily: f.semibold, fontSize: 11.5, lineHeight: 16 },
    eyebrow: {
      fontFamily: f.extrabold,
      fontSize: 10,
      lineHeight: 14,
      letterSpacing: 1.1,
      textTransform: 'uppercase',
    },
    tab: { fontFamily: f.bold, fontSize: 11, letterSpacing: 0.11 },
    tabActive: { fontFamily: f.extrabold, fontSize: 11, letterSpacing: 0.11 },
    button: { fontFamily: f.bold, fontSize: 16 },
  };
}
