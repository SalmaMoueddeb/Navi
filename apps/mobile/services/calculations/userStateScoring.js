/**
 * Scoring, trend and retention for the user-state history.
 *
 * Three design constraints drive everything here:
 *
 * 1. ZERO INTERACTION IS NOT ZERO DIFFICULTY, BUT IT IS A REAL ZERO SCORE.
 *    A window where the user only read must never produce NaN, and must never
 *    invent a measurement. Components that were not measured are skipped; if
 *    nothing at all was measured the score is exactly 0.
 *
 * 2. ADAPTATION CONTAMINATES THE TREND IT DRIVES.
 *    Once targets get bigger, mis-taps fall because the UI changed, not because
 *    the user improved. Comparing across that boundary would read as "getting
 *    better" and withdraw the help, which oscillates. So every comparison is
 *    scoped to a single `profileId`, and crossing profiles is a different
 *    question (adaptation efficacy) that this function refuses to answer.
 *
 * 3. TIME, NOT SAMPLE COUNT, IS THE UNIT.
 *    Samples are emitted per tick of ACTIVE time but a busy stretch produces
 *    denser evidence, so every mean is weighted by `activeMs`.
 */

const AXES = ['motor', 'visual', 'cognitive'];

// Blend weights for the headline score. Motor leads because it is the axis with
// the most reliable signals (touch-derived, no page cooperation needed).
const AXIS_WEIGHTS = { motor: 0.4, visual: 0.3, cognitive: 0.3 };

// Absolute references used when the user has no baseline yet: the value at
// which a signal is considered fully "bad" (or the good/bad pair where a
// smaller number is the worse one).
const REFERENCES = {
  motor: {
    misTapRate: { bad: 3 },
    rapidRetapRate: { bad: 3 },
    tapJitterP90Px: { bad: 12 },
    hitOffsetP90Norm: { bad: 0.8 },
    targetSizePxP10: { good: 60, bad: 20 },
    deviceTremorIndex: { bad: 1 },
  },
  visual: {
    zoomRate: { bad: 4 },
    sustainedZoomRatio: { bad: 1 },
    meanScaleTimeWeighted: { good: 1, bad: 2.5 },
    tappedFontSizePxP10: { good: 20, bad: 11 },
  },
  cognitive: {
    scrollBacktrackRate: { bad: 6 },
    hesitationRate: { bad: 4 },
    timeToFirstInteractionMs: { bad: 6000 },
    navChurnRate: { bad: 3 },
    voiceFallbackRate: { bad: 2 },
  },
};

// Trend thresholds. Deliberately asymmetric: help is added on a smaller signal
// than it is taken away on, and removal needs a much longer settled period.
const WORSENING_DELTA = 0.08;
const IMPROVING_DELTA = -0.15;
const FLAT_BAND = 0.05;
const MIN_TREND_CONFIDENCE = 0.4;
const MIN_DWELL_BEFORE_INCREASE_MS = 5 * 60000;
const MIN_DWELL_BEFORE_DECREASE_MS = 30 * 60000;
const DEFAULT_TREND_WINDOW_MS = 20 * 60000;

const HOUR_MS = 3600000;
const DAY_MS = 86400000;

// The leaf fields folded into aggregates. Aggregates carry the SAME field set as
// samples so a trend computed on old data can still see every axis, rather than
// collapsing to a single average.
const FOLD_FIELDS = [
  'struggleScore',
  'motor.score',
  'motor.misTapRate',
  'motor.rapidRetapRate',
  'motor.tapJitterP90Px',
  'motor.tapDurationP50Ms',
  'motor.hitOffsetP90Norm',
  'motor.targetSizePxP10',
  'motor.deviceTremorIndex',
  'visual.score',
  'visual.zoomRate',
  'visual.meanScaleTimeWeighted',
  'visual.maxScale',
  'visual.sustainedZoomRatio',
  'visual.tappedFontSizePxP10',
  'cognitive.score',
  'cognitive.scrollBacktrackRate',
  'cognitive.hesitationRate',
  'cognitive.timeToFirstInteractionMs',
  'cognitive.navChurnRate',
  'cognitive.voiceFallbackRate',
];

function clamp01(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function round(value, places) {
  if (!Number.isFinite(value)) return null;
  const factor = Math.pow(10, places);
  return Math.round(value * factor) / factor;
}

function getPath(object, path) {
  return path.split('.').reduce((node, key) => (node && node[key] !== undefined ? node[key] : undefined), object);
}

function setPath(object, path, value) {
  const keys = path.split('.');
  const last = keys.pop();
  const parent = keys.reduce((node, key) => {
    if (!node[key]) node[key] = {};
    return node[key];
  }, object);
  parent[last] = value;
}

function normalise(value, reference) {
  if (!Number.isFinite(value) || !reference) return null;
  if (reference.good !== undefined) {
    const span = reference.good - reference.bad;
    if (span === 0) return null;
    return clamp01((reference.good - value) / span);
  }
  if (!reference.bad) return null;
  return clamp01(value / reference.bad);
}

/**
 * Deviation from the user's own history, when the store has learned one.
 *
 * Absolute severity is not comparable between users: a rate that is alarming for
 * one person is an ordinary Tuesday for another. `baseline.signals` holds a
 * median and MAD per signal key, learned from that user's own early samples, and
 * the robust z-score is squashed into -1..1 so one wild window cannot dominate.
 */
function deviationFromBaseline(values, baselineSignals) {
  if (!baselineSignals) return null;
  const scores = [];
  Object.keys(values).forEach((key) => {
    const value = values[key];
    const reference = baselineSignals[key];
    if (!Number.isFinite(value) || !reference || !Number.isFinite(reference.median)) return;
    const spread = Number.isFinite(reference.mad) && reference.mad > 0 ? 1.4826 * reference.mad : 0;
    if (spread <= 0) return;
    const z = (value - reference.median) / spread;
    scores.push(z / (1 + Math.abs(z)));
  });
  if (!scores.length) return null;
  return round(scores.reduce((a, b) => a + b, 0) / scores.length, 3);
}

function scoreAxis(axis, values, baseline) {
  const references = REFERENCES[axis];
  const components = [];
  Object.keys(references).forEach((key) => {
    const normalised = normalise(values[key], references[key]);
    if (normalised !== null) components.push(normalised);
  });

  return {
    // No measurable component is a genuine zero, not a missing value: the user
    // was present and nothing went wrong.
    score: components.length ? round(components.reduce((a, b) => a + b, 0) / components.length, 3) : 0,
    measured: components.length,
    deviation: deviationFromBaseline(values, baseline && baseline.signals && baseline.signals[axis]),
  };
}

/**
 * Score the three axes separately. Blending them would lose the only thing that
 * makes the reading actionable: which kind of help to turn on.
 */
function computeSubScores(signals, baseline) {
  const result = {};
  AXES.forEach((axis) => {
    result[axis] = scoreAxis(axis, (signals && signals[axis]) || {}, baseline);
  });
  return result;
}

function computeStruggleScore(subScores) {
  let total = 0;
  let weight = 0;
  AXES.forEach((axis) => {
    const axisScore = subScores && subScores[axis];
    if (!axisScore || !axisScore.measured) return;
    total += axisScore.score * AXIS_WEIGHTS[axis];
    weight += AXIS_WEIGHTS[axis];
  });
  if (weight <= 0) return 0;
  return round(total / weight, 3);
}

/**
 * Assemble one stored sample.
 *
 * Tremor fields are attached only when a burst actually qualified. A window
 * where the phone was flat on a table, or the user was walking, carries no
 * tremor keys at all rather than a zero that reads like "measured, and calm".
 */
function buildStateSample({
  t,
  activeMs,
  changed = true,
  profileId = null,
  lowPower = false,
  fontScale = 1,
  a11y = {},
  surfaces = [],
  sensors = [],
  signals,
  tremor = null,
  baseline = null,
}) {
  const merged = {
    motor: { ...((signals && signals.motor) || {}) },
    visual: { ...((signals && signals.visual) || {}) },
    cognitive: { ...((signals && signals.cognitive) || {}) },
  };
  // Keep tapCount / misTapCount for capability sync (touch_accuracy).

  if (tremor) {
    merged.motor.deviceTremorIndex = tremor.index;
    merged.motor.tremorFrequencyHz = tremor.frequencyHz;
    merged.motor.tremorConfidence = tremor.confidence;
    if (tremor.rejectReason) merged.motor.tremorRejectReason = tremor.rejectReason;
  }

  const subScores = computeSubScores(merged, baseline);
  AXES.forEach((axis) => {
    merged[axis].score = subScores[axis].score;
    // `measured` travels with the score because the two are only meaningful
    // together: `score` is 0 both for a user nothing went wrong for and for an
    // axis nothing was observed on. computeStruggleScore already relies on the
    // distinction to skip unmeasured axes; NaviCapabilitySync needs it for the
    // same reason, and it was previously computed and then dropped here.
    merged[axis].measured = subScores[axis].measured;
    if (subScores[axis].deviation !== null) merged[axis].deviation = subScores[axis].deviation;
  });

  return {
    type: 'sample',
    t,
    activeMs,
    changed,
    profileId,
    lowPower,
    fontScale,
    a11y: {
      screenReader: !!a11y.screenReader,
      boldText: !!a11y.boldText,
      reduceMotion: !!a11y.reduceMotion,
    },
    surfaces,
    sensors,
    motor: merged.motor,
    visual: merged.visual,
    cognitive: merged.cognitive,
    struggleScore: computeStruggleScore(subScores),
  };
}

function weightedMean(entries, path) {
  let total = 0;
  let weight = 0;
  entries.forEach((entry) => {
    const value = getPath(entry, path);
    const w = Number.isFinite(entry.activeMs) && entry.activeMs > 0 ? entry.activeMs : 0;
    if (!Number.isFinite(value) || w <= 0) return;
    total += value * w;
    weight += w;
  });
  if (weight <= 0) return null;
  return total / weight;
}

function totalActiveMs(entries) {
  return entries.reduce((sum, e) => sum + (Number.isFinite(e.activeMs) ? e.activeMs : 0), 0);
}

function directionOf(delta) {
  if (!Number.isFinite(delta)) return 'unknown';
  if (delta > FLAT_BAND) return 'worsening';
  if (delta < -FLAT_BAND) return 'improving';
  return 'flat';
}

/**
 * Split newest-first into two comparable halves by ACTIVE TIME, not by count.
 */
function splitByActiveTime(ordered, budgetMs) {
  const newestFirst = [...ordered].reverse();
  const recent = [];
  const previous = [];
  let accumulated = 0;

  newestFirst.forEach((entry) => {
    const ms = Number.isFinite(entry.activeMs) ? entry.activeMs : 0;
    if (accumulated < budgetMs) {
      recent.push(entry);
      accumulated += ms;
    } else if (totalActiveMs(previous) < budgetMs) {
      previous.push(entry);
    }
  });

  return { recent, previous };
}

/**
 * Is the user getting better or worse?
 *
 * Only compares like with like: same adaptation profile, weighted by active
 * time, and falling back to hourly/daily aggregates once full-resolution
 * samples have aged out (they carry the same fields, so nothing is lost but
 * resolution). Returns null when there is not enough evidence on both sides —
 * an honest "don't know" rather than a coin flip.
 */
function computeTrend(samples, aggregates, options = {}) {
  const windowActiveMs = options.windowActiveMs || DEFAULT_TREND_WINDOW_MS;
  const pool = [...(Array.isArray(samples) ? samples : []), ...(Array.isArray(aggregates) ? aggregates : [])]
    .filter((entry) => entry && Number.isFinite(entry.activeMs))
    .sort((a, b) => (a.t || a.hourStart || a.dayStart || 0) - (b.t || b.hourStart || b.dayStart || 0));

  if (pool.length < 2) return null;

  const profileId = pool[pool.length - 1].profileId !== undefined ? pool[pool.length - 1].profileId : null;
  const scoped = pool.filter((entry) => (entry.profileId !== undefined ? entry.profileId : null) === profileId);
  if (scoped.length < 2) return null;

  const { recent, previous } = splitByActiveTime(scoped, windowActiveMs);
  const recentMs = totalActiveMs(recent);
  const previousMs = totalActiveMs(previous);
  if (!recent.length || !previous.length || recentMs <= 0 || previousMs <= 0) return null;

  const axes = {};
  AXES.forEach((axis) => {
    const recentScore = weightedMean(recent, `${axis}.score`);
    const previousScore = weightedMean(previous, `${axis}.score`);
    if (recentScore === null || previousScore === null) {
      axes[axis] = { recent: null, previous: null, delta: null, direction: 'unknown' };
      return;
    }
    const delta = recentScore - previousScore;
    axes[axis] = {
      recent: round(recentScore, 3),
      previous: round(previousScore, 3),
      delta: round(delta, 3),
      direction: directionOf(delta),
    };
  });

  const recentStruggle = weightedMean(recent, 'struggleScore');
  const previousStruggle = weightedMean(previous, 'struggleScore');
  if (recentStruggle === null || previousStruggle === null) return null;
  const delta = recentStruggle - previousStruggle;

  const confidence = round(clamp01(Math.min(recentMs, previousMs) / (2 * windowActiveMs)), 3);
  const direction = directionOf(delta);
  const worstAxis = AXES.filter((a) => Number.isFinite(axes[a].delta)).sort(
    (a, b) => axes[b].delta - axes[a].delta
  )[0];

  return {
    profileId,
    activeMsCompared: { recent: recentMs, previous: previousMs },
    direction,
    confidence,
    axes,
    struggleScore: {
      recent: round(recentStruggle, 3),
      previous: round(previousStruggle, 3),
      delta: round(delta, 3),
    },
    adaptationRecommended: direction === 'worsening' && confidence >= MIN_TREND_CONFIDENCE,
    reason: worstAxis
      ? `${worstAxis} ${axes[worstAxis].delta >= 0 ? '+' : ''}${axes[worstAxis].delta} over ${Math.round(
          recentMs / 60000
        )} min of active time within the same adaptation profile`
      : 'insufficient per-axis evidence',
  };
}

/**
 * Should adaptation actually change now?
 *
 * Separate from `computeTrend` on purpose: knowing the user is struggling more
 * is not the same as being ready to change the interface under them. Removal is
 * held to a stricter delta and a much longer dwell than addition, so the UI
 * cannot flip back and forth around a threshold.
 */
function shouldChangeAdaptation(trend, { activeMsSinceChange = Infinity } = {}) {
  if (!trend) return { change: false, reason: 'noTrend' };
  if (trend.confidence < MIN_TREND_CONFIDENCE) return { change: false, reason: 'lowConfidence' };

  const delta = trend.struggleScore && trend.struggleScore.delta;
  if (!Number.isFinite(delta)) return { change: false, reason: 'noDelta' };

  if (delta >= WORSENING_DELTA) {
    if (activeMsSinceChange < MIN_DWELL_BEFORE_INCREASE_MS) {
      return { change: false, reason: 'dwellNotMet' };
    }
    return { change: true, direction: 'increase', reason: 'worsening', delta };
  }

  if (delta <= IMPROVING_DELTA) {
    if (activeMsSinceChange < MIN_DWELL_BEFORE_DECREASE_MS) {
      return { change: false, reason: 'dwellNotMet' };
    }
    return { change: true, direction: 'decrease', reason: 'improving', delta };
  }

  return { change: false, reason: 'withinBand' };
}

function foldGroup(entries, tier, startKey, startValue) {
  const aggregate = {
    type: 'aggregate',
    tier,
    [startKey]: startValue,
    sampleCount: entries.reduce((sum, e) => sum + (e.sampleCount || 1), 0),
    activeMs: totalActiveMs(entries),
    profileId: entries[entries.length - 1].profileId !== undefined ? entries[entries.length - 1].profileId : null,
  };

  FOLD_FIELDS.forEach((path) => {
    const value = weightedMean(entries, path);
    if (value !== null) setPath(aggregate, path, round(value, 3));
  });

  const withTremor = entries.filter((e) => Number.isFinite(getPath(e, 'motor.deviceTremorIndex')));
  aggregate.tremorDetectedRate = withTremor.length
    ? round(withTremor.filter((e) => getPath(e, 'motor.deviceTremorIndex') > 0).length / withTremor.length, 3)
    : null;

  return aggregate;
}

/**
 * Bucket by whichever timestamp the entry carries. Samples have `t`, hourly
 * aggregates `hourStart`, daily ones `dayStart` — and folding must accept an
 * already-folded aggregate as input, because compaction re-folds an existing
 * bucket together with newly aged-out entries.
 */
function groupBy(entries, bucketMs, timeKeys) {
  const buckets = new Map();
  entries.forEach((entry) => {
    if (!entry) return;
    const key = timeKeys.find((candidate) => Number.isFinite(entry[candidate]));
    if (!key) return;
    const start = Math.floor(entry[key] / bucketMs) * bucketMs;
    if (!buckets.has(start)) buckets.set(start, []);
    buckets.get(start).push(entry);
  });
  return [...buckets.entries()].sort((a, b) => a[0] - b[0]);
}

function foldIntoHourly(samples) {
  return groupBy(Array.isArray(samples) ? samples : [], HOUR_MS, ['t', 'hourStart']).map(([hourStart, group]) =>
    foldGroup(group, 'hourly', 'hourStart', hourStart)
  );
}

function foldIntoDaily(hourly) {
  return groupBy(Array.isArray(hourly) ? hourly : [], DAY_MS, ['hourStart', 'dayStart', 't']).map(
    ([dayStart, group]) => foldGroup(group, 'daily', 'dayStart', dayStart)
  );
}

function findGame(aggregate, gameId) {
  if (!aggregate || !Array.isArray(aggregate.games)) return null;
  const game = aggregate.games.find((g) => g && g.gameId === gameId);
  if (!game || !game.data || Object.keys(game.data).length === 0) return null;
  return game.data;
}

function averageOf(values) {
  const usable = values.filter((v) => Number.isFinite(v));
  if (!usable.length) return null;
  return round(usable.reduce((a, b) => a + b, 0) / usable.length, 3);
}

/**
 * Turn the onboarding mini-games result into a starting baseline.
 *
 * The games already measure the same three axes under controlled conditions,
 * which is a far better reference than "average human" for deciding whether a
 * live reading is unusual FOR THIS USER. Skipped games contribute nothing rather
 * than a fabricated neutral value, and `coverage` records how much of the
 * baseline is real.
 */
function seedBaselineFromMiniGames(aggregate) {
  if (!aggregate || !Array.isArray(aggregate.games)) return null;

  const followPath = findGame(aggregate, 'follow-path');
  const reading = findGame(aggregate, 'reading-challenge');
  const pattern = findGame(aggregate, 'pattern-detective');
  const tilt = findGame(aggregate, 'tilt-labyrinth');

  const played = aggregate.games.filter((g) => g && g.completed && !g.skipped).length;
  const skipped = aggregate.games.filter((g) => !g || g.skipped).length;

  const motor = {};
  if (tilt) {
    if (tilt.tremorDetected !== undefined) motor.tremorDetected = tilt.tremorDetected;
    if (Number.isFinite(tilt.tremorAmplitude)) motor.tremorAmplitudeDeg = round(tilt.tremorAmplitude, 3);
    if (Number.isFinite(tilt.tremorFrequencyHz)) motor.tremorFrequencyHz = round(tilt.tremorFrequencyHz, 1);
    if (Number.isFinite(tilt.velocityVariance)) motor.velocityVariance = round(tilt.velocityVariance, 3);
    if (Number.isFinite(tilt.reactionLatency)) motor.reactionLatencyS = round(tilt.reactionLatency, 3);
  }
  if (followPath) {
    if (Number.isFinite(followPath.dragPrecision)) motor.dragPrecision = round(followPath.dragPrecision, 3);
    if (Number.isFinite(followPath.movementSmoothness)) {
      motor.movementSmoothness = round(followPath.movementSmoothness, 3);
    }
    if (followPath.tremorDetected) motor.tremorDetected = true;
  }

  const visual = {};
  if (reading) {
    if (Number.isFinite(reading.readingComfortScore)) visual.readingComfortScore = round(reading.readingComfortScore, 3);
    if (Number.isFinite(reading.avgReadTime)) visual.avgReadTimeS = round(reading.avgReadTime, 2);
  }
  if (pattern && Number.isFinite(pattern.detailProcessingAffinity)) {
    visual.detailProcessingAffinity = round(pattern.detailProcessingAffinity, 3);
  }

  const cognitive = {};
  if (reading) {
    if (Number.isFinite(reading.avgHesitation)) cognitive.avgHesitationS = round(reading.avgHesitation, 3);
    if (Number.isFinite(reading.accuracy)) cognitive.readingAccuracy = round(reading.accuracy, 3);
  }
  if (pattern && Number.isFinite(pattern.avgTimeToFind)) cognitive.avgTimeToFindS = round(pattern.avgTimeToFind, 3);
  if (tilt && tilt.fatigueFlag !== undefined) cognitive.fatigueFlag = tilt.fatigueFlag;

  // Priors express "how impaired did the controlled test say this user is", 0..1.
  const priors = {
    motor: averageOf([
      Number.isFinite(motor.tremorAmplitudeDeg) ? clamp01(motor.tremorAmplitudeDeg / 6) : null,
      Number.isFinite(motor.dragPrecision) ? clamp01(1 - motor.dragPrecision) : null,
      Number.isFinite(motor.movementSmoothness) ? clamp01(1 - motor.movementSmoothness) : null,
    ]),
    visual: averageOf([
      Number.isFinite(visual.readingComfortScore) ? clamp01(1 - visual.readingComfortScore) : null,
      Number.isFinite(visual.avgReadTimeS) ? clamp01(visual.avgReadTimeS / 30) : null,
      Number.isFinite(visual.detailProcessingAffinity) ? clamp01(1 - visual.detailProcessingAffinity) : null,
    ]),
    cognitive: averageOf([
      Number.isFinite(cognitive.avgHesitationS) ? clamp01(cognitive.avgHesitationS / 10) : null,
      Number.isFinite(cognitive.readingAccuracy) ? clamp01(1 - cognitive.readingAccuracy) : null,
      Number.isFinite(cognitive.avgTimeToFindS) ? clamp01(cognitive.avgTimeToFindS / 10) : null,
    ]),
  };

  return {
    source: 'mini-games',
    sessionId: aggregate.sessionId || null,
    capturedAt: aggregate.completedAt || null,
    coverage: { gamesPlayed: played, gamesSkipped: skipped },
    motor,
    visual,
    cognitive,
    priors,
  };
}

module.exports = {
  computeSubScores,
  computeStruggleScore,
  buildStateSample,
  computeTrend,
  shouldChangeAdaptation,
  foldIntoHourly,
  foldIntoDaily,
  seedBaselineFromMiniGames,
  AXES,
  AXIS_WEIGHTS,
  REFERENCES,
  FOLD_FIELDS,
  WORSENING_DELTA,
  IMPROVING_DELTA,
  MIN_TREND_CONFIDENCE,
  MIN_DWELL_BEFORE_INCREASE_MS,
  MIN_DWELL_BEFORE_DECREASE_MS,
  DEFAULT_TREND_WINDOW_MS,
};
