/**
 * NAVI — native font tokens for the whole app (body + display).
 *
 * Maps logical weights to expo-font family names. Accessible stacks only ship
 * Regular + Bold; semibold/extrabold map to Bold.
 */

const SYSTEM_BODY = {
  regular: 'Manrope_400Regular',
  medium: 'Manrope_500Medium',
  semibold: 'Manrope_600SemiBold',
  bold: 'Manrope_700Bold',
  extrabold: 'Manrope_800ExtraBold',
};

const SYSTEM_DISPLAY = {
  regular: 'Sora_400Regular',
  medium: 'Sora_500Medium',
  semibold: 'Sora_600SemiBold',
  bold: 'Sora_700Bold',
};

const ACCESSIBLE_NATIVE = {
  dyslexia: {
    regular: 'OpenDyslexic_Regular',
    bold: 'OpenDyslexic_Bold',
  },
  atkinson: {
    regular: 'AtkinsonHyperlegible_Regular',
    bold: 'AtkinsonHyperlegible_Bold',
  },
};

const VALID_KEYS = new Set(['system', 'dyslexia', 'atkinson']);

function normalizeFontKey(fontKey) {
  const key = String(fontKey || 'system').trim().toLowerCase();
  return VALID_KEYS.has(key) ? key : 'system';
}

/**
 * @param {'system'|'dyslexia'|'atkinson'} fontKey
 */
function buildAppFonts(fontKey = 'system') {
  const key = normalizeFontKey(fontKey);
  if (key === 'system') {
    return {
      ...SYSTEM_BODY,
      displayRegular: SYSTEM_DISPLAY.regular,
      displayMedium: SYSTEM_DISPLAY.medium,
      displaySemibold: SYSTEM_DISPLAY.semibold,
      displayBold: SYSTEM_DISPLAY.bold,
    };
  }

  const stack = ACCESSIBLE_NATIVE[key] || ACCESSIBLE_NATIVE.dyslexia;
  const reg = stack.regular;
  const bold = stack.bold;
  return {
    regular: reg,
    medium: reg,
    semibold: bold,
    bold,
    extrabold: bold,
    displayRegular: reg,
    displayMedium: reg,
    displaySemibold: bold,
    displayBold: bold,
  };
}

function fontKeyFromPresentation(presentation) {
  const key = presentation?.fontFamily;
  return normalizeFontKey(key);
}

module.exports = {
  buildAppFonts,
  fontKeyFromPresentation,
  normalizeFontKey,
  SYSTEM_BODY,
  SYSTEM_DISPLAY,
};
