/**
 * NAVI — the clock says the right thing at the edges.
 *
 * Boundary bugs in a greeting are invisible in normal use and certain to be
 * seen eventually: nobody tests at 04:59, and every user eventually opens the
 * app then. Each boundary is asserted on both sides.
 */

const assert = require('node:assert');
const { greetingKeyForHour, greetingKeyNow } = require('../calculations/greeting');

let failures = 0;
function check(name, fn) {
  try {
    fn();
    console.log(`  ok  ${name}`);
  } catch (error) {
    failures += 1;
    console.error(`  FAIL ${name}\n       ${error.message}`);
  }
}

check('each boundary flips on the right hour, not one either side', () => {
  // 00:00–04:59 — the small hours are still "evening", never "bonne nuit".
  assert.strictEqual(greetingKeyForHour(0), 'time.night');
  assert.strictEqual(greetingKeyForHour(4), 'time.night');

  // 05:00 — morning starts.
  assert.strictEqual(greetingKeyForHour(5), 'time.morning');
  assert.strictEqual(greetingKeyForHour(11), 'time.morning');

  // 12:00 — afternoon.
  assert.strictEqual(greetingKeyForHour(12), 'time.afternoon');
  assert.strictEqual(greetingKeyForHour(17), 'time.afternoon');

  // 18:00 — evening.
  assert.strictEqual(greetingKeyForHour(18), 'time.evening');
  assert.strictEqual(greetingKeyForHour(21), 'time.evening');

  // 22:00 — late.
  assert.strictEqual(greetingKeyForHour(22), 'time.night');
  assert.strictEqual(greetingKeyForHour(23), 'time.night');
});

check('every hour of the day returns a known key', () => {
  const valid = new Set(['time.morning', 'time.afternoon', 'time.evening', 'time.night']);
  for (let h = 0; h < 24; h += 1) {
    assert.ok(valid.has(greetingKeyForHour(h)), `hour ${h} returned something unknown`);
  }
});

check('a broken clock greets rather than throws', () => {
  // `getHours()` returning NaN, or a caller passing nothing, must not take the
  // home screen down — being greeted slightly wrongly is the smaller failure.
  const valid = new Set(['time.morning', 'time.afternoon', 'time.evening', 'time.night']);
  for (const bad of [NaN, undefined, null, 'evening', Infinity, -1, 25, 48.7]) {
    assert.ok(valid.has(greetingKeyForHour(bad)), `${String(bad)} returned something unknown`);
  }
  // Out-of-range hours wrap rather than falling off the end.
  assert.strictEqual(greetingKeyForHour(24), greetingKeyForHour(0));
  assert.strictEqual(greetingKeyForHour(-2), greetingKeyForHour(22));
});

check('greetingKeyNow reads the clock it is given', () => {
  const at = (h) => {
    const d = new Date();
    d.setHours(h, 0, 0, 0);
    return greetingKeyNow(d);
  };
  assert.strictEqual(at(9), 'time.morning');
  assert.strictEqual(at(14), 'time.afternoon');
  assert.strictEqual(at(20), 'time.evening');
  assert.strictEqual(at(23), 'time.night');
});

if (failures > 0) {
  console.error(`\n${failures} greeting check(s) failed`);
  process.exit(1);
}
console.log('\ngreeting boundaries hold');
