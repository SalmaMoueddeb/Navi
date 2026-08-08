/**
 * Run: node services/__manual__/voiceMicHandler.check.js
 */

const assert = require('assert');
const {
  messageForVoiceError,
  messageForDictationError,
  interpretVoiceResult,
  VOICE_ERROR_MESSAGES,
} = require('../voice/voiceMicHandler');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

check('unavailable maps to install message', () => {
  assert.ok(messageForDictationError('unavailable').includes('Expo Go'));
});

check('permission_denied maps to settings message', () => {
  assert.ok(/réglages/i.test(messageForDictationError('permission_denied')));
});

check('interpretVoiceResult returns text when ok', () => {
  const r = interpretVoiceResult({ text: 'bonjour', ok: true });
  assert.equal(r.text, 'bonjour');
  assert.equal(r.userMessage, null);
});

check('interpretVoiceResult unavailable', () => {
  const r = interpretVoiceResult({ ok: false, reason: 'unavailable' });
  assert.equal(r.errorCode, 'unavailable');
  assert.equal(r.userMessage, VOICE_ERROR_MESSAGES.unavailable);
});

check('interpretVoiceResult cancelled has no message', () => {
  const r = interpretVoiceResult({ ok: false, reason: 'cancelled' });
  assert.equal(r.userMessage, null);
});

console.log(`\n${checks} checks passed`);
