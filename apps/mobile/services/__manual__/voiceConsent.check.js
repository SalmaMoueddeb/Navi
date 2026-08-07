/**
 * Run: node services/__manual__/voiceConsent.check.js
 */

const assert = require('assert');
const {
  CONSENT_UNKNOWN,
  CONSENT_ACCEPTED,
  CONSENT_DECLINED,
  CONSENT_PROMPT,
  normalizeConsent,
  needsConsentPrompt,
  isAffirmativeConsent,
  isNegativeConsent,
} = require('../voice/voiceConsent');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

check('unknown and junk normalize to unknown', () => {
  assert.strictEqual(normalizeConsent(undefined), CONSENT_UNKNOWN);
  assert.strictEqual(normalizeConsent('maybe'), CONSENT_UNKNOWN);
});

check('accepted skips prompt; declined and unknown ask', () => {
  assert.strictEqual(needsConsentPrompt(CONSENT_ACCEPTED), false);
  assert.strictEqual(needsConsentPrompt(CONSENT_DECLINED), true);
  assert.strictEqual(needsConsentPrompt(CONSENT_UNKNOWN), true);
});

check('affirmative and negative answers', () => {
  assert.strictEqual(isAffirmativeConsent('oui'), true);
  assert.strictEqual(isAffirmativeConsent('non'), false);
  assert.strictEqual(isNegativeConsent('non'), true);
  assert.strictEqual(isNegativeConsent('oui'), false);
});

check('consent prompt mentions interaction vocale', () => {
  assert.ok(CONSENT_PROMPT.includes('interaction vocale'));
});

console.log(`\n${checks} checks passed.`);
