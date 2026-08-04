/**
 * NAVI TYPEFACE
 *
 * Plus Jakarta Sans — the same family the landing page loads via Google
 * Fonts. RN cannot fake weights out of a single family the way CSS
 * `font-weight` does: each weight here is its own font file, so a screen has
 * to pick the right family name rather than pairing a `fontWeight` number
 * with the default system font.
 */

export const NaviFonts = {
  regular: 'PlusJakartaSans_400Regular',
  medium: 'PlusJakartaSans_500Medium',
  semibold: 'PlusJakartaSans_600SemiBold',
  bold: 'PlusJakartaSans_700Bold',
};

/** Map a numeric/string `fontWeight` to the loaded family that actually renders it. */
export function naviFontFamily(weight) {
  const w = String(weight || '400');
  if (w >= '700') return NaviFonts.bold;
  if (w >= '600') return NaviFonts.semibold;
  if (w >= '500') return NaviFonts.medium;
  return NaviFonts.regular;
}
