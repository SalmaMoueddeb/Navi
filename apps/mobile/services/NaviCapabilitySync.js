/**
 * NAVI — turn on-device measurements into `capabilities` rows.
 *
 * The app measures the user two ways: four controlled mini-games at onboarding,
 * and passive observation while they use the app. Both feed the same seven rows
 * of `capability_types`. This module is the only place that knows how a local
 * measurement becomes a database value.
 *
 * Three traps this file exists to avoid:
 *
 * `worsening` IS NOT A VALID TREND. computeTrend speaks in struggle-space and
 * returns improving | worsening | flat | unknown; the schema's CHECK accepts
 * only improving | stable | declining. Every row would be rejected without the
 * translation below — and it is a translation, not a rename: the trend column
 * describes THE USER, so struggle going up means the user is `declining`,
 * whichever direction the underlying number moved.
 *
 * EVERY VALUE MUST LAND IN 0..1. capability_types declares min 0 / max 1 for
 * all seven. The mini-games' tremorAmplitude is in DEGREES (a real capture
 * recorded 8.458), so posting it raw would put an out-of-range value in a
 * column the rest of the system reads as a ratio. It is converted with the same
 * INDEX_MIN_DEG..INDEX_MAX_DEG mapping the passive detector already uses, so a
 * tremor measured in a game and a tremor measured in the background are
 * comparable numbers rather than two different scales sharing one row.
 *
 * A MISSING MEASUREMENT IS OMITTED, NOT ZEROED. A skipped game means "we don't
 * know", and 0 in a column where 0 is a meaningful reading would be recorded as
 * confident knowledge of the worst case.
 */

const { INDEX_MIN_DEG, INDEX_MAX_DEG } = require('./calculations/tremorDetection');

const AUTO_DETECT_SOURCE = 'agent1_autodetect';
const MINI_GAMES_SOURCE = 'agent2_minigames';

// The exact set the schema's CHECK constraint accepts.
const VALID_TRENDS = new Set(['improving', 'stable', 'declining']);

function clamp01(value) {
  if (!Number.isFinite(value)) return null;
  return Math.max(0, Math.min(1, value));
}

function round3(value) {
  return Math.round(value * 1000) / 1000;
}

/**
 * computeTrend's direction, in terms of the user rather than the number.
 *
 * `worsening` means the struggle score rose, which is the user doing worse —
 * `declining` — regardless of whether the capability it feeds is one where
 * higher is better.
 */
function toSchemaTrend(direction) {
  if (direction === 'worsening') return 'declining';
  if (direction === 'improving') return 'improving';
  // `flat`, `unknown`, undefined: no evidence of movement is not movement.
  return 'stable';
}

function axisTrend(trend, axis) {
  if (!trend || !trend.axes || !trend.axes[axis]) return 'stable';
  return toSchemaTrend(trend.axes[axis].direction);
}

function push(rows, name, value, trend) {
  const clamped = clamp01(value);
  if (clamped === null) return;
  rows.push({
    name,
    value: round3(clamped),
    trend: VALID_TRENDS.has(trend) ? trend : 'stable',
  });
}

/**
 * Degrees of tilt RMS onto the 0..1 tremor index.
 *
 * Reuses the passive detector's own bounds rather than inventing a second
 * scale — below the detection threshold is a flat 0, not a small positive
 * number, because "no tremor found" is not "a little tremor".
 */
function tremorIndexFromAmplitudeDeg(amplitudeDeg) {
  if (!Number.isFinite(amplitudeDeg)) return null;
  if (amplitudeDeg < INDEX_MIN_DEG) return 0;
  return clamp01((amplitudeDeg - INDEX_MIN_DEG) / (INDEX_MAX_DEG - INDEX_MIN_DEG));
}

/**
 * The motor axis score, as precision rather than as struggle.
 *
 * `motor.score` is the composite the passive detector already computes from
 * mis-taps, rapid re-taps, tap jitter, hit offset and the size of the targets
 * the user goes for — which is exactly "how unsteadily is this person touching
 * the screen". It is scored in struggle-space like every other axis (higher is
 * worse), while `motor_precision` is declared `higher_is_better` in
 * capability_types, so it is inverted here.
 *
 * WHY IT CONSULTS `measured`. `scoreAxis` returns 0 for an axis with no
 * measurable component, which is the right answer for a struggle score — the
 * user was present and nothing went wrong — but inverting it would post a
 * confident 1.0, "perfect precision", from having observed nothing at all. That
 * is the one thing this module's header says never to do. A sample from before
 * `measured` was carried through has it undefined, and is omitted for the same
 * reason.
 *
 * Reuses the composite rather than re-deriving precision from a subset of the
 * signals, so this row and the on-device adaptation in localAdaptation.js are
 * always reading the same number.
 */
function passiveMotorPrecision(motor) {
  if (!motor || !motor.measured) return null;
  if (!Number.isFinite(motor.score)) return null;
  return 1 - motor.score;
}

/**
 * Passive observation → capability rows.
 *
 * `sample` is one buildStateSample output; `trend` is the matching computeTrend
 * result, or null when there is not yet enough history to say (in which case
 * every row is `stable`, which is the honest answer).
 */
function capabilitiesFromStateSample(sample, trend = null) {
  if (!sample) return [];
  const rows = [];

  push(rows, 'tremor_index', sample.motor && sample.motor.deviceTremorIndex, axisTrend(trend, 'motor'));
  push(rows, 'motor_precision', passiveMotorPrecision(sample.motor), axisTrend(trend, 'motor'));
  push(rows, 'visual_zoom_reliance', sample.visual && sample.visual.score, axisTrend(trend, 'visual'));
  push(rows, 'cognitive_load_index', sample.cognitive && sample.cognitive.score, axisTrend(trend, 'cognitive'));
  push(rows, 'struggle_score_composite', sample.struggleScore, toSchemaTrend(trend && trend.direction));

  return rows;
}

function findGameData(aggregate, gameId) {
  if (!aggregate || !Array.isArray(aggregate.games)) return null;
  const game = aggregate.games.find((g) => g && g.gameId === gameId);
  // A skipped game carries an empty `data` — treat it as absent, not as zero.
  if (!game || game.skipped || !game.completed || !game.data) return null;
  return game.data;
}

/**
 * Controlled mini-game results → capability rows.
 *
 * Always `stable`: these are a single measurement under test conditions, with
 * nothing to compare against. Claiming a direction from one reading would be
 * inventing evidence.
 */
function capabilitiesFromMiniGames(aggregate) {
  const rows = [];

  const followPath = findGameData(aggregate, 'follow-path');
  const reading = findGameData(aggregate, 'reading-challenge');
  const pattern = findGameData(aggregate, 'pattern-detective');
  const tilt = findGameData(aggregate, 'tilt-labyrinth');

  if (followPath) push(rows, 'motor_precision', followPath.dragPrecision, 'stable');
  if (reading) push(rows, 'reading_comfort', reading.readingComfortScore, 'stable');
  if (pattern) push(rows, 'detail_processing_affinity', pattern.detailProcessingAffinity, 'stable');
  if (tilt) push(rows, 'tremor_index', tremorIndexFromAmplitudeDeg(tilt.tremorAmplitude), 'stable');

  return rows;
}

/**
 * Has anything moved enough to be worth a network request?
 *
 * The cheap local half of the hybrid filter: the server still makes the
 * authoritative call by comparing against what is actually persisted (which may
 * have been written by the browser extension since we last looked). This only
 * exists to avoid waking the radio for a reading nobody would act on.
 */
const SIGNIFICANT_DELTA = 0.05;

function isWorthSending(rows, lastSentRows) {
  if (!Array.isArray(rows) || !rows.length) return false;
  if (!Array.isArray(lastSentRows) || !lastSentRows.length) return true;

  const previous = new Map(lastSentRows.map((row) => [row.name, row]));
  return rows.some((row) => {
    const before = previous.get(row.name);
    if (!before) return true;
    if (before.trend !== row.trend) return true;
    return Math.abs(before.value - row.value) >= SIGNIFICANT_DELTA;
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
  toSchemaTrend,
  isWorthSending,
  buildSyncPayload,
  AUTO_DETECT_SOURCE,
  MINI_GAMES_SOURCE,
  SIGNIFICANT_DELTA,
  VALID_TRENDS,
};
