/**
 * NAVI ETHEREAL DESIGN SYSTEM
 *
 * The React Native face of the palette. The colours themselves — and the rules
 * about which pairs are legal — live in `constants/naviPalette.js`, which is
 * plain JS so that `services/__manual__/naviPalette.check.js` can assert every
 * contrast ratio under Node. Nothing here should reintroduce a literal hex:
 * a colour that is not in the palette is a colour nothing checks.
 *
 * `NaviColors` is kept as a named export because several screens already import
 * it. It is now the LIGHT palette specifically. Screens that should follow the
 * user's theme read `useNaviTheme()` from `lib/NaviAdaptationProvider` instead,
 * which returns the resolved tokens for the active scheme.
 */

import {
  DARK,
  GRADIENTS,
  LIGHT,
  STATUS_TONES,
  deriveAdaptiveTokens,
} from '@/constants/naviPalette';

export const NaviColors = LIGHT;
export const NaviColorsDark = DARK;
export const NaviStatusTones = STATUS_TONES;

export { deriveAdaptiveTokens };

export const NaviGradients = {
  // Main Ethereal Bubble / Primary Button Gradient
  etherealLinear: GRADIENTS.light.ethereal as unknown as readonly [string, string, string],
  etherealLinearLocations: GRADIENTS.light.etherealLocations,

  // Desaturated for dark surfaces — the light gradient at full chroma vibrates
  // against a dark background and is genuinely uncomfortable to look at.
  etherealLinearDark: GRADIENTS.dark.ethereal as unknown as readonly [string, string, string],

  backgroundMeshRadials: [
    { color: LIGHT.glowBlue, pos: 'top-left' },
    { color: LIGHT.glowPurple, pos: 'top-right' },
    { color: LIGHT.glowPink, pos: 'bottom-right' },
    { color: LIGHT.glowBlue, pos: 'bottom-left' },
  ],
};

/**
 * The corner-radius scale every screen should draw from instead of inventing
 * its own number. Named after the compte.js redesign, where these values were
 * chosen first and everything else in the app has been drifting since.
 */
export const NaviRadii = {
  pill: 999,  // chips, choice pills, avatars
  badge: 11,  // small gradient icon badges (~32px box)
  sm: 14,     // inputs, small controls
  md: 18,     // buttons, secondary rows/cards
  lg: 22,     // standard content cards
  xl: 26,     // hero / profile / floating cards
};

export const NaviShadows = {
  etherealOrb: {
    shadowColor: LIGHT.primary,
    shadowOpacity: 0.45,
    shadowRadius: 25,
    shadowOffset: { width: 0, height: 10 },
    elevation: 16,
  },
  cardGlass: {
    shadowColor: LIGHT.secondary,
    shadowOpacity: 0.08,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 8 },
    elevation: 4,
  },
};

/**
 * Shadows read as almost nothing on a dark surface — depth there comes from a
 * lighter surface colour and a visible border, not from a drop shadow.
 */
export const NaviShadowsDark = {
  etherealOrb: {
    shadowColor: '#000000',
    shadowOpacity: 0.5,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 8 },
    elevation: 16,
  },
  cardGlass: {
    shadowColor: '#000000',
    shadowOpacity: 0.35,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 4,
  },
};
