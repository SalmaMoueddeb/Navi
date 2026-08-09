/**
 * Tilt → screen-space steering.
 *
 * SIGN CONVENTION (the thing that bites people):
 *   The contract is "lower the phone's RIGHT edge → ball moves RIGHT".
 *   Everything in this module is written so that a POSITIVE value means "to the
 *   right of the screen", all the way through to the ball offset.
 *
 *   We deliberately do NOT hardcode which raw sensor sign means "right edge
 *   down", because it is not consistent across platforms:
 *     - The accelerometer axes agree (X runs along the screen's left-right edge
 *       in portrait), but the SIGN of the gravity reading does not: iOS reports
 *       gravity as the negative of the reaction force, Android as the positive,
 *       so the same physical tilt can arrive as +0.5 on one OS and -0.5 on the
 *       other.
 *     - The fused orientation APIs are no safer: expo-sensors passes
 *       CMAttitude.roll through unconverted on iOS and
 *       SensorManager.getOrientation()[2] on Android, whose zero points and
 *       ranges (±π vs ±π/2) need not agree either.
 *   So the caller measures the sign once on the real device (tilt right, look at
 *   what comes back) and passes it in as `signMultiplier`. That makes the
 *   behaviour correct by construction on any OS instead of by assumption.
 */

// §4 — ignore this much wobble so a hand at rest never drifts the ball.
const DEAD_ZONE_DEG = 2.5;
// §5 — past this angle, more wrist strain buys no more travel.
const CLAMP_DEG = 35;
// §5 — >1 gives fine control near centre and a firmer response out wide.
const CURVE_EXPONENT = 1.4;
// §4 — first-order lag of ~70ms: smooths sensor noise, well inside the 100-150ms budget.
const SMOOTHING_TAU_SECONDS = 0.07;

/**
 * Convert one axis of an accelerometer reading (in g) into a tilt angle in
 * degrees.
 *
 * A stationary device only feels gravity, so the component along an axis is
 * sin(angle between that axis and the horizontal). Working in degrees rather
 * than raw g keeps the dead zone and clamp physically meaningful — "2.5 degrees
 * of wobble" and "35 degrees of wrist travel" mean something, "0.04 g" does not.
 *
 * Values are clamped before asin: brief hand acceleration can push a reading
 * past 1 g, which would otherwise produce NaN.
 */
function accelerationToDegrees(component) {
  const bounded = Math.max(-1, Math.min(1, component));
  return (Math.asin(bounded) * 180) / Math.PI;
}

/**
 * Screen rotation to compensate for (§2).
 *
 * The screen's own LAYOUT is the source of truth, not the device's physical
 * rotation. A portrait-locked app (this one — app.json sets orientation:
 * "portrait") never rotates its UI, so the mapping must not be re-projected
 * just because the user physically turned the phone in their hands. Reading
 * layout keeps this a no-op today and automatically correct if the lock is
 * ever lifted.
 */
function screenAngleFromLayout(width, height, deviceOrientation) {
  if (height >= width) return 0; // portrait layout — no compensation needed
  if (deviceOrientation === 90 || deviceOrientation === -90) return deviceOrientation;
  return 90; // landscape, but the device did not say which way round
}

/**
 * Rotate the device's (beta, gamma) tilt into screen space.
 * Portrait → gamma; landscape → beta, signed by which way the screen turned.
 */
function projectScreenTilt(betaDeg, gammaDeg, screenAngleDeg) {
  const rad = (screenAngleDeg * Math.PI) / 180;
  return gammaDeg * Math.cos(rad) + betaDeg * Math.sin(rad);
}

/**
 * Dead zone → clamp → response curve, returning -1..1 where +1 is full right.
 * The remaining range is rescaled after the dead zone is removed, so the edge
 * of the screen is still reachable at exactly `clampDeg`.
 */
function normalizeTilt(relativeTiltDeg, options = {}) {
  const deadZoneDeg = options.deadZoneDeg ?? DEAD_ZONE_DEG;
  const clampDeg = options.clampDeg ?? CLAMP_DEG;
  const curveExponent = options.curveExponent ?? CURVE_EXPONENT;

  const magnitude = Math.abs(relativeTiltDeg);
  if (magnitude <= deadZoneDeg) return 0;

  const span = clampDeg - deadZoneDeg;
  const scaled = Math.min(1, (magnitude - deadZoneDeg) / span);
  return Math.sign(relativeTiltDeg) * Math.pow(scaled, curveExponent);
}

/**
 * Frame-rate independent exponential moving average. Using dt rather than a
 * fixed per-frame alpha keeps the feel identical whether the device renders at
 * 60fps or drops frames.
 */
function createTiltSmoother(tauSeconds = SMOOTHING_TAU_SECONDS) {
  let value = null;
  return {
    reset(initial = null) {
      value = initial;
    },
    peek() {
      return value;
    },
    push(sample, dt) {
      if (value === null || !(dt > 0)) {
        value = sample;
        return value;
      }
      const alpha = 1 - Math.exp(-dt / tauSeconds);
      value += alpha * (sample - value);
      return value;
    },
  };
}

module.exports = {
  accelerationToDegrees,
  screenAngleFromLayout,
  projectScreenTilt,
  normalizeTilt,
  createTiltSmoother,
  DEAD_ZONE_DEG,
  CLAMP_DEG,
  CURVE_EXPONENT,
  SMOOTHING_TAU_SECONDS,
};
