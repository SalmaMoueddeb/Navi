/**
 * @font-face blocks for injected WebView adaptation (data URIs optional).
 * Falls back to named stacks when no embedded font data is provided.
 */

const { FONT_STACKS } = require('../../constants/accessibleFonts');

function buildFontFaceBlock(fontKey, embeddedCss = '') {
  const stack = FONT_STACKS[fontKey] || FONT_STACKS.system;
  if (!embeddedCss) {
    return { stack, css: '' };
  }
  return {
    stack,
    css: embeddedCss,
  };
}

module.exports = {
  buildFontFaceBlock,
};
