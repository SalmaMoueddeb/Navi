/**
 * NAVI — turn on-device measurements into `capabilities` rows.
 *
 * Allowlist (9): motor_precision, tremor_index, touch_accuracy, reaction_time_ms,
 * reading_comfort, visual_zoom_reliance, mistap_rate, zoom_rate, hesitation_rate.
 */

const { INDEX_MIN_DEG, INDEX_MAX_DEG } = require('./calculations/tremorDetection');

const AUTO_DETECT_SOURCE = 'agent1_autodetect';
const MINI_GAMES_SOURCE = 'agent2_minigames';
const EXTENSION_SOURCE = 'extension_autodetect';

const VALID_TRENDS = new Set(['improving', 'stable', 'declining']);

/** Capability names and how to clamp values before sync. */
const CAP_SPECS = {
  motor_precision: { min: 0, max: 1 },
  tremor_index: { min: 0, max: 1 },
  touch_accuracy: { min: 0, max: 1 },
  reaction_time_ms: { min: 0, max: 3000 },
  reading_comfort: { min: 0, max: 1 },
  visual_zoom_reliance: { min: 0, max: 1 },
  mistap_rate: { min: 0, max: 1 },
  zoom_rate: { min: 0, max: 1 },
  hesitation_rate: { min: 0, max: 1 },
};

const ALLOWED_NAMES = new Set(Object.keys(CAP_SPECS));

const SIGNIFICANT_DELTA = 0.05;
const REACTION_DELTA_MS = 50;

function clampValue(name, value) {
  if (!Number.isFinite(value)) return null;
  const spec = CAP_SPECS[name];
  if (!spec) return null;
  return Math.max(spec.min, Math.min(spec.max, value));
}

function round3(value) {
  return Math.round(value * 1000) / 1000;
}

function toSchemaTrend(direction) {
  if (direction === 'worsening') return 'declining';
  if (direction === 'improving') return 'improving';
  return 'stable';
}

function axisTrend(trend, axis) {
  if (!trend || !trend.axes || !trend.axes[axis]) return 'stable';
  return toSchemaTrend(trend.axes[axis].direction);
}

function push(rows, name, value, trend) {
  if (!ALLOWED_NAMES.has(name)) return;
  const clamped = clampValue(name, value);
  if (clamped === null) return;
  const out = name === 'reaction_time_ms' ? Math.round(clamped) : round3(clamped);
  rows.push({
    name,
    value: out,
    trend: VALID_TRENDS.has(trend) ? trend : 'stable',
  });
}

function tremorIndexFromAmplitudeDeg(amplitudeDeg) {
  if (!Number.isFinite(amplitudeDeg)) return null;
  if (amplitudeDeg < INDEX_MIN_DEG) return 0;
  return Math.max(
    0,
    Math.min(1, (amplitudeDeg - INDEX_MIN_DEG) / (INDEX_MAX_DEG - INDEX_MIN_DEG))
  );
}

function passiveMotorPrecision(motor) {
  if (!motor || !motor.measured) return null;
  if (!Number.isFinite(motor.score)) return null;
  return 1 - motor.score;
}

/**
 * Hit rate + inverse offset when enough taps were observed.
 */
function touchAccuracyFromMotor(motor) {
  if (!motor) return null;
  const taps = Number(motor.tapCount) || 0;
  const misses = Number(motor.misTapCount) || 0;
  const total = taps + misses;
  if (total < 5) return null;
  let accuracy = taps / total;
  const offset = motor.hitOffsetP90Norm;
  if (Number.isFinite(offset)) {
    accuracy = 0.6 * accuracy + 0.4 * (1 - Math.max(0, Math.min(1, offset)));
  }
  return Math.max(0, Math.min(1, accuracy));
}

function reactionTimeFromSample(sample) {
  const ms = sample && sample.motor && sample.motor.firstTapAfterNavMs;
  if (!Number.isFinite(ms)) return null;
  return Math.max(0, Math.min(3000, ms));
}

function capabilitiesFromStateSample(sample, trend = null) {
  if (!sample) return [];
  const rows = [];
  const motor = sample.motor || {};

  push(rows, 'tremor_index', motor.deviceTremorIndex, axisTrend(trend, 'motor'));
  push(rows, 'motor_precision', passiveMotorPrecision(motor), axisTrend(trend, 'motor'));
  push(rows, 'touch_accuracy', touchAccuracyFromMotor(motor), axisTrend(trend, 'motor'));
  push(rows, 'reaction_time_ms', reactionTimeFromSample(sample), axisTrend(trend, 'motor'));
  push(
    rows,
    'visual_zoom_reliance',
    sample.visual && sample.visual.score,
    axisTrend(trend, 'visual')
  );

  return rows;
}

function findGameData(aggregate, gameId) {
  if (!aggregate || !Array.isArray(aggregate.games)) return null;
  const game = aggregate.games.find((g) => g && g.gameId === gameId);
  if (!game || game.skipped || !game.completed || !game.data) return null;
  return game.data;
}

function capabilitiesFromMiniGames(aggregate) {
  const rows = [];
  const followPath = findGameData(aggregate, 'follow-path');
  const reading = findGameData(aggregate, 'reading-challenge');
  const tilt = findGameData(aggregate, 'tilt-labyrinth');

  if (followPath) {
    push(rows, 'motor_precision', followPath.dragPrecision, 'stable');
    if (Number.isFinite(followPath.accuracy)) {
      push(rows, 'touch_accuracy', followPath.accuracy, 'stable');
    }
  }
  if (reading) push(rows, 'reading_comfort', reading.readingComfortScore, 'stable');
  if (tilt) {
    push(rows, 'tremor_index', tremorIndexFromAmplitudeDeg(tilt.tremorAmplitude), 'stable');
    if (Number.isFinite(tilt.reactionLatency)) {
      push(rows, 'reaction_time_ms', tilt.reactionLatency * 1000, 'stable');
    }
  }

  return rows;
}

function isWorthSending(rows, lastSentRows) {
  if (!Array.isArray(rows) || !rows.length) return false;
  if (!Array.isArray(lastSentRows) || !lastSentRows.length) return true;

  const previous = new Map(lastSentRows.map((row) => [row.name, row]));
  return rows.some((row) => {
    const before = previous.get(row.name);
    if (!before) return true;
    if (before.trend !== row.trend) return true;
    const delta =
      row.name === 'reaction_time_ms' ? REACTION_DELTA_MS : SIGNIFICANT_DELTA;
    return Math.abs(before.value - row.value) >= delta;
  });
}

function buildSyncPayload({ source, capabilities, userId = null }) {
  return {
    source,
    ...(userId && { userId }),
    capabilities,
  };
}

module.exports = {
  capabilitiesFromStateSample,
  capabilitiesFromMiniGames,
  tremorIndexFromAmplitudeDeg,
  touchAccuracyFromMotor,
  toSchemaTrend,
  isWorthSending,
  buildSyncPayload,
  clampValue,
  CAP_SPECS,
  ALLOWED_NAMES,
  AUTO_DETECT_SOURCE,
  MINI_GAMES_SOURCE,
  EXTENSION_SOURCE,
  SIGNIFICANT_DELTA,
  REACTION_DELTA_MS,
  VALID_TRENDS,
};
