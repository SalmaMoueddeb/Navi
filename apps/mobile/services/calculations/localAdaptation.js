/**
 * NAVI — derive an interface adaptation on-device, from what we already know.
 *
 * WHY THIS EXISTS AT ALL. The mini-games now run before login, and the screen
 * the user meets immediately afterwards is the auth form — the most typing and
 * the smallest targets in the app. Waiting for a server round-trip to adapt it
 * would mean the one screen we most need to get right is the one screen that is
 * never adapted. So the games' own results are turned into an adaptation here,
 * locally, with no network and no account.
 *
 * The server's Agent 4 still produces richer adaptations later, from far more
 * evidence. This is the floor, not the ceiling: it must be cheap, immediate and
 * conservative, because it acts on a single session's worth of measurement.
 *
 * CONSERVATIVE MEANS: only ever making things easier to operate — bigger
 * targets, bigger text, more contrast, less motion. Nothing here can shrink
 * anything, so a misread of one short session cannot make the app harder to
 * use than the default.
 *
 * ABSENT IS NOT ZERO. A skipped game yields no capability row, and a missing
 * row must produce no adjustment. Treating "we didn't measure it" as "the worst
 * case" would adapt hardest for the user who told us least.
 */

// Thresholds sit where the underlying metric stops being comfortable, not at a
// midpoint. They are deliberately generous: a false negative leaves the default,
// which is already accessible; a false positive changes an interface under
// someone who did not need it.
const READING_COMFORT_LOW = 0.5;
const READING_COMFORT_VERY_LOW = 0.3;
const MOTOR_PRECISION_LOW = 0.6;
const MOTOR_PRECISION_VERY_LOW = 0.4;
const TREMOR_HIGH = 0.35;
const TREMOR_VERY_HIGH = 0.6;
const DETAIL_AFFINITY_LOW = 0.4;

const BASE_TOUCH_TARGET = 44;

function valueOf(capabilities, name) {
  if (!Array.isArray(capabilities)) return null;
  const row = capabilities.find((c) => c && c.name === name);
  return row && Number.isFinite(row.value) ? row.value : null;
}

/**
 * Capability rows → an adaptation, or null when nothing warrants one.
 *
 * Returning null rather than an empty adaptation matters: null means "leave the
 * defaults alone", which is a different state from "an adaptation is active
 * that happens to change nothing" — the latter would scope the user-state
 * agent's sample windows to a profile that does not exist.
 */
function deriveLocalAdaptation(capabilities) {
  const reasons = [];
  const changes = {};

  const readingComfort = valueOf(capabilities, 'reading_comfort');
  const motorPrecision = valueOf(capabilities, 'motor_precision');
  const tremorIndex = valueOf(capabilities, 'tremor_index');
  const detailAffinity = valueOf(capabilities, 'detail_processing_affinity');

  if (readingComfort !== null && readingComfort < READING_COMFORT_LOW) {
    changes.fontScale = readingComfort < READING_COMFORT_VERY_LOW ? 1.45 : 1.25;
    reasons.push('lecture plus confortable en plus grand');
  }

  // Touch target is driven by whichever of the two motor signals asks for more:
  // an imprecise drag and a tremor both mean "this target is too small", and
  // taking the max avoids one measurement quietly undoing the other.
  let touchTarget = BASE_TOUCH_TARGET;
  if (motorPrecision !== null && motorPrecision < MOTOR_PRECISION_LOW) {
    touchTarget = Math.max(touchTarget, motorPrecision < MOTOR_PRECISION_VERY_LOW ? 60 : 52);
    reasons.push('cibles plus grandes');
  }
  if (tremorIndex !== null && tremorIndex > TREMOR_HIGH) {
    touchTarget = Math.max(touchTarget, tremorIndex > TREMOR_VERY_HIGH ? 60 : 56);
    // A moving interface and an unsteady hand compound each other: the target
    // is harder to hit precisely while it is still settling.
    changes.reduceMotion = true;
    reasons.push('moins d’animations');
  }
  if (touchTarget > BASE_TOUCH_TARGET) changes.minTouchTarget = touchTarget;

  if (detailAffinity !== null && detailAffinity < DETAIL_AFFINITY_LOW) {
    changes.contrast = 'high';
    reasons.push('contraste renforcé');
  }

  if (!Object.keys(changes).length) return null;

  return {
    ...changes,
    profile_id: profileIdFor(changes),
    source: 'local_minigames',
    reason: reasons.join(', '),
  };
}

/**
 * A stable id for a set of changes.
 *
 * Deterministic and content-derived, so the same measurements always produce
 * the same id. The user-state agent scopes its trend comparisons by profile id
 * — a random id per launch would split one profile's history into fragments
 * too small to ever compute a trend from.
 */
function profileIdFor(changes) {
  const parts = Object.keys(changes)
    .sort()
    .map((key) => `${key}-${changes[key]}`);
  return `local:${parts.join('_')}`;
}

/**
 * Merge a locally-derived adaptation with one the server has confirmed.
 *
 * The server's wins where they overlap — it has seen far more evidence than one
 * onboarding session — but the local one still fills any gap, so a fresh
 * account does not lose its games-derived adaptation the moment it first syncs.
 */
function mergeAdaptations(local, remote) {
  if (!remote) return local;
  if (!local) return remote;
  return { ...local, ...remote, profile_id: remote.profile_id || remote.profileId || local.profile_id };
}

module.exports = {
  deriveLocalAdaptation,
  mergeAdaptations,
  profileIdFor,
  READING_COMFORT_LOW,
  MOTOR_PRECISION_LOW,
  TREMOR_HIGH,
  DETAIL_AFFINITY_LOW,
  BASE_TOUCH_TARGET,
};
