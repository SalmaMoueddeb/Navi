/**
 * NAVI — a trailing cooldown after Navi stops speaking, so the wake-word
 * engine does not pick up its own voice a beat after `isSpeaking` clears.
 *
 * THE BUG. `setSpeakingGate(() => this.isSpeaking || this.hasFloor)` gates
 * the wake-word engine continuously — but `isSpeaking` flips to `false` the
 * instant `onDone` fires, and room echo / the microphone's own buffer tail
 * outlive that moment. `POST_TTS_GRACE_MS` already existed as a real delay,
 * but only as an explicit `await sleep(POST_TTS_GRACE_MS)` dropped into
 * specific call sequences (`_listenOneTurn`, the conversation loop) — never
 * reaching the wake engine's own continuous gate, which is exactly the path
 * that misfired on Navi's own sentence in the log.
 *
 * `NaviVoice.js` is a React Native class (expo-speech, Platform, …) — not
 * requireable under plain node. Source-text assertions, same convention as
 * mayNavigateEarly.check.js / getPageContext.check.js.
 *
 * Run: node services/__manual__/naviVoiceCooldown.check.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(path.join(__dirname, '../../components/NaviVoice.js'), 'utf8');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

check('_speechCooldownUntil is initialised in the constructor', () => {
  assert.ok(source.includes('this._speechCooldownUntil = 0;'));
});

check('hasFloor checks the cooldown before falling back to speechQueue.hasFloor', () => {
  const idx = source.indexOf('get hasFloor()');
  assert.ok(idx > 0, 'hasFloor getter not found');
  const body = source.slice(idx, idx + 250);
  assert.ok(body.includes('if (Date.now() < this._speechCooldownUntil) return true;'));
  assert.ok(body.includes('speechQueue.hasFloor(this._speech)'));
});

check('finish() extends the cooldown by POST_TTS_GRACE_MS when speech ends', () => {
  const start = source.indexOf('const finish = () => {');
  assert.ok(start > 0, 'finish() not found');
  const end = source.indexOf('};', start);
  const body = source.slice(start, end);
  assert.ok(body.includes('this.isSpeaking = false;'));
  assert.ok(
    body.includes('this._speechCooldownUntil = Date.now() + POST_TTS_GRACE_MS;'),
    'finish() must set the cooldown, reusing the existing POST_TTS_GRACE_MS constant'
  );
  // Order matters: the cooldown must be armed no later than isSpeaking clears,
  // or there is a window where neither flag protects the microphone.
  assert.ok(
    body.indexOf('this.isSpeaking = false;') < body.indexOf('this._speechCooldownUntil ='),
    body
  );
});

check('no second, drifting cooldown constant was introduced', () => {
  const declarations = source.match(/POST_TTS_GRACE_MS\s*=\s*\d+/g) || [];
  assert.strictEqual(declarations.length, 1, 'exactly one POST_TTS_GRACE_MS definition must exist');
});

check('setSpeakingGate still reads isSpeaking || hasFloor (unchanged call sites)', () => {
  const matches = source.match(/setSpeakingGate\(\(\) => this\.isSpeaking \|\| this\.hasFloor\)/g) || [];
  assert.ok(matches.length >= 2, 'both engines (rnVoiceEngine, whisperEngine) must still wire the gate');
});

console.log(`\n${checks} checks passed`);
