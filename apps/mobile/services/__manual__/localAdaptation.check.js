const assert = require('assert');
const {
  deriveLocalAdaptation,
  mergeAdaptations,
  buildSuggestions,
  profileIdFor,
  BASE_TOUCH_TARGET,
} = require('../calculations/localAdaptation');
const { capabilitiesFromMiniGames } = require('../NaviCapabilitySync');
const { PRESETS, previewAdaptation, rowsFromValues } = require('../capabilityLab');
const realAggregate = require('../../mascot_mini_games_docs/output_salma.json');

// --- nothing to go on means no adaptation ------------------------------------
// null, not an empty adaptation: "leave the defaults alone" is a different
// state from "an adaptation is active that changes nothing", and the second
// would scope the agent's sample windows to a profile that does not exist.
assert.strictEqual(deriveLocalAdaptation(null), null);
assert.strictEqual(deriveLocalAdaptation([]), null);

// --- a comfortable user is left alone ----------------------------------------
assert.strictEqual(
  deriveLocalAdaptation([
    { name: 'reading_comfort', value: 0.9 },
    { name: 'motor_precision', value: 0.9 },
    { name: 'tremor_index', value: 0.05 },
    { name: 'mistap_rate', value: 0.1 },
  ]),
  null,
  'good scores must not trigger an adaptation'
);

// --- absent is not zero ------------------------------------------------------
// A skipped game yields no row. Treating that as the worst case would adapt
// hardest for the user who told us least.
assert.strictEqual(
  deriveLocalAdaptation([{ name: 'reading_comfort', value: 0.9 }]),
  null,
  'missing capabilities must produce no adjustment'
);

// --- reading comfort drives text size ----------------------------------------
{
  const mild = deriveLocalAdaptation([{ name: 'reading_comfort', value: 0.45 }]);
  assert.strictEqual(mild.fontScale, 1.25);
  const severe = deriveLocalAdaptation([{ name: 'reading_comfort', value: 0.15 }]);
  assert.strictEqual(severe.fontScale, 1.45);
}

// --- the two motor signals take the larger target, never the later one -------
{
  const both = deriveLocalAdaptation([
    { name: 'motor_precision', value: 0.55 }, // asks for 52
    { name: 'tremor_index', value: 0.8 },     // asks for 60
  ]);
  assert.strictEqual(both.minTouchTarget, 60, 'one signal must not undo the other');
  assert.strictEqual(both.reduceMotion, true, 'an unsteady hand plus a moving target compound');
}

// --- every adjustment only ever makes things easier --------------------------
{
  const worst = deriveLocalAdaptation([
    { name: 'reading_comfort', value: 0 },
    { name: 'motor_precision', value: 0 },
    { name: 'tremor_index', value: 1 },
    { name: 'mistap_rate', value: 0.9 },
    { name: 'hesitation_rate', value: 0.8 },
  ]);
  assert.ok(worst.fontScale > 1, 'text only grows');
  assert.ok(worst.minTouchTarget > BASE_TOUCH_TARGET, 'targets only grow');
  assert.strictEqual(worst.reduceMotion, true);
  assert.strictEqual(worst.pacing, 'slow');
  assert.ok(worst.reason.length > 0, 'the user is owed a reason, not just a change');
}

// --- extension rates drive chrome tokens -------------------------------------
{
  const mistap = deriveLocalAdaptation([{ name: 'mistap_rate', value: 0.75 }]);
  assert.strictEqual(mistap.minTouchTarget, 60);
  const zoom = deriveLocalAdaptation([{ name: 'zoom_rate', value: 0.55 }]);
  assert.strictEqual(zoom.fontScale, 1.25);
  const hes = deriveLocalAdaptation([{ name: 'hesitation_rate', value: 0.5 }]);
  assert.strictEqual(hes.pacing, 'slow');
  const suggestions = buildSuggestions(mistap, {});
  assert.ok(suggestions.some((s) => s.token === 'minTouchTarget'));
}

// --- lab presets produce rows + suggestions ----------------------------------
{
  const preview = previewAdaptation(PRESETS.extension_lutte.values);
  assert.ok(preview.capabilities.length >= 3);
  assert.ok(preview.proposed);
  assert.ok(preview.suggestions.length > 0);
  assert.strictEqual(rowsFromValues(PRESETS.confortable.values).length, 9);
}

// --- the profile id is deterministic -----------------------------------------
// The agent scopes trend comparisons by profile id; a fresh id per launch would
// shatter one profile's history into fragments too small to compute a trend.
{
  const caps = [{ name: 'reading_comfort', value: 0.2 }, { name: 'tremor_index', value: 0.9 }];
  assert.strictEqual(deriveLocalAdaptation(caps).profile_id, deriveLocalAdaptation(caps).profile_id);
  assert.strictEqual(
    profileIdFor({ fontScale: 1.25, minTouchTarget: 56 }),
    profileIdFor({ minTouchTarget: 56, fontScale: 1.25 }),
    'key order must not change the id'
  );
  assert.notStrictEqual(
    deriveLocalAdaptation([{ name: 'reading_comfort', value: 0.2 }]).profile_id,
    deriveLocalAdaptation([{ name: 'reading_comfort', value: 0.45 }]).profile_id,
    'different adaptations are different profiles'
  );
}

// --- end to end, against a real captured onboarding session ------------------
{
  const capabilities = capabilitiesFromMiniGames(realAggregate);
  const adaptation = deriveLocalAdaptation(capabilities);
  assert.ok(adaptation, 'the real capture should produce an adaptation');
  // readingComfortScore was 0.173 and tremor saturated the index in that
  // session, so this user gets bigger text and bigger, calmer targets.
  assert.strictEqual(adaptation.fontScale, 1.45);
  assert.strictEqual(adaptation.minTouchTarget, 60);
  assert.strictEqual(adaptation.reduceMotion, true);
}

// --- merging local with server-confirmed -------------------------------------
{
  assert.deepStrictEqual(mergeAdaptations({ fontScale: 1.25 }, null), { fontScale: 1.25 });
  assert.deepStrictEqual(mergeAdaptations(null, { fontScale: 1.1 }), { fontScale: 1.1 });

  const merged = mergeAdaptations(
    { fontScale: 1.45, minTouchTarget: 60, profile_id: 'local:x' },
    { fontScale: 1.1, profile_id: 'server:y' }
  );
  assert.strictEqual(merged.fontScale, 1.1, 'the server has seen more evidence and wins overlaps');
  assert.strictEqual(merged.minTouchTarget, 60, 'but a local-only adjustment is not lost');
  assert.strictEqual(merged.profile_id, 'server:y');
}

console.log('localAdaptation.check.js — all assertions passed');
