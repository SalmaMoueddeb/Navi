const assert = require('assert');
const {
  accelerationToDegrees,
  screenAngleFromLayout,
  projectScreenTilt,
  normalizeTilt,
  createTiltSmoother,
  DEAD_ZONE_DEG,
  CLAMP_DEG,
  SMOOTHING_TAU_SECONDS,
} = require('../tiltControl');

// --- accelerometer (g) -> tilt angle (degrees) --------------------------------
assert.strictEqual(accelerationToDegrees(0), 0, 'level device reads 0 degrees');
assert.ok(Math.abs(accelerationToDegrees(0.5) - 30) < 1e-9, '0.5g along an axis is a 30deg tilt');
assert.ok(Math.abs(accelerationToDegrees(-0.5) + 30) < 1e-9, 'sign must carry through');
assert.ok(Math.abs(accelerationToDegrees(1) - 90) < 1e-9, '1g is fully on its side');
// Hand acceleration can briefly exceed 1g; asin would return NaN without clamping.
assert.strictEqual(accelerationToDegrees(1.4), 90, 'over-range readings clamp instead of going NaN');
assert.strictEqual(accelerationToDegrees(-2.3), -90, 'over-range negative readings clamp too');
assert.ok(!Number.isNaN(accelerationToDegrees(9.81)), 'must never produce NaN');
// Monotonic across the usable range, so there are no dead or inverted patches.
let prevDeg = -Infinity;
for (let g = -1; g <= 1; g += 0.05) {
  const deg = accelerationToDegrees(g);
  assert.ok(deg > prevDeg, `angle must increase with g (at ${g.toFixed(2)})`);
  prevDeg = deg;
}
// A comfortable tilt should reach full deflection: 35deg clamp <=> ~0.57g.
assert.ok(normalizeTilt(accelerationToDegrees(0.58)) >= 1 - 1e-9, 'a ~35deg wrist tilt reaches full travel');

// --- §1 sign convention: positive in => right on screen, all the way through --
assert.ok(normalizeTilt(20) > 0, 'positive tilt must steer right');
assert.ok(normalizeTilt(-20) < 0, 'negative tilt must steer left');
assert.strictEqual(normalizeTilt(20), -normalizeTilt(-20), 'response must be symmetric');

// --- §4 dead zone: a hand at rest must not move the ball ----------------------
assert.strictEqual(normalizeTilt(0), 0);
assert.strictEqual(normalizeTilt(DEAD_ZONE_DEG - 0.01), 0, 'inside the dead zone must be exactly 0');
assert.strictEqual(normalizeTilt(-DEAD_ZONE_DEG), 0, 'dead zone boundary must be 0');
assert.ok(normalizeTilt(DEAD_ZONE_DEG + 1) > 0, 'just past the dead zone must move');
// No jump at the boundary: leaving the dead zone must start from ~0, not snap.
assert.ok(normalizeTilt(DEAD_ZONE_DEG + 0.05) < 0.02, 'exiting the dead zone must be continuous');

// --- §5 clamp: past CLAMP_DEG, extra wrist angle buys nothing -----------------
assert.ok(Math.abs(normalizeTilt(CLAMP_DEG) - 1) < 1e-9, 'clamp angle must reach full deflection');
assert.strictEqual(normalizeTilt(CLAMP_DEG + 30), 1, 'beyond the clamp must saturate at 1');
assert.strictEqual(normalizeTilt(-CLAMP_DEG - 30), -1, 'beyond the clamp must saturate at -1');

// --- §5 curve: finer control near centre than a straight line would give ------
const mid = (DEAD_ZONE_DEG + CLAMP_DEG) / 2;
assert.ok(normalizeTilt(mid) < 0.5, 'mid-range output must sit below linear for fine centre control');
// ...but still strictly increasing, so there are no flat spots to fight.
let previous = -Infinity;
for (let deg = DEAD_ZONE_DEG + 0.1; deg <= CLAMP_DEG; deg += 0.5) {
  const current = normalizeTilt(deg);
  assert.ok(current > previous, `response must increase monotonically (at ${deg}deg)`);
  previous = current;
}

// --- §2 screen orientation compensation --------------------------------------
assert.strictEqual(screenAngleFromLayout(390, 844, 0), 0, 'portrait layout => no compensation');
// Portrait-locked app: even if the device reports being physically rotated, the
// UI did not rotate, so the mapping must stay untouched.
assert.strictEqual(screenAngleFromLayout(390, 844, 90), 0, 'portrait-locked layout must ignore device rotation');
assert.strictEqual(screenAngleFromLayout(844, 390, 90), 90, 'landscape layout => compensate');
assert.strictEqual(screenAngleFromLayout(844, 390, -90), -90, 'other landscape => opposite compensation');

// Portrait uses gamma; landscape swaps in beta with the sign the screen turned.
assert.ok(Math.abs(projectScreenTilt(0, 12, 0) - 12) < 1e-9, 'portrait must pass gamma through');
assert.ok(Math.abs(projectScreenTilt(12, 0, 90) - 12) < 1e-9, 'landscape 90 must use +beta');
assert.ok(Math.abs(projectScreenTilt(12, 0, -90) + 12) < 1e-9, 'landscape -90 must use -beta');
assert.ok(Math.abs(projectScreenTilt(0, 12, 180) + 12) < 1e-9, 'upside down must invert gamma');

// --- §4 smoothing: converges, and fast enough to stay under the lag budget ----
const smoother = createTiltSmoother();
const dt = 1 / 60;
smoother.reset(0);
let elapsed = 0;
// Step input of 10deg; measure how long to cross one time constant (63.2%).
while (smoother.peek() < 10 * 0.632 && elapsed < 1) {
  smoother.push(10, dt);
  elapsed += dt;
}
assert.ok(
  Math.abs(elapsed - SMOOTHING_TAU_SECONDS) < 0.02,
  `step response should settle in ~${SMOOTHING_TAU_SECONDS}s, took ${elapsed.toFixed(3)}s`
);
assert.ok(elapsed < 0.15, 'perceived lag must stay inside the 100-150ms budget');

// Same wall-clock behaviour at half the frame rate (frame-rate independence).
const slow = createTiltSmoother();
slow.reset(0);
let slowElapsed = 0;
while (slow.peek() < 10 * 0.632 && slowElapsed < 1) {
  slow.push(10, 1 / 30);
  slowElapsed += 1 / 30;
}
assert.ok(
  Math.abs(slowElapsed - elapsed) < 0.03,
  `30fps and 60fps must feel the same (${slowElapsed.toFixed(3)} vs ${elapsed.toFixed(3)})`
);

// Settles on the target rather than oscillating or overshooting.
for (let i = 0; i < 200; i++) smoother.push(10, dt);
assert.ok(Math.abs(smoother.peek() - 10) < 0.01, 'smoother must converge on the input');

// --- end-to-end: a right tilt on a device whose raw sign is inverted ----------
// signMultiplier is what the one-time on-device check produces; -1 means this
// device reports right-edge-down as a negative number.
const signMultiplier = -1;
const rawGammaTiltedRight = -18; // device says -18 when physically tilted right
const baseline = 0;
const screenTilt = projectScreenTilt(0, rawGammaTiltedRight, 0);
const corrected = (screenTilt - baseline) * signMultiplier;
assert.ok(normalizeTilt(corrected) > 0, 'inverted-sign device must still steer right when tilted right');

console.log('tiltControl.check.js: OK');
