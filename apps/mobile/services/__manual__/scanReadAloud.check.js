/**
 * NAVI — the voice reads the view, not the model's favourite field.
 *
 * WHAT WAS WRONG. `simplified || summary || blocksAsText(blocks)`, hardcoded,
 * on every path — the button and both auto-speak calls. Switch to « Original »
 * to check a date the model may have misread, press the speaker, and hear the
 * summary. Verification was the one thing the voice could not do.
 *
 * The reader who uses this button is often the reader who cannot check the
 * screen against it, so a mismatch here is undetectable from their side.
 *
 * Run: node services/__manual__/scanReadAloud.check.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const source = fs
  .readFileSync(path.join(__dirname, '../calculations/scanReadAloud.js'), 'utf8')
  .replace(/^export\s+/gm, '');

const sandbox = { module: {}, exports: {}, console };
vm.createContext(sandbox);
vm.runInContext(
  `${source}\n;module.exports = { readAloudTextFor, readAloudLabelFor, blocksAsText, MAX_SPOKEN_CHARS };`,
  sandbox
);
const { readAloudTextFor, readAloudLabelFor, blocksAsText, MAX_SPOKEN_CHARS } =
  sandbox.module.exports;

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

// A real-shaped scan result: an EDF bill, the kind of document this screen is for.
const DOC = {
  readable: true,
  title: 'Facture EDF',
  blocks: [
    { kind: 'heading', text: 'Facture d’électricité' },
    { kind: 'paragraph', text: 'Période du 1er mai au 30 juin 2026.' },
    { kind: 'field', text: 'Montant à payer : 84,20 €' },
  ],
  summary: 'Facture EDF de 84,20 € à payer avant le 31 août.',
  simplified: 'Vous devez payer 84 euros et 20 centimes avant le 31 août.',
};

// --- the bug ----------------------------------------------------------------

check('THE BUG: « Original » reads the document, not the summary', () => {
  const spoken = readAloudTextFor(DOC, 'original');
  assert.ok(spoken.includes('Période du 1er mai'), 'must be the document text');
  assert.ok(!spoken.includes('Vous devez payer'), 'must not be the simplification');
  assert.ok(!spoken.includes('à payer avant le 31 août.\n') , 'must not be the summary');
});

check('« Simplifié » reads the simplification', () => {
  assert.strictEqual(readAloudTextFor(DOC, 'simplified'), DOC.simplified);
});

check('« Adapté » reads the document — adapted restyles, it does not rewrite', () => {
  const spoken = readAloudTextFor(DOC, 'adapted');
  assert.ok(spoken.includes('Facture d’électricité'));
  assert.ok(spoken.includes('84,20'));
  assert.ok(!spoken.includes('Vous devez payer'), 'adapted is not simplified');
});

check('the simplification is only ever heard in « Simplifié »', () => {
  // Adapted and original SHOULD read the same words — adapted changes the type,
  // not the text — so the distinction that must hold is against `simplified`.
  assert.strictEqual(
    readAloudTextFor(DOC, 'adapted'),
    readAloudTextFor(DOC, 'original'),
    'adapted restyles the document; it does not paraphrase it'
  );
  assert.notStrictEqual(
    readAloudTextFor(DOC, 'simplified'),
    readAloudTextFor(DOC, 'original'),
    'if these match, the view mode is being ignored'
  );
});

// --- falling back stays inside the view -------------------------------------

check('no simplification: « Simplifié » falls back to the summary, never to raw text', () => {
  const doc = { ...DOC, simplified: '' };
  assert.strictEqual(readAloudTextFor(doc, 'simplified'), DOC.summary);
});

check('nothing to simplify at all: silence, not the original in disguise', () => {
  const doc = { ...DOC, simplified: '', summary: '' };
  assert.strictEqual(readAloudTextFor(doc, 'simplified'), '');
});

check('« Original » never substitutes the summary when blocks are missing', () => {
  // Hearing a summary while the screen says "Original" would be the same lie.
  const doc = { ...DOC, blocks: [] };
  assert.strictEqual(readAloudTextFor(doc, 'original'), '');
});

// --- the bound --------------------------------------------------------------

check('one press is bounded', () => {
  const long = { blocks: [{ text: 'a'.repeat(20000) }] };
  assert.strictEqual(readAloudTextFor(long, 'original').length, MAX_SPOKEN_CHARS);
});

check('the bound is a page of text, not a sentence', () => {
  // The old 800 chars cut an administrative letter off mid-paragraph.
  assert.ok(MAX_SPOKEN_CHARS >= 2000, 'too short to read a real document');
});

// --- joining ----------------------------------------------------------------

check('blocks are separated so the voice pauses between them', () => {
  assert.ok(blocksAsText(DOC.blocks).includes('\n\n'));
});

check('empty and malformed blocks are skipped, not spoken as gaps', () => {
  const text = blocksAsText([
    { text: 'Un' },
    { text: '   ' },
    null,
    { kind: 'paragraph' },
    42,
    { text: 'Deux' },
  ]);
  assert.strictEqual(text, 'Un\n\nDeux');
});

// --- the label --------------------------------------------------------------

check('the button announces which view it will read', () => {
  const labels = ['adapted', 'original', 'simplified'].map(readAloudLabelFor);
  assert.strictEqual(new Set(labels).size, 3, 'a screen reader must hear the difference');
  for (const label of labels) assert.ok(label.length > 3);
});

// --- garbage ----------------------------------------------------------------

check('garbage never throws and never speaks', () => {
  for (const bad of [null, undefined, 42, '', [], 'nope']) {
    for (const view of ['adapted', 'original', 'simplified', 'unknown', null]) {
      assert.strictEqual(readAloudTextFor(bad, view), '', JSON.stringify(bad));
    }
  }
  assert.strictEqual(blocksAsText(null), '');
  assert.strictEqual(blocksAsText('nope'), '');
});

check('an unknown view mode behaves like adapted, not like nothing', () => {
  assert.strictEqual(readAloudTextFor(DOC, 'wat'), readAloudTextFor(DOC, 'adapted'));
});

console.log(`\n${checks} checks passed.`);
