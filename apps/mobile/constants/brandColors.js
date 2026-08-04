/**
 * NAVI — third-party brand marks.
 *
 * WHY THESE ARE NOT PALETTE COLOURS. YouTube's red is not a Navi colour; it is
 * part of how YouTube's logo is recognised, in the same way the glyph shape is.
 * Recolouring it for dark mode or for high contrast would not adapt the icon, it
 * would make it a different company's icon. They are also never used as text or
 * as a background behind text, so the contrast rules `naviPalette.check.js`
 * enforces do not apply — running them through it would fail honest values and
 * teach people to add exemptions.
 *
 * WHY THEY LIVE HERE ANYWAY. `themeCoverage.check.js` is right that a colour
 * literal loose in a screen is a bug waiting to happen. One named file keeps the
 * rule absolute everywhere else: if you are naming a colour and you are not in
 * the palette or in here, you are wrong.
 *
 * Registered in `themeCoverage.check.js`'s PALETTE_FILES. Do not add anything
 * here that describes Navi rather than someone else's brand.
 */

export const BRAND_COLORS = {
  youtube: '#FF0000',
  facebook: '#1877F2',
  twitter: '#1DA1F2',
  instagram: '#E4405F',
  wikipedia: '#000000',
  amazon: '#FF9900',
  boulanger: '#E30613',
  github: '#181717',
  reddit: '#FF4500',
};

export default BRAND_COLORS;
