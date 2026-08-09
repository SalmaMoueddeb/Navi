/**
 * Run: node services/__manual__/voiceEngineFallback.check.js
 *
 * Documents the STT engine fallback order implemented in NaviVoice.startDictation.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.join(__dirname, '../../components/NaviVoice.js'),
  'utf8'
);

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

check('startDictation tries expo before rn-voice', () => {
  const expo = source.indexOf('_startExpoDictation');
  const rn = source.indexOf('rnVoiceEngine.startDictation');
  assert.ok(expo > 0 && rn > expo);
});

check('voxtral fallback exists after native engines in startDictation', () => {
  const start = source.indexOf('async startDictation');
  const end = source.indexOf('/** End the current utterance', start);
  const block = source.slice(start, end);
  const rn = block.indexOf('rnVoiceEngine.startDictation');
  const vox = block.lastIndexOf('_tryVoxtralDictation');
  assert.ok(rn > 0 && vox > rn);
});

check('wake tries expo before rn-voice', () => {
  const wake = source.indexOf('async startWakeWordListener');
  const slice = source.slice(wake, wake + 4000);
  const expo = slice.indexOf("this._engine = 'expo'");
  const rn = slice.indexOf("this._engine = 'rn-voice'");
  assert.ok(expo > 0 && rn > expo);
});

check('dictation passes contextual strings', () => {
  assert.ok(source.includes('contextualStrings: WAKE_CONTEXTUAL_STRINGS'));
});

check('no-speech timeout is at least 12s', () => {
  assert.ok(source.includes('NO_SPEECH_TIMEOUT_MS = 12000'));
});

check('trailing silence is 6 seconds', () => {
  assert.ok(source.includes('SILENCE_MS = 6000'));
  assert.ok(source.includes('ENDPOINT_SILENCE_MS = 6000'));
  assert.ok(source.includes('VOXTRAL_SILENCE_MS = 6000'));
});

check('activateVoiceInteraction is the shared consent gate', () => {
  assert.ok(source.includes('async activateVoiceInteraction'));
  assert.ok(source.includes('voiceConsent'));
});

check('welcome and auth greetings do not speak unsolicited', () => {
  const welcome = source.indexOf('welcomeGreeting()');
  const auth = source.indexOf('authGreeting(_mode)');
  assert.ok(welcome > 0 && auth > 0);
  const welcomeBody = source.slice(welcome, welcome + 180);
  const authBody = source.slice(auth, auth + 180);
  assert.ok(welcomeBody.includes('Promise.resolve'));
  assert.ok(authBody.includes('Promise.resolve'));
});

console.log(`\n${checks} checks passed`);
