/**
 * Validates the tremor classifier against REAL captured motion.
 *
 * The synthetic checks in tremorDetection.check.js prove the maths. They cannot
 * prove the thresholds, because the same assumptions produced both the signal
 * and the gate. These fixtures are the only thing that can.
 *
 * With no fixtures committed this exits 0 and says so: it must not block a
 * machine with no device attached. See __fixtures__/README.md for how to capture
 * the three traces the gates depend on.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { alignBurst, computeDeviceTremorIndex, SAMPLE_RATE_HZ } = require('../tremorDetection');

// eslint-disable-next-line no-undef -- a plain Node CJS script, not app code
const FIXTURES_DIR = path.join(__dirname, '..', '__fixtures__');

// The scenarios the classifier must distinguish. Anything else found in the
// directory is still checked against its own `expect` block.
const REQUIRED_TRACES = ['held-still', 'flat-and-buzzed', 'walking-while-scrolling'];

function loadTraces() {
  if (!fs.existsSync(FIXTURES_DIR)) return [];
  return fs
    .readdirSync(FIXTURES_DIR)
    .filter((name) => name.endsWith('.json'))
    .map((name) => {
      const raw = fs.readFileSync(path.join(FIXTURES_DIR, name), 'utf8');
      return { name, trace: JSON.parse(raw) };
    });
}

function classify(trace) {
  const burst = alignBurst(trace.accelerometer, trace.gyroscope || [], trace.rateHz || SAMPLE_RATE_HZ);
  return { burst, reading: burst ? computeDeviceTremorIndex(burst) : null };
}

const traces = loadTraces();

if (!traces.length) {
  console.log(
    'tremorTraces.check.js: SKIPPED — no traces in services/calculations/__fixtures__/.\n' +
      `  The gates remain unvalidated against real motion. Capture ${REQUIRED_TRACES.join(', ')} ` +
      'on a device (see __fixtures__/README.md) to turn this into a real test.'
  );
  process.exit(0);
}

traces.forEach(({ name, trace }) => {
  assert.ok(Array.isArray(trace.accelerometer), `${name}: needs an accelerometer array`);
  assert.ok(trace.expect && typeof trace.expect.qualifies === 'boolean', `${name}: needs expect.qualifies`);

  const { burst, reading } = classify(trace);
  assert.ok(burst, `${name}: the capture is too short to align (needs >= 16 samples on a shared grid)`);

  if (!trace.expect.qualifies) {
    assert.ok(
      reading && reading.rejected,
      `${name}: expected the window to be REJECTED, but the classifier produced ${JSON.stringify(reading)}`
    );
    console.log(`  ${name}: correctly rejected (${reading.rejectReason})`);
    return;
  }

  assert.ok(reading && !reading.rejected, `${name}: expected a reading, but the window was rejected`);

  if (Number.isFinite(trace.expect.minIndex)) {
    assert.ok(
      reading.index >= trace.expect.minIndex,
      `${name}: index ${reading.index} below expected minimum ${trace.expect.minIndex}`
    );
  }
  if (Number.isFinite(trace.expect.maxIndex)) {
    assert.ok(
      reading.index <= trace.expect.maxIndex,
      `${name}: index ${reading.index} above expected maximum ${trace.expect.maxIndex}`
    );
  }
  if (Number.isFinite(trace.expect.frequencyHzNear)) {
    const tolerance = trace.expect.frequencyToleranceHz || 2;
    assert.ok(
      Math.abs(reading.frequencyHz - trace.expect.frequencyHzNear) <= tolerance,
      `${name}: frequency ${reading.frequencyHz}Hz not within ${tolerance}Hz of ${trace.expect.frequencyHzNear}Hz`
    );
  }

  console.log(
    `  ${name}: index ${reading.index} at ${reading.frequencyHz}Hz, confidence ${reading.confidence}, sensors ${reading.sensors.join('+')}`
  );
});

const captured = traces.map(({ trace }, i) => trace.label || traces[i].name.replace('.json', ''));
const missing = REQUIRED_TRACES.filter((required) => !captured.includes(required));
if (missing.length) {
  console.log(`tremorTraces.check.js: PARTIAL — still missing: ${missing.join(', ')}`);
} else {
  console.log('tremorTraces.check.js: OK');
}
