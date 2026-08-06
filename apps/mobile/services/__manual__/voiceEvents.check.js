/**
 * NAVI — one component unsubscribing must not silence another.
 *
 * THE BUG THIS REPRODUCES. `naviVoice` had single callback slots, and two
 * components wanted them: the status chip and the docked mic. Both did the only
 * thing a slot allows — snapshot, chain, restore on unmount:
 *
 *     const previous = { onListenEnd: naviVoice.onListenEnd };
 *     naviVoice.onListenEnd = () => { previous.onListenEnd?.(); setStatus(…) };
 *     // unmount
 *     Object.assign(naviVoice, previous);
 *
 * Whoever unmounts last writes back the handlers as they were when IT mounted,
 * detaching the other's. The survivor is never told anything again and freezes
 * on its last state — « J'écoute », mid-sentence, forever. Saying "stop" moved
 * the engine correctly; nothing was listening.
 *
 * `LEGACY` below is that mechanism, kept in the test so the two can be compared
 * directly: it fails the same assertion the new bus passes.
 *
 * Run: node services/__manual__/voiceEvents.check.js
 */

const assert = require('assert');
const {
  subscribeVoice,
  emitVoice,
  currentVoiceState,
  resetVoiceEvents,
} = require('../voice/voiceEvents');

let checks = 0;
function check(label, fn) {
  resetVoiceEvents();
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

// --- THE REGRESSION ---------------------------------------------------------

check('THE STUCK MIC: a second subscriber unmounting does not silence the first', () => {
  const chip = [];
  const mic = [];

  // The chip mounts first (it is in `_layout`), then the mic (in the tab bar).
  const unsubChip = subscribeVoice((s) => chip.push(s));
  const unsubMic = subscribeVoice((s) => mic.push(s));

  emitVoice('listening');
  assert.deepStrictEqual(chip.slice(-1), ['listening']);
  assert.deepStrictEqual(mic.slice(-1), ['listening']);

  // Switching tabs unmounts the mic. Under the old slot mechanism this is the
  // moment the chip stopped being told anything.
  unsubMic();

  emitVoice('idle');
  assert.deepStrictEqual(
    chip.slice(-1),
    ['idle'],
    'the surviving subscriber must still be told "stop" happened'
  );

  unsubChip();
});

check('and the same holds in the other unmount order', () => {
  // The failure depended on WHICH component unmounted last, which is why it
  // looked intermittent. Neither order may matter now.
  const chip = [];
  const mic = [];
  const unsubChip = subscribeVoice((s) => chip.push(s));
  const unsubMic = subscribeVoice((s) => mic.push(s));

  emitVoice('listening');
  unsubChip();
  emitVoice('idle');

  assert.deepStrictEqual(mic.slice(-1), ['idle']);
  unsubMic();
});

// --- what the old mechanism did, for comparison -----------------------------

check('the OLD slot mechanism really did lose a subscriber', () => {
  // Not testing production code — asserting that the thing we replaced was
  // genuinely broken, so this file documents why the bus exists.
  const LEGACY = { onListenEnd: null };
  const chip = [];
  const mic = [];

  const chipPrev = { onListenEnd: LEGACY.onListenEnd };
  LEGACY.onListenEnd = () => {
    chipPrev.onListenEnd?.();
    chip.push('idle');
  };

  const micPrev = { onListenEnd: LEGACY.onListenEnd };
  LEGACY.onListenEnd = () => {
    micPrev.onListenEnd?.();
    mic.push('idle');
  };

  // The mic unmounts and restores ITS snapshot — which is the chip's handler,
  // so far so good…
  Object.assign(LEGACY, micPrev);
  LEGACY.onListenEnd();
  assert.strictEqual(chip.length, 1, 'chip still works here');

  // …but if the CHIP unmounts instead, it restores a snapshot taken before the
  // mic existed, and the mic is gone for good.
  LEGACY.onListenEnd = () => {
    micPrev.onListenEnd?.();
    mic.push('idle');
  };
  Object.assign(LEGACY, chipPrev); // chip unmounts, restores null
  LEGACY.onListenEnd?.();

  assert.strictEqual(mic.length, 0, 'THE BUG: the mic is never told again');
});

// --- ordinary behaviour -----------------------------------------------------

check('a subscriber is told the current state immediately', () => {
  emitVoice('listening');
  const seen = [];
  const unsub = subscribeVoice((s) => seen.push(s));
  assert.deepStrictEqual(
    seen,
    ['listening'],
    'a mic mounting mid-session must not draw itself idle'
  );
  unsub();
});

check('repeats are not re-broadcast', () => {
  const seen = [];
  const unsub = subscribeVoice((s) => seen.push(s));
  seen.length = 0;
  emitVoice('listening');
  emitVoice('listening');
  emitVoice('listening');
  assert.deepStrictEqual(seen, ['listening'], 'several code paths fire one transition');
  unsub();
});

check('an unknown state is ignored rather than broadcast', () => {
  const seen = [];
  const unsub = subscribeVoice((s) => seen.push(s));
  seen.length = 0;
  for (const bad of ['ecoute', '', null, undefined, 42, {}]) emitVoice(bad);
  assert.deepStrictEqual(seen, []);
  assert.strictEqual(currentVoiceState(), 'idle');
  unsub();
});

check('one throwing subscriber does not silence the others', () => {
  // The whole point of the file: no component can take down another.
  const good = [];
  const unsubBad = subscribeVoice(() => {
    throw new Error('boom');
  });
  const unsubGood = subscribeVoice((s) => good.push(s));
  good.length = 0;

  emitVoice('listening');
  assert.deepStrictEqual(good, ['listening']);

  unsubBad();
  unsubGood();
});

check('unsubscribing twice is harmless', () => {
  const unsub = subscribeVoice(() => {});
  unsub();
  unsub();
});

check('a non-function subscriber does not throw', () => {
  for (const bad of [null, undefined, 42, 'nope']) {
    const unsub = subscribeVoice(bad);
    assert.strictEqual(typeof unsub, 'function');
    unsub();
  }
});

console.log(`\n${checks} checks passed.`);
