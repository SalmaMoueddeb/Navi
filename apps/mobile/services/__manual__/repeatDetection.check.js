/**
 * NAVI — assert the agent notices it is repeating itself.
 *
 * THE RUN THIS IS WRITTEN AGAINST. « Va sur mytek.tn et chercher des PCs gamer »
 * typed `pc gamer` into ref 7 **fourteen times**, burned the whole step budget,
 * and handed back a page it had never searched. Every one of those calls returned
 * `ok: true`, and the existing no-progress detector reset on every success — so
 * the detector built to catch a stall was disarmed, every step, by the stall.
 *
 * The cases below are each a specific way that failure could come back.
 *
 * Run: node services/__manual__/repeatDetection.check.js
 */

const assert = require('assert');
const {
  actionKey,
  trackRepeat,
  countsAsProgress,
  REPEAT_ACTION_LIMIT,
} = require('../calculations/repeatDetection');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

const TYPE_PC_GAMER = { type: 'type', ref: '7', text: 'pc gamer' };

check('the same action twice is a stall', () => {
  let state = { lastKey: '', repeats: 0 };
  let result = trackRepeat(TYPE_PC_GAMER, state);
  assert.strictEqual(result.repeats, 0, 'first occurrence is not a repetition');
  assert.strictEqual(result.isStall, false);

  result = trackRepeat(TYPE_PC_GAMER, { lastKey: result.key, repeats: result.repeats });
  assert.strictEqual(result.repeats, 1);
  assert.strictEqual(result.isStall, true, 'the second identical action must stall');
});

check('the mytek run stalls at step 2, not step 14', () => {
  // The regression test proper: replay the log and assert we stop early.
  let lastKey = '';
  let repeats = 0;
  let steps = 0;

  for (let i = 0; i < 14; i += 1) {
    const result = trackRepeat(TYPE_PC_GAMER, { lastKey, repeats });
    lastKey = result.key;
    repeats = result.repeats;
    steps += 1;
    if (result.isStall) break;
  }

  assert.strictEqual(steps, 2, `expected to stop after 2 steps, took ${steps}`);
});

check('a successful repeat does NOT count as progress', () => {
  // THE EXACT LINE THAT CAUSED THE BUG. `if (result.ok) resetEverything()` —
  // typing the same text returns ok forever, so both the stall streak and the
  // ask budget were reset on every step and neither could ever fire.
  assert.strictEqual(countsAsProgress({ ok: true }, 1), false);
  assert.strictEqual(countsAsProgress({ ok: true }, 3), false);
});

check('a successful NEW action does count as progress', () => {
  // The other direction matters just as much: a working multi-field form must
  // not be called a stall.
  assert.strictEqual(countsAsProgress({ ok: true }, 0), true);
});

check('a failed action is never progress', () => {
  assert.strictEqual(countsAsProgress({ ok: false }, 0), false);
  assert.strictEqual(countsAsProgress(null, 0), false);
  assert.strictEqual(countsAsProgress(undefined, 0), false);
});

check('filling a different field resets the streak', () => {
  // A two-field form types into ref 3, then ref 4. That is a flow, not a loop.
  const first = trackRepeat({ type: 'type', ref: '3', text: 'Paris' }, {});
  const second = trackRepeat(
    { type: 'type', ref: '4', text: 'Lyon' },
    { lastKey: first.key, repeats: first.repeats }
  );
  assert.strictEqual(second.repeats, 0);
  assert.strictEqual(second.isStall, false);
});

check('the same field with different text is not a repeat', () => {
  // Correcting a value is legitimate. Lengths differ, so the keys differ.
  const first = trackRepeat({ type: 'type', ref: '7', text: 'pc gamer' }, {});
  const second = trackRepeat(
    { type: 'type', ref: '7', text: 'pc portable gamer' },
    { lastKey: first.key, repeats: first.repeats }
  );
  assert.strictEqual(second.isStall, false);
});

check('type then click on the same ref is a flow, not a repeat', () => {
  const typed = trackRepeat({ type: 'type', ref: '7', text: 'pc gamer' }, {});
  const clicked = trackRepeat(
    { type: 'click', ref: '7' },
    { lastKey: typed.key, repeats: typed.repeats }
  );
  assert.strictEqual(clicked.isStall, false);
});

check('the key carries a length, never the typed text', () => {
  // The key is logged and compared. Putting the query in it would leak what the
  // user typed into every debug line.
  const key = actionKey(TYPE_PC_GAMER);
  assert.ok(!key.includes('pc gamer'), key);
  assert.ok(key.includes('8'), `expected the length, got ${key}`);
});

check('an unidentifiable action never stalls', () => {
  // Counting repeats on actions we cannot tell apart would fire on anything.
  for (const bad of [null, undefined, {}, { ref: '7' }]) {
    const result = trackRepeat(bad, { lastKey: '', repeats: 5 });
    assert.strictEqual(result.isStall, false, JSON.stringify(bad));
    assert.strictEqual(result.repeats, 0, JSON.stringify(bad));
  }
});

check('page-level actions with no ref still compare correctly', () => {
  const first = trackRepeat({ type: 'scroll' }, {});
  const second = trackRepeat({ type: 'scroll' }, { lastKey: first.key, repeats: first.repeats });
  assert.strictEqual(second.isStall, true, 'scrolling forever is also a stall');
});

check('the limit is the documented one', () => {
  assert.strictEqual(REPEAT_ACTION_LIMIT, 2);
});

console.log(`\n${checks} checks passed`);
