const assert = require('assert');
const {
  computeSubScores,
  computeStruggleScore,
  buildStateSample,
  computeTrend,
  shouldChangeAdaptation,
  foldIntoHourly,
  foldIntoDaily,
  seedBaselineFromMiniGames,
  MIN_DWELL_BEFORE_INCREASE_MS,
  MIN_DWELL_BEFORE_DECREASE_MS,
} = require('../userStateScoring');
const realAggregate = require('../../../mascot_mini_games_docs/output_salma.json');

const MINUTE = 60000;

// --- the zero-interaction guard ------------------------------------------------

// A window where the user only read: no NaN anywhere, and an honest zero.
const empty = computeSubScores({ motor: {}, visual: {}, cognitive: {} }, null);
['motor', 'visual', 'cognitive'].forEach((axis) => {
  assert.strictEqual(empty[axis].score, 0, `${axis} must be exactly 0, never NaN`);
  assert.strictEqual(empty[axis].measured, 0, `${axis} must report that nothing was measured`);
});
const emptyStruggle = computeStruggleScore(empty);
assert.strictEqual(emptyStruggle, 0, 'a read-only window scores exactly 0');
assert.ok(Number.isFinite(emptyStruggle), 'and is a finite number, not NaN');
assert.strictEqual(computeStruggleScore(null), 0, 'missing sub-scores never divide by zero');
assert.strictEqual(computeStruggleScore({}), 0);

// --- severity ------------------------------------------------------------------

const struggling = computeSubScores(
  {
    motor: { misTapRate: 3, rapidRetapRate: 3, tapJitterP90Px: 12, hitOffsetP90Norm: 0.8, targetSizePxP10: 20 },
    visual: { zoomRate: 4, sustainedZoomRatio: 1, meanScaleTimeWeighted: 2.5, tappedFontSizePxP10: 11 },
    cognitive: { scrollBacktrackRate: 6, hesitationRate: 4, timeToFirstInteractionMs: 6000, navChurnRate: 3, voiceFallbackRate: 2 },
  },
  null
);
assert.strictEqual(struggling.motor.score, 1, 'all references at their bad value is a full score');
assert.strictEqual(struggling.visual.score, 1);
assert.strictEqual(struggling.cognitive.score, 1);
assert.strictEqual(computeStruggleScore(struggling), 1);

const comfortable = computeSubScores(
  { motor: { misTapRate: 0, tapJitterP90Px: 0, targetSizePxP10: 60 }, visual: {}, cognitive: {} },
  null
);
assert.strictEqual(comfortable.motor.score, 0, 'a precise user on big targets scores zero');

// Partial measurement only averages what exists rather than assuming zeros.
const partial = computeSubScores({ motor: { misTapRate: 3 }, visual: {}, cognitive: {} }, null);
assert.strictEqual(partial.motor.measured, 1);
assert.strictEqual(partial.motor.score, 1, 'one bad measured component is not diluted by unmeasured ones');

// --- deviation from the user's own baseline ------------------------------------

const withBaseline = computeSubScores(
  { motor: { misTapRate: 2 }, visual: {}, cognitive: {} },
  { signals: { motor: { misTapRate: { median: 1, mad: 0.2 } } } }
);
assert.ok(withBaseline.motor.deviation > 0.5, 'well above this user’s own median reads as a positive deviation');
const belowBaseline = computeSubScores(
  { motor: { misTapRate: 0.5 }, visual: {}, cognitive: {} },
  { signals: { motor: { misTapRate: { median: 1, mad: 0.2 } } } }
);
assert.ok(belowBaseline.motor.deviation < 0, 'better than their own median reads as negative');
assert.strictEqual(partial.motor.deviation, null, 'no baseline means no deviation, not a zero');

// --- sample assembly -----------------------------------------------------------

const signals = {
  motor: { misTapRate: 0.5, tapJitterP90Px: 3, tapCount: 4 },
  visual: { zoomRate: 0.5 },
  cognitive: { hesitationRate: 0.5 },
};

const withoutTremor = buildStateSample({ t: 1000, activeMs: 2 * MINUTE, signals });
assert.strictEqual('deviceTremorIndex' in withoutTremor.motor, false, 'an unmeasured tremor leaves no key behind');
assert.strictEqual('tremorConfidence' in withoutTremor.motor, false);
assert.strictEqual('tapCount' in withoutTremor.motor, false, 'internal counters do not reach the stored sample');
assert.strictEqual(withoutTremor.type, 'sample');
assert.strictEqual(withoutTremor.a11y.screenReader, false, 'a11y flags always present and boolean');
assert.ok(Number.isFinite(withoutTremor.struggleScore));

const withTremor = buildStateSample({
  t: 2000,
  activeMs: 2 * MINUTE,
  signals,
  tremor: { index: 0.4, frequencyHz: 6.5, confidence: 0.81 },
  sensors: ['accelerometer', 'gyroscope', 'touch'],
});
assert.strictEqual(withTremor.motor.deviceTremorIndex, 0.4);
assert.strictEqual(withTremor.motor.tremorConfidence, 0.81);
assert.ok(withTremor.motor.score > withoutTremor.motor.score, 'a tremor reading raises the motor score');

// --- trend ---------------------------------------------------------------------

function sampleAt(t, score, activeMs = 10 * MINUTE, profileId = null) {
  return {
    type: 'sample',
    t,
    activeMs,
    profileId,
    motor: { score },
    visual: { score },
    cognitive: { score },
    struggleScore: score,
  };
}

function series(scores, profileId = null) {
  return scores.map((score, i) => sampleAt(1000 + i * 10 * MINUTE, score, 10 * MINUTE, profileId));
}

const worsening = computeTrend(series([0.1, 0.1, 0.2, 0.2, 0.5, 0.5]), []);
assert.ok(worsening, 'enough evidence on both sides produces a trend');
assert.strictEqual(worsening.direction, 'worsening');
assert.strictEqual(worsening.struggleScore.recent, 0.5);
assert.strictEqual(worsening.struggleScore.previous, 0.2);
assert.strictEqual(worsening.axes.motor.direction, 'worsening');
assert.ok(worsening.confidence >= 0.4);
assert.strictEqual(worsening.adaptationRecommended, true);

const improving = computeTrend(series([0.5, 0.5, 0.4, 0.4, 0.1, 0.1]), []);
assert.strictEqual(improving.direction, 'improving');
assert.strictEqual(improving.adaptationRecommended, false, 'improving never recommends more adaptation');

const flat = computeTrend(series([0.3, 0.3, 0.3, 0.3, 0.3, 0.3]), []);
assert.strictEqual(flat.direction, 'flat');

assert.strictEqual(computeTrend([], []), null, 'no history means no trend');
assert.strictEqual(computeTrend(series([0.3]), []), null, 'one sample cannot be compared to anything');

// Time weighting: a long window must outweigh a short one.
const weighted = computeTrend(
  [
    sampleAt(1000, 0.2, 20 * MINUTE),
    sampleAt(1000 + 20 * MINUTE, 0.2, 20 * MINUTE),
    sampleAt(1000 + 40 * MINUTE, 0.9, 1 * MINUTE),
    sampleAt(1000 + 41 * MINUTE, 0.2, 19 * MINUTE),
  ],
  []
);
assert.ok(
  weighted.struggleScore.recent < 0.35,
  `one bad minute must not outweigh 19 good ones, got ${weighted.struggleScore.recent}`
);

// THE ADAPTATION CONFOUND: a profile change must never read as the user improving.
const acrossProfiles = [...series([0.8, 0.8, 0.8, 0.8], null), ...series([0.2, 0.2, 0.2, 0.2], 'big-targets')].map(
  (s, i) => ({ ...s, t: 1000 + i * 10 * MINUTE })
);
const scoped = computeTrend(acrossProfiles, []);
assert.strictEqual(scoped.profileId, 'big-targets', 'the trend scopes itself to the current profile');
assert.strictEqual(
  scoped.direction,
  'flat',
  'the drop caused by turning adaptation ON must not be reported as the user getting better'
);

// Aggregates stand in once samples have aged out.
function hourlyAt(hourStart, score) {
  return {
    type: 'aggregate',
    tier: 'hourly',
    hourStart,
    activeMs: 10 * MINUTE,
    profileId: null,
    motor: { score },
    visual: { score },
    cognitive: { score },
    struggleScore: score,
  };
}
const fromAggregates = computeTrend(
  [],
  [
    hourlyAt(1000, 0.2),
    hourlyAt(1000 + 3600000, 0.2),
    hourlyAt(1000 + 7200000, 0.6),
    hourlyAt(1000 + 10800000, 0.6),
  ]
);
assert.strictEqual(fromAggregates.direction, 'worsening', 'folded history still yields a direction');
assert.strictEqual(fromAggregates.axes.visual.direction, 'worsening', 'and keeps per-axis resolution');

// --- hysteresis ----------------------------------------------------------------

assert.strictEqual(shouldChangeAdaptation(null).change, false);
assert.strictEqual(shouldChangeAdaptation(worsening, { activeMsSinceChange: Infinity }).direction, 'increase');
assert.strictEqual(
  shouldChangeAdaptation(worsening, { activeMsSinceChange: MIN_DWELL_BEFORE_INCREASE_MS - 1 }).reason,
  'dwellNotMet',
  'adaptation cannot change again immediately'
);
assert.strictEqual(shouldChangeAdaptation(improving, { activeMsSinceChange: Infinity }).direction, 'decrease');
assert.strictEqual(
  shouldChangeAdaptation(improving, { activeMsSinceChange: MIN_DWELL_BEFORE_DECREASE_MS - 1 }).change,
  false,
  'removing help is held to a much longer dwell than adding it'
);
assert.strictEqual(shouldChangeAdaptation(flat, { activeMsSinceChange: Infinity }).reason, 'withinBand');
assert.strictEqual(
  shouldChangeAdaptation({ ...worsening, confidence: 0.1 }, {}).reason,
  'lowConfidence',
  'a thin comparison never moves the interface'
);

// --- folding -------------------------------------------------------------------

const hourly = foldIntoHourly([
  { type: 'sample', t: 1000, activeMs: 1 * MINUTE, profileId: null, motor: { score: 0.2, misTapRate: 1 }, visual: { score: 0.2 }, cognitive: { score: 0.2 }, struggleScore: 0.2 },
  { type: 'sample', t: 2000, activeMs: 3 * MINUTE, profileId: null, motor: { score: 0.6, misTapRate: 3 }, visual: { score: 0.6 }, cognitive: { score: 0.6 }, struggleScore: 0.6 },
]);
assert.strictEqual(hourly.length, 1, 'both samples land in the same hour');
assert.strictEqual(hourly[0].sampleCount, 2, 'count is preserved');
assert.strictEqual(hourly[0].activeMs, 4 * MINUTE, 'active time is summed');
assert.strictEqual(hourly[0].struggleScore, 0.5, 'the mean is weighted by active time, not by sample count');
assert.strictEqual(hourly[0].motor.score, 0.5, 'axis scores survive folding');
assert.strictEqual(hourly[0].motor.misTapRate, 2.5, 'and so does the underlying field set');
assert.strictEqual(hourly[0].tremorDetectedRate, null, 'no tremor readings means no rate to report');

const withTremorFold = foldIntoHourly([
  { type: 'sample', t: 1000, activeMs: MINUTE, motor: { score: 0.2, deviceTremorIndex: 0 }, struggleScore: 0.2 },
  { type: 'sample', t: 2000, activeMs: MINUTE, motor: { score: 0.2, deviceTremorIndex: 0.4 }, struggleScore: 0.2 },
]);
assert.strictEqual(withTremorFold[0].tremorDetectedRate, 0.5, 'one of two qualified windows showed tremor');

const daily = foldIntoDaily([
  { type: 'aggregate', tier: 'hourly', hourStart: 0, activeMs: 2 * MINUTE, sampleCount: 5, motor: { score: 0.2 }, struggleScore: 0.2 },
  { type: 'aggregate', tier: 'hourly', hourStart: 3600000, activeMs: 2 * MINUTE, sampleCount: 5, motor: { score: 0.4 }, struggleScore: 0.4 },
]);
assert.strictEqual(daily.length, 1);
assert.strictEqual(daily[0].tier, 'daily');
assert.strictEqual(daily[0].sampleCount, 10, 'counts accumulate through both tiers');
assert.strictEqual(daily[0].struggleScore, 0.3);

// --- baseline from the real captured mini-games session -------------------------

const baseline = seedBaselineFromMiniGames(realAggregate);
assert.ok(baseline, 'the real aggregate produces a baseline');
assert.strictEqual(baseline.source, 'mini-games');
assert.strictEqual(baseline.sessionId, 'a627ba7c-e59c-4e77-9151-b2254fe81a4d');
assert.deepStrictEqual(baseline.coverage, { gamesPlayed: 4, gamesSkipped: 0 });
assert.strictEqual(baseline.motor.tremorDetected, true, 'the tilt game detected a tremor for this user');
assert.strictEqual(baseline.motor.tremorAmplitudeDeg, 8.458);
assert.strictEqual(baseline.motor.tremorFrequencyHz, 5.5);
assert.strictEqual(baseline.motor.dragPrecision, 0.694);
assert.strictEqual(baseline.visual.readingComfortScore, 0.173);
assert.strictEqual(baseline.cognitive.readingAccuracy, 0.333);
assert.strictEqual(baseline.cognitive.fatigueFlag, true);
assert.ok(baseline.priors.motor > 0.4 && baseline.priors.motor < 0.6, `motor prior out of range: ${baseline.priors.motor}`);
assert.ok(baseline.priors.visual > 0.6 && baseline.priors.visual < 0.75, `visual prior out of range: ${baseline.priors.visual}`);
assert.ok(baseline.priors.cognitive > 0.5 && baseline.priors.cognitive < 0.7);

assert.ok(!JSON.stringify(baseline).includes('NaN'), 'no NaN may leak into a stored baseline');

// A fully skipped onboarding must degrade honestly, not invent a neutral user.
const skippedAggregate = {
  sessionId: 'skipped',
  completedAt: 123,
  games: realAggregate.games.map((g) => ({ ...g, completed: false, skipped: true, data: {} })),
};
const skippedBaseline = seedBaselineFromMiniGames(skippedAggregate);
assert.deepStrictEqual(skippedBaseline.coverage, { gamesPlayed: 0, gamesSkipped: 4 });
assert.deepStrictEqual(skippedBaseline.motor, {}, 'skipped games contribute no motor fields');
assert.strictEqual(skippedBaseline.priors.motor, null, 'and no fabricated prior');
assert.strictEqual(skippedBaseline.priors.visual, null);
assert.strictEqual(seedBaselineFromMiniGames(null), null);

console.log('userStateScoring.check.js: OK');
