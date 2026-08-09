/**
 * NAVI — when may the scanner outline blocks on the photo?
 *
 * THE POINT OF THE SCREEN. Pinching a photo of an administrative letter
 * magnifies the noise with the text — the ink bleed, the skew, the fold — and
 * at a useful magnification the reader is navigating a plane, scrolling
 * sideways to finish every line. Lifting one block out and re-setting it in
 * Navi's own type solves both.
 *
 * THE RISK THIS FILE IS ABOUT. A VLM places boxes approximately. A highlight
 * 5% off makes the reader tap the wrong block — worse than not offering the
 * gesture at all, because they cannot see that it is off. The server already
 * drops boxes it cannot vouch for (`_safe_bbox`), so a document arriving with
 * some boxes and not others is normal, not exceptional. This decides what the
 * screen does about that.
 *
 * Run: node services/__manual__/scanSections.check.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// The component imports React Native; only the pure helper is under test, so it
// is evaluated in isolation rather than by importing the module.
const source = fs.readFileSync(
  path.join(__dirname, '../../components/ScanBlockView.js'),
  'utf8'
);

const fnMatch = source.match(
  /export function blocksWithGeometry\(blocks\) \{[\s\S]*?\n\}/
);
assert.ok(fnMatch, 'blocksWithGeometry not found');

const box = { module: { exports: {} } };
vm.createContext(box);
vm.runInContext(
  `${fnMatch[0].replace('export ', '')}\n;module.exports = { blocksWithGeometry };`,
  box
);
const { blocksWithGeometry } = box.module.exports;

/**
 * The screen's own rule, restated here because it is the decision that matters
 * and it lives inline in JSX. Kept in one line so the two cannot drift far.
 */
function showsOverlay(blocks, imageUri) {
  const usable = (Array.isArray(blocks) ? blocks : []).filter((b) => b?.text);
  const positioned = blocksWithGeometry(usable);
  return !!imageUri && positioned.length === usable.length && usable.length > 0;
}

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

const withBox = (text, bbox) => ({ kind: 'paragraph', text, bbox });
const noBox = (text) => ({ kind: 'paragraph', text });

const PHOTO = 'file:///doc.jpg';

// --- all or nothing -----------------------------------------------------------

check('every block positioned: the photo is tappable', () => {
  const blocks = [
    withBox('Facture', [0.1, 0.05, 0.8, 0.08]),
    withBox('Montant : 84,20 €', [0.1, 0.6, 0.5, 0.05]),
  ];
  assert.strictEqual(showsOverlay(blocks, PHOTO), true);
});

check('THE PARTIAL MAP: some boxes missing means NO outlines at all', () => {
  // Three of nine outlined suggests the other six are not on the page. That is
  // a worse lie than showing none, and the list below is still complete.
  const blocks = [
    withBox('Facture', [0.1, 0.05, 0.8, 0.08]),
    noBox('Période du 1er mai au 30 juin.'),
    withBox('Montant : 84,20 €', [0.1, 0.6, 0.5, 0.05]),
  ];
  assert.strictEqual(showsOverlay(blocks, PHOTO), false);
});

check('no geometry at all falls back to the list', () => {
  assert.strictEqual(showsOverlay([noBox('Un'), noBox('Deux')], PHOTO), false);
});

check('a PDF has no photo, so never an overlay', () => {
  // Pages are rasterised server-side; the device holds no image to point at.
  const blocks = [withBox('Titre', [0.1, 0.05, 0.8, 0.08])];
  assert.strictEqual(showsOverlay(blocks, null), false);
  assert.strictEqual(showsOverlay(blocks, undefined), false);
});

check('an empty document does not render an outline layer over nothing', () => {
  assert.strictEqual(showsOverlay([], PHOTO), false);
  assert.strictEqual(showsOverlay([noBox('')], PHOTO), false);
});

// --- what counts as geometry --------------------------------------------------

check('a well-formed box is accepted', () => {
  assert.strictEqual(blocksWithGeometry([withBox('x', [0, 0, 1, 1])]).length, 1);
});

check('a malformed box is not geometry', () => {
  for (const bad of [null, undefined, [], [0.1, 0.2], [0.1, 0.2, 0.3], 'a,b,c,d', {}]) {
    assert.strictEqual(
      blocksWithGeometry([{ kind: 'paragraph', text: 'x', bbox: bad }]).length,
      0,
      JSON.stringify(bad)
    );
  }
});

check('garbage never throws', () => {
  for (const bad of [null, undefined, 'nope', 42, {}]) {
    // Length, not deepStrictEqual: the array comes back from a `vm` realm, so
    // its prototype is not this realm's Array and reference-equality fails on
    // two empty arrays that are identical in every way that matters.
    assert.strictEqual(blocksWithGeometry(bad).length, 0, JSON.stringify(bad));
  }
  assert.strictEqual(showsOverlay(null, PHOTO), false);
});

// --- the list is never the thing that goes missing ----------------------------

check('THE LIST IS ALWAYS THERE, overlay or not', () => {
  // It is the only route through the document for someone who cannot aim at a
  // region on a photo — which is a large part of who this screen is for.
  assert.ok(
    /usable\.map\(\(block, index\) => \(/.test(source),
    'the block list must render unconditionally'
  );
  const listSection = source.slice(source.indexOf('listHint'));
  assert.ok(
    !/showOverlay \?[\s\S]{0,80}usable\.map/.test(listSection),
    'the list must not be inside a showOverlay branch'
  );
});

check('nothing opens without a tap', () => {
  // Same posture as NaviAdaptationPrompt: propose, never impose.
  assert.ok(/useState\(-1\)/.test(source), 'no block is open initially');
});

console.log(`\n${checks} checks passed.`);
