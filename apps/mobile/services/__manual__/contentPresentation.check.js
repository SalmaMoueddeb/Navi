/**
 * NAVI — one profile, four presentation decisions.
 *
 * WHAT THESE GUARD. Every field here is applied to a page the user did not
 * write and cannot easily undo, so the risk runs both ways: a decision that
 * never fires is a feature that does not exist, and one that fires on everybody
 * is an imposition. Each check below names the person it is for.
 *
 * NO INVENTED SIGNALS. Only the nine capabilities NaviCapabilitySync allows.
 *
 * NAVI - one profile, four presentation decisions.
 *
 * WHAT THESE GUARD. Every field here is applied to a page the user did not
 * write and cannot easily undo, so the risk runs both ways: a decision that
 * never fires is a feature that does not exist, and one that fires on everybody
 * is an imposition. Each check below names the person it is for.
 *
 * NO INVENTED SIGNALS. Only the nine capabilities NaviCapabilitySync allows.
 *
 * Run: node services/__manual__/contentPresentation.check.js
 */

const assert = require('assert');
const {
  presentationFor,
  capDenseSitePresentation,
  denseMaxFontScale,
} = require('../calculations/contentPresentation');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

check('low reading_comfort → simplify default + speak', () => {
  const p = presentationFor({
    capabilities: [{ name: 'reading_comfort', value: 0.25 }],
  });
  assert.strictEqual(p.simplify, 'default');
  assert.strictEqual(p.speak, true);
  assert.ok(p.fontScale >= 1);
});

check('comfortable reading → simplify none', () => {
  const p = presentationFor({
    capabilities: [{ name: 'reading_comfort', value: 0.9 }],
    fontScale: 1,
  });
  assert.strictEqual(p.simplify, 'none');
  assert.strictEqual(p.speak, false);
});

check('mid comfort → offer simplified view', () => {
  const p = presentationFor({
    capabilities: [{ name: 'reading_comfort', value: 0.6 }],
  });
  assert.strictEqual(p.simplify, 'offer');
});

check('tokens override derived fontScale', () => {
  const p = presentationFor({ fontScale: 1.5, minTouchTarget: 56 });
  assert.strictEqual(p.fontScale, 1.5);
  assert.strictEqual(p.minTouchTarget, 56);
  assert.ok(p.lineHeight >= 1.55);
  assert.ok(p.blockMaxChars > 0);
});


// --- FONT: applied when reading is hard, never by default -------------------

check('THE IMPOSITION: a comfortable reader keeps the system font', () => {
  // A dyslexia stack used to go to everyone in reading mode. Those letterforms
  // are a strong preference, not a universal improvement.
  const p = presentationFor({
    capabilities: [{ name: 'reading_comfort', value: 0.8 }],
  });
  assert.strictEqual(p.fontFamily, 'system');
});

check('a reader who struggles gets the dyslexia stack', () => {
  const p = presentationFor({
    capabilities: [{ name: 'reading_comfort', value: 0.3 }],
  });
  assert.strictEqual(p.fontFamily, 'dyslexia');
});

check('no measurement at all is not a struggling reader', () => {
  // Restyling type on a page for someone we know nothing about is the
  // imposition, not the help.
  assert.strictEqual(presentationFor({}).fontFamily, 'system');
  assert.strictEqual(presentationFor({}).focusMode, 'none');
});

// --- FOCUS: for losing your place -------------------------------------------

check('hesitation alone triggers focus, even when reading is comfortable', () => {
  // Backtracking IS losing your place. It does not require slow reading, and
  // requiring both would miss the reader this is for.
  const p = presentationFor({
    capabilities: [
      { name: 'reading_comfort', value: 0.8 },
      { name: 'hesitation_rate', value: 0.7 },
    ],
  });
  assert.strictEqual(p.focusMode, 'sentence');
});

check('focus has two strengths and the harder case gets the stronger one', () => {
  const hard = presentationFor({
    capabilities: [{ name: 'reading_comfort', value: 0.3 }],
  });
  const middling = presentationFor({
    capabilities: [{ name: 'reading_comfort', value: 0.4 }],
  });
  const mild = presentationFor({
    capabilities: [{ name: 'reading_comfort', value: 0.55 }],
  });
  assert.strictEqual(hard.focusMode, 'sentence');
  assert.strictEqual(middling.focusMode, 'line');
  // Middling comfort alone must not dim the page — that was wrecking layouts.
  assert.strictEqual(mild.focusMode, 'none');
});

check('a comfortable reader with steady scrolling is left alone', () => {
  const p = presentationFor({
    capabilities: [
      { name: 'reading_comfort', value: 0.75 },
      { name: 'hesitation_rate', value: 0.1 },
    ],
    fontScale: 1,
  });
  assert.strictEqual(p.focusMode, 'none');
  assert.strictEqual(p.linearize, false);
  assert.strictEqual(p.theme, 'paper');
});

// --- STRUCTURE: columns and zoom do not mix ---------------------------------

check('THE HORIZONTAL SCROLL: someone who zooms gets a single column', () => {
  // At 200%, every line of a two-column layout needs sideways scrolling - the
  // worst reading experience the web offers.
  const p = presentationFor({
    capabilities: [{ name: 'visual_zoom_reliance', value: 0.8 }],
  });
  assert.strictEqual(p.linearize, true);
});

check('large text alone does not linearise the page', () => {
  // Adapter already enlarges type. Flattening every grid/flex for a mild
  // fontScale was the main source of overlapping chrome on news sites.
  assert.strictEqual(presentationFor({ fontScale: 1.4 }).linearize, false);
  assert.strictEqual(presentationFor({ fontScale: 1.1 }).linearize, false);
  assert.strictEqual(
    presentationFor({
      capabilities: [{ name: 'reading_comfort', value: 0.3 }],
    }).linearize,
    true
  );
});

// --- THEME ------------------------------------------------------------------

check('high contrast is repainted, by either spelling', () => {
  assert.strictEqual(presentationFor({ highContrast: true }).theme, 'highContrast');
  assert.strictEqual(presentationFor({ contrast: 'high' }).theme, 'highContrast');
  assert.strictEqual(presentationFor({ contrast: 'normal' }).theme, 'paper');
});

// --- shape ------------------------------------------------------------------

check('the shape never varies, whatever goes in', () => {
  // The injected script reads these fields unconditionally; a missing one is an
  // undefined CSS value written into somebody else's page.
  const FIELDS = [
    'fontScale', 'lineHeight', 'blockMaxChars', 'simplify', 'speak',
    'minTouchTarget', 'reduceMotion', 'fontFamily', 'focusMode', 'linearize',
    'theme',
  ];
  for (const bad of [null, undefined, 42, 'nope', [], { capabilities: 'nope' }]) {
    const p = presentationFor(bad);
    for (const f of FIELDS) {
      assert.ok(p[f] !== undefined, f + ' missing for ' + JSON.stringify(bad));
    }
    assert.ok(['none', 'line', 'sentence'].includes(p.focusMode));
    assert.ok(['system', 'dyslexia'].includes(p.fontFamily));
    assert.ok(['paper', 'highContrast'].includes(p.theme));
    assert.strictEqual(typeof p.linearize, 'boolean');
  }
});

check('a malformed capability row is ignored, not read as zero', () => {
  // value 0 means "as bad as it gets" and would switch everything on at once.
  const p = presentationFor({
    capabilities: [
      { name: 'reading_comfort', value: 'faible' },
      { name: 'hesitation_rate' },
      null,
    ],
  });
  assert.strictEqual(p.focusMode, 'none');
  assert.strictEqual(p.fontFamily, 'system');
});

check('dense-site cap respects Compte Grand / Très grand', () => {
  assert.strictEqual(denseMaxFontScale({}), 1.15);
  assert.strictEqual(denseMaxFontScale({ textSize: 'large' }), 1.45);
  assert.strictEqual(denseMaxFontScale({ textSize: 'xlarge' }), 1.6);
  assert.strictEqual(denseMaxFontScale({ fontScale: 1.25 }), 1.45);
  const capped = capDenseSitePresentation(
    { fontScale: 1.3, lineHeight: 1.7 },
    { overlapPairs: 4, textSize: 'large', fontScale: 1.3 }
  );
  assert.strictEqual(capped.denseSite, true);
  assert.strictEqual(capped.maxFontScale, 1.45);
  const mild = capDenseSitePresentation(
    { fontScale: 1.1, lineHeight: 1.7 },
    { overlapPairs: 4, textSize: 'normal' }
  );
  assert.strictEqual(mild.maxFontScale, 1.15);
});

console.log(`\n${checks} checks passed`);
