/**
 * NAVI — the reading font has to reach the PAGE, not just the app.
 *
 * WHY THIS FILE EXISTS. Pressing "Police" in the adapter toolbar changed
 * `font-family` in the injected CSS, and the page looked identical every time.
 * The cause is that `expo-font` registers OpenDyslexic and Atkinson with React
 * Native's text engine, while a WebView renders with the platform's web engine
 * and resolves `font-family` against fonts installed on the DEVICE. Neither is
 * one. "Comic Sans MS" — the next entry in the fallback stack — does not exist
 * on Android either, so every choice rendered as Arial.
 *
 * The fix embeds the woff2 as a data: URI in an @font-face. What this file
 * guards is the part that can silently regress: that the generated data module
 * is present and non-empty, that the rule names the family the CSS asks for,
 * and that the injected script is valid.
 *
 * Run: node services/__manual__/accessibleFontData.check.js
 */

const assert = require('assert');
const vm = require('vm');

const { FONT_STACKS } = require('../../constants/accessibleFonts');
const { FONT_DATA, fontFaceRule } = require('../../constants/accessibleFontData');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

console.log('accessibleFontData');

// --- the payload ------------------------------------------------------------

check('both reading fonts are embedded and non-trivial', () => {
  for (const key of ['dyslexia', 'atkinson']) {
    const font = FONT_DATA[key];
    assert.ok(font, `${key} missing — run node scripts/generate-font-data.js`);
    assert.ok(font.family, `${key} has no family name`);
    // A truncated or placeholder payload would still "look generated".
    assert.ok(
      font.base64.length > 8000,
      `${key} payload is only ${font.base64.length} chars — that is not a font`
    );
    assert.ok(/^[A-Za-z0-9+/]+=*$/.test(font.base64), `${key} is not clean base64`);
  }
});

check('the embedded family is the one the CSS actually asks for', () => {
  // THE REGRESSION THAT WOULD BE INVISIBLE. Rename the family in one file and
  // the page embeds a font nothing references — silently back to Arial.
  for (const key of ['dyslexia', 'atkinson']) {
    assert.ok(
      FONT_STACKS[key].includes(`"${FONT_DATA[key].family}"`),
      `${key}: FONT_STACKS asks for ${FONT_STACKS[key]} but the data provides ` +
        `"${FONT_DATA[key].family}"`
    );
  }
});

check('the stack names the embedded font FIRST', () => {
  // Behind a system font, the embedded one would never be reached.
  for (const key of ['dyslexia', 'atkinson']) {
    assert.ok(
      FONT_STACKS[key].trim().startsWith(`"${FONT_DATA[key].family}"`),
      `${key}: ${FONT_STACKS[key]}`
    );
  }
});

// --- the rule ---------------------------------------------------------------

check('the rule is a data: URI, never a network URL', () => {
  // Third-party CSP blocks external fonts; a URL here would fail silently on
  // exactly the sites this feature exists for.
  const rule = fontFaceRule('dyslexia');
  assert.ok(rule.includes('src:url(data:font/woff2;base64,'), rule.slice(0, 120));
  assert.ok(!/https?:\/\//.test(rule), 'no remote reference may appear');
});

check('the rule declares the family and the format', () => {
  const rule = fontFaceRule('atkinson');
  assert.ok(rule.includes("font-family:'Atkinson Hyperlegible'"));
  assert.ok(rule.includes("format('woff2')"));
});

check('system and unknown keys embed nothing', () => {
  assert.strictEqual(fontFaceRule('system'), '');
  assert.strictEqual(fontFaceRule('nonsense'), '');
  assert.strictEqual(fontFaceRule(undefined), '');
});

// --- what gets injected -----------------------------------------------------

// Loaded through a vm sandbox, the same way `pageAdaptation.check.js` does it:
// the module is ESM with a Metro `@/` alias, which plain node cannot resolve.
const { fontFaceJs, FONT_FACE_STYLE_ID } = (() => {
  const fs = require('fs');
  const path = require('path');
  const source = fs
    .readFileSync(
      path.join(__dirname, '../../components/webview/naviAdaptationScripts.js'),
      'utf8'
    )
    .replace(/^export\s+/gm, '')
    .replace(/import \{ FONT_STACKS \} from '@\/constants\/accessibleFonts';\s*/m, '');

  const harnessRequire = (id) => require(id.replace('@/', '../../'));
  const box = { module: {}, exports: {}, console, require: harnessRequire };
  vm.createContext(box);
  vm.runInContext(
    `const FONT_STACKS = require('../../constants/accessibleFonts').FONT_STACKS;
     ${source}
     ;module.exports = { fontFaceJs, FONT_FACE_STYLE_ID };`,
    box
  );
  return box.module.exports;
})();

check('the injected script parses', () => {
  for (const key of ['dyslexia', 'atkinson', 'system']) {
    const source = fontFaceJs(key);
    // Truncation in a 200 KB string is exactly the failure that would show up
    // as "the font sometimes works".
    new vm.Script(source);
  }
});

check('the font script carries the payload and names its node', () => {
  const source = fontFaceJs('dyslexia');
  assert.ok(source.includes(FONT_FACE_STYLE_ID));
  assert.ok(source.includes(FONT_DATA.dyslexia.base64.slice(0, 64)));
  assert.ok(source.length > 100000, 'the woff2 should dominate the script size');
});

check('system CLEARS the node instead of leaving the last font behind', () => {
  const source = fontFaceJs('system');
  assert.ok(source.includes('removeChild'));
  assert.ok(!source.includes('base64,'), 'nothing may be embedded for system');
});

check('re-injecting the same font is a no-op', () => {
  // The A+ / A- path rebuilds and re-injects on every press. Without the guard
  // that is 200 KB per keystroke.
  assert.ok(fontFaceJs('atkinson').includes("getAttribute('data-navi-font')"));
});

console.log(`\n${checks} checks passed`);
