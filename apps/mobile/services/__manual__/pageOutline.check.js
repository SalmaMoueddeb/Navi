/**
 * NAVI — sommaire par grands titres (h1–h3, max 7).
 *
 * Run: node services/__manual__/pageOutline.check.js
 */

const assert = require('assert');
const {
  cleanHeadings,
  formatOutline,
  outlineFromClutter,
  MAX_HEADINGS,
} = require('../calculations/pageOutline');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

const BOFIP_HEADINGS = [
  'Mise à jour des impôts',
  'Déclaration en ligne',
  'Calendrier des échéances',
  'Questions fréquentes',
  'Mise à jour des impôts',
  'Accueil',
  'Menu',
];

check('BOFIP-like headings: dedupe, noise dropped, max 7', () => {
  const items = cleanHeadings(BOFIP_HEADINGS, 'BOFiP — impôts');
  assert.strictEqual(items.length, 4);
  assert.ok(items[0].includes('impôts'));
  assert.ok(!items.some((h) => /accueil|menu/i.test(h)));
});

check('formatOutline produces intro + bullets', () => {
  const text = formatOutline(['Mise à jour des impôts', 'Déclaration en ligne'], '');
  assert.ok(text.startsWith('Cette page parle de :'));
  assert.ok(text.includes('• Mise à jour des impôts'));
  assert.ok(text.includes('• Déclaration en ligne'));
});

check('page title alone when no headings', () => {
  const text = formatOutline([], 'BOFiP — impôts');
  assert.strictEqual(text, 'Cette page : BOFiP — impôts');
});

check('duplicate page title is skipped', () => {
  const items = cleanHeadings(['BOFiP — impôts', 'Section A'], 'BOFiP — impôts');
  assert.deepStrictEqual(items, ['Section A']);
});

check('outlineFromClutter falls back to clutter samples', () => {
  const text = outlineFromClutter(
    [
      { textSample: 'Mise à jour des impôts' },
      { textSample: 'Déclaration en ligne' },
    ],
    ''
  );
  assert.ok(text.includes('Mise à jour'));
  assert.ok(text.includes('Déclaration'));
});

check(`never more than ${MAX_HEADINGS} headings`, () => {
  const many = Array.from({ length: 20 }, (_, i) => `Section ${i + 1}`);
  assert.strictEqual(cleanHeadings(many).length, MAX_HEADINGS);
});

console.log(`\n${checks} checks passed.`);
