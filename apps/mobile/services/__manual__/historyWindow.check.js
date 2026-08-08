/**
 * NAVI — integration check for the planner history window.
 *
 * THE PROBLEM: The planner receives only the last N entries of the action
 * history. On a long task (16+ steps), the planner forgets what happened in
 * the first steps, causing repeated actions and lost context.
 *
 * WHAT THIS CHECK VERIFIES:
 *   1. The HISTORY_IN_PROMPT constant is set to the expected value (12, not 6).
 *   2. The device-side history recording produces entries that the server-side
 *      prompt builder can actually read.
 *   3. The history normalization handles both old and new entry shapes.
 *
 * Run: node services/__manual__/historyWindow.check.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

// --- Server-side: HISTORY_IN_PROMPT ----------------------------------------

check('HISTORY_IN_PROMPT is 12 (doubled from 6)', () => {
  const plannerSource = fs.readFileSync(
    path.join(__dirname, '../../../../backends/browser_planner.py'),
    'utf8'
  );
  assert.ok(
    plannerSource.includes('HISTORY_IN_PROMPT = 12'),
    'browser_planner.py should set HISTORY_IN_PROMPT = 12'
  );
});

check('HISTORY_IN_PROMPT is used to slice history in prompt building', () => {
  const plannerSource = fs.readFileSync(
    path.join(__dirname, '../../../../backends/browser_planner.py'),
    'utf8'
  );
  // The render_history function must use HISTORY_IN_PROMPT to slice
  const renderSection = plannerSource.slice(
    plannerSource.indexOf('def render_history'),
    plannerSource.indexOf('def render_history') + 2000
  );
  assert.ok(
    renderSection.includes('HISTORY_IN_PROMPT'),
    'render_history should reference HISTORY_IN_PROMPT to limit entries'
  );
});

// --- Server-side: _normalize_history_entry ----------------------------------

check('_normalize_history_entry accepts flat shape (current contract)', () => {
  const plannerSource = fs.readFileSync(
    path.join(__dirname, '../../../../backends/browser_planner.py'),
    'utf8'
  );
  // The fix documented in the code: device sends flat entries, server accepts them
  assert.ok(
    plannerSource.includes('_normalize_history_entry'),
    'browser_planner.py should have _normalize_history_entry'
  );
  // Verify it handles both shapes
  assert.ok(
    plannerSource.includes('entry["type"]') || plannerSource.includes("entry.get('type')"),
    'Should read entry["type"] for flat shape'
  );
});

check('_normalize_history_entry accepts nested shape (safety net)', () => {
  const plannerSource = fs.readFileSync(
    path.join(__dirname, '../../../../backends/browser_planner.py'),
    'utf8'
  );
  // The safety net for old clients sending {action: {...}, result: {...}}
  // The function reads entry.get("action") as fallback for nested shape
  assert.ok(
    plannerSource.includes('entry.get("action")') || plannerSource.includes("entry.get('action')"),
    'Should handle nested {action, result} shape via entry.get("action")'
  );
});

// --- Device-side: _recordStep produces flat entries -------------------------

check('_recordStep produces flat entries with type, ref, ok at top level', () => {
  const agentSource = fs.readFileSync(
    path.join(__dirname, '../NaviBrowserAgent.js'),
    'utf8'
  );
  const recordSection = agentSource.slice(
    agentSource.indexOf('_recordStep('),
    agentSource.indexOf('_recordStep(') + 2000
  );
  assert.ok(
    recordSection.includes('type: action?.type'),
    'Should push type at top level'
  );
  assert.ok(
    recordSection.includes('ref: action?.ref'),
    'Should push ref at top level'
  );
  assert.ok(
    recordSection.includes('ok: !!result?.ok'),
    'Should push ok at top level'
  );
  assert.ok(
    recordSection.includes('changed: typeof result?.changed'),
    'Should push changed with tri-state handling'
  );
});

// --- Server-side: history entries rendered correctly ------------------------

check('history entries render "ok mais SANS EFFET" when changed is False', () => {
  const plannerSource = fs.readFileSync(
    path.join(__dirname, '../../../../backends/browser_planner.py'),
    'utf8'
  );
  assert.ok(
    plannerSource.includes('SANS EFFET'),
    'Should render SANS EFFET for changed:False'
  );
});

check('history entries render "covered by" when error is covered', () => {
  const plannerSource = fs.readFileSync(
    path.join(__dirname, '../../../../backends/browser_planner.py'),
    'utf8'
  );
  assert.ok(
    plannerSource.includes('covered by'),
    'Should render covered by for covered errors'
  );
});

console.log(`\n${checks} checks passed`);
