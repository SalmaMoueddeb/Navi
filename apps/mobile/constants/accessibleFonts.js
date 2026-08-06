/**
 * Accessible reading fonts — native (expo-font) and WebView CSS family names.
 */

export const ACCESSIBLE_FONTS = {
  system: null,
  dyslexia: 'OpenDyslexic_Regular',
  atkinson: 'AtkinsonHyperlegible_Regular',
};

export const FONT_STACKS = {
  system: 'inherit',
  dyslexia: '"OpenDyslexic", "Comic Sans MS", Arial, sans-serif',
  atkinson: '"Atkinson Hyperlegible", Arial, sans-serif',
};

export const FONT_LABELS = {
  system: 'Système',
  dyslexia: 'OpenDyslexic',
  atkinson: 'Atkinson',
};

export function resolveNativeFontFamily(fontKey) {
  return ACCESSIBLE_FONTS[fontKey] || null;
}

export function resolveWebFontStack(fontKey) {
  return FONT_STACKS[fontKey] || FONT_STACKS.system;
}
