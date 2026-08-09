/**
 * NAVI — integration check for the BrowserWorldModel.
 *
 * Verifies that:
 *   1. Element fingerprints survive re-stamps (identity tracking)
 *   2. Form grouping works
 *   3. Navigation history is tracked
 *   4. serialize() produces the right shape for the planner
 *
 * Run: node services/__manual__/worldModel.check.js
 */

const assert = require('assert');
const BrowserWorldModel = require('../BrowserWorldModel');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

const makeSnapshot = (url, elements, title = 'Page') => ({
  url,
  title,
  elements,
});

const el = (ref, tag, label, extra = {}) => ({
  ref: String(ref),
  tag,
  label,
  fingerprint: [tag, '', label.toLowerCase(), '0'].join('|'),
  type: null,
  role: null,
  filled: false,
  valueLength: 0,
  required: false,
  sensitive: false,
  disabled: false,
  inViewport: true,
  inShadow: false,
  inFrame: false,
  customHost: false,
  href: null,
  ...extra,
});

// --- Element identity -------------------------------------------------------

check('an element keeps its fingerprint across snapshots', () => {
  const wm = new BrowserWorldModel();
  const el1 = el('1', 'input', 'Search');
  wm.update(makeSnapshot('https://a.com', [el1]));

  // Re-stamp: ref changes, fingerprint stays the same
  const el2 = { ...el1, ref: '5' };
  wm.update(makeSnapshot('https://a.com', [el2]));

  const tracked = wm.getElement(el1.fingerprint);
  assert.ok(tracked, 'element should still be tracked');
  assert.strictEqual(tracked.ref, '5', 'ref should be updated');
  assert.strictEqual(tracked.fingerprint, el1.fingerprint, 'fingerprint should not change');
});

check('a gone element is removed from the model', () => {
  const wm = new BrowserWorldModel();
  const el1 = el('1', 'input', 'Search');
  const el2 = el('2', 'button', 'Submit');
  wm.update(makeSnapshot('https://a.com', [el1, el2]));

  // Second snapshot: only the button remains
  wm.update(makeSnapshot('https://a.com', [el2]));

  assert.strictEqual(wm._elements.length, 1);
  assert.strictEqual(wm.getElement(el1.fingerprint), null);
  assert.ok(wm.getElement(el2.fingerprint));
});

check('mutable state is updated in place', () => {
  const wm = new BrowserWorldModel();
  const el1 = el('1', 'input', 'Search', { filled: false });
  wm.update(makeSnapshot('https://a.com', [el1]));

  const el1Filled = { ...el1, ref: '3', filled: true, valueLength: 7 };
  wm.update(makeSnapshot('https://a.com', [el1Filled]));

  const tracked = wm.getElement(el1.fingerprint);
  assert.strictEqual(tracked.filled, true);
  assert.strictEqual(tracked.valueLength, 7);
  assert.strictEqual(tracked.ref, '3');
});

// --- Navigation history ----------------------------------------------------

check('navigation history tracks last 5 URLs', () => {
  const wm = new BrowserWorldModel();
  wm.update(makeSnapshot('https://a.com', []));
  wm.update(makeSnapshot('https://b.com', []));
  wm.update(makeSnapshot('https://c.com', []));

  assert.strictEqual(wm._previousUrls.length, 2);
  // Most recent first
  assert.strictEqual(wm._previousUrls[0], 'https://b.com');
  assert.strictEqual(wm._previousUrls[1], 'https://a.com');
  assert.strictEqual(wm._currentUrl, 'https://c.com');
});

// --- Form grouping -----------------------------------------------------------

check('form fields are grouped', () => {
  const wm = new BrowserWorldModel();
  const formEl = el('1', 'form', 'Login form');
  const input1 = el('2', 'input', 'Email');
  const input2 = el('3', 'input', 'Password');
  const submit = el('4', 'button', 'Sign in', { type: 'submit' });
  wm.update(makeSnapshot('https://a.com', [formEl, input1, input2, submit]));

  assert.ok(wm._forms.length > 0, 'should have at least one form group');
  const form = wm._forms[0];
  assert.ok(form.fields.length >= 2, 'form should have at least 2 fields');
});

// --- Serialization -----------------------------------------------------------

check('serialize() returns the right shape', () => {
  const wm = new BrowserWorldModel();
  wm.update(makeSnapshot('https://a.com', [el('1', 'input', 'Search')]));

  const s = wm.serialize();
  assert.strictEqual(typeof s.snapshot_id, 'number');
  assert.strictEqual(s.current_url, 'https://a.com');
  assert.strictEqual(s.element_count, 1);
  assert.ok(Array.isArray(s.elements));
  assert.strictEqual(s.elements[0].fingerprint, el('1', 'input', 'Search').fingerprint);
  assert.ok(Array.isArray(s.previous_urls));
  assert.ok(Array.isArray(s.forms));
});

check('serialize() elements include form_group', () => {
  const wm = new BrowserWorldModel();
  const formEl = el('1', 'form', 'Login');
  const input1 = el('2', 'input', 'Email');
  wm.update(makeSnapshot('https://a.com', [formEl, input1]));

  const s = wm.serialize();
  const inputSerialized = s.elements.find((e) => e.label === 'Email');
  assert.ok(inputSerialized, 'input should be in serialized elements');
  // form_group may be null if no form element was found, which is fine
  assert.ok(
    inputSerialized.form_group === null || typeof inputSerialized.form_group === 'number',
    'form_group should be null or a number'
  );
});

// --- Snapshot lineage -------------------------------------------------------

check('snapshot_id increments monotonically', () => {
  const wm = new BrowserWorldModel();
  wm.update(makeSnapshot('https://a.com', []));
  const id1 = wm._snapshotId;
  wm.update(makeSnapshot('https://b.com', []));
  const id2 = wm._snapshotId;
  assert.ok(id2 > id1, 'snapshot_id should increase');
});

check('isKnown distinguishes new from existing elements', () => {
  const wm = new BrowserWorldModel();
  const el1 = el('1', 'input', 'Search');
  wm.update(makeSnapshot('https://a.com', [el1]));

  // After one update, the element was first seen in snapshot 1
  assert.strictEqual(wm.isKnown(el1.fingerprint), false, 'not known in its own snapshot');

  // Second snapshot with same element
  wm.update(makeSnapshot('https://a.com', [{ ...el1, ref: '9' }]));
  assert.strictEqual(wm.isKnown(el1.fingerprint), true, 'known after second snapshot');
});

console.log(`\n${checks} checks passed`);
