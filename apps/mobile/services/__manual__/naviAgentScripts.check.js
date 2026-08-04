/**
 * Source-level checks for inject script behaviours that are hard to unit-test
 * without a DOM. Run: node services/__manual__/naviAgentScripts.check.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const scriptPath = path.join(
  __dirname,
  '../../components/webview/naviAgentScripts.js'
);
const source = fs.readFileSync(scriptPath, 'utf8');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

check('writeInto dispatches KeyboardEvent keydown/keypress/keyup', () => {
  assert.ok(source.includes('KeyboardEvent'));
  assert.ok(source.includes("dispatchSyntheticKeys(view, el, 'keydown')"));
  assert.ok(source.includes("dispatchSyntheticKeys(view, el, 'keypress')"));
  assert.ok(source.includes("dispatchSyntheticKeys(view, el, 'keyup')"));
  assert.ok(source.includes("key: 'Unidentified'"));
});

check('INTERACTIVE includes listbox option switch', () => {
  assert.ok(source.includes('[role="listbox"]'));
  assert.ok(source.includes('[role="option"]'));
  assert.ok(source.includes('[role="switch"]'));
  assert.ok(!/role="presentation"/.test(source));
});

check('openAndPick uses delayed settle and realClick', () => {
  const idx = source.indexOf("case 'openAndPick'");
  assert.ok(idx > 0);
  const block = source.slice(idx, idx + 1800);
  assert.ok(block.includes('setTimeout'));
  assert.ok(block.includes('280'));
  assert.ok(block.includes('realClick(candidate)'));
  assert.ok(block.includes("post('navi_action_result'"));
});

console.log(`\n${checks} checks passed`);
