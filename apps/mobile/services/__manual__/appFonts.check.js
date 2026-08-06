/**
 * NAVI — app-wide native font mapping from profile font key.
 *
 * Run: node services/__manual__/appFonts.check.js
 */

const assert = require('assert');
const {
  buildAppFonts,
  fontKeyFromPresentation,
  normalizeFontKey,
} = require('../calculations/appFonts');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

check('system keeps Manrope + Sora', () => {
  const f = buildAppFonts('system');
  assert.strictEqual(f.regular, 'Manrope_400Regular');
  assert.strictEqual(f.displaySemibold, 'Sora_600SemiBold');
});

check('dyslexia maps body and display to OpenDyslexic', () => {
  const f = buildAppFonts('dyslexia');
  assert.strictEqual(f.regular, 'OpenDyslexic_Regular');
  assert.strictEqual(f.bold, 'OpenDyslexic_Bold');
  assert.strictEqual(f.displayBold, 'OpenDyslexic_Bold');
  assert.strictEqual(f.displayRegular, 'OpenDyslexic_Regular');
});

check('atkinson uses Atkinson Hyperlegible files', () => {
  const f = buildAppFonts('atkinson');
  assert.ok(f.regular.includes('Atkinson'));
  assert.ok(f.bold.includes('Atkinson'));
});

check('unknown key falls back to system', () => {
  const f = buildAppFonts('wat');
  assert.strictEqual(f.regular, 'Manrope_400Regular');
});

check('fontKeyFromPresentation reads presentation.fontFamily', () => {
  assert.strictEqual(fontKeyFromPresentation({ fontFamily: 'dyslexia' }), 'dyslexia');
  assert.strictEqual(normalizeFontKey('DYSLEXIA'), 'dyslexia');
});

console.log(`\n${checks} checks passed.`);
