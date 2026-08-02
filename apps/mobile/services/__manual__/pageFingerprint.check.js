/**
 * Same-page form fills must change the fingerprint.
 *
 * Run: node services/__manual__/pageFingerprint.check.js
 */

const assert = require('assert');
const {
  pageFingerprint,
  fingerprintShort,
} = require('../calculations/pageFingerprint');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

check('empty snapshot is empty fingerprint', () => {
  assert.strictEqual(pageFingerprint(null), '');
  assert.strictEqual(pageFingerprint({}), '|');
});

check('typing into a field changes the fingerprint without exposing text', () => {
  const before = pageFingerprint({
    url: 'https://med.tn/',
    elements: [
      { ref: '1', filled: false, valueLength: 0 },
      { ref: '2', filled: false, valueLength: 0 },
    ],
  });
  const after = pageFingerprint({
    url: 'https://med.tn/',
    elements: [
      { ref: '1', filled: true, valueLength: 18 },
      { ref: '2', filled: false, valueLength: 0 },
    ],
  });
  assert.notStrictEqual(before, after);
  assert.ok(!after.includes('médecin'));
});

check('select selectedIndex change counts as progress', () => {
  const before = pageFingerprint({
    url: 'https://med.tn/',
    elements: [{ ref: '3', filled: false, valueLength: 0, selectedIndex: 0 }],
  });
  const after = pageFingerprint({
    url: 'https://med.tn/',
    elements: [{ ref: '3', filled: true, valueLength: 20, selectedIndex: 4 }],
  });
  assert.notStrictEqual(before, after);
});

check('fingerprintShort is stable and short', () => {
  const fp = pageFingerprint({
    url: 'https://med.tn/',
    elements: [{ ref: '1', filled: true, valueLength: 3 }],
  });
  assert.strictEqual(fingerprintShort(fp), fingerprintShort(fp));
  assert.ok(fingerprintShort(fp).length <= 12);
});

console.log(`\n${checks} checks passed`);
