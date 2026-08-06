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

check('writeInto uses native value setter and input/change events', () => {
  assert.ok(source.includes('function writeInto(el, text)'));
  assert.ok(source.includes("dispatchEvent(new Ev('input'"));
  assert.ok(source.includes("dispatchEvent(new Ev('change'"));
  assert.ok(source.includes('not_editable'));
});

check('INTERACTIVE includes combobox and searchbox roles', () => {
  assert.ok(source.includes('[role="combobox"]'));
  assert.ok(source.includes('[role="searchbox"]'));
  assert.ok(source.includes('[role="option"]') || source.includes('[role="listbox"]'));
});

check('openAndPick opens the control and best-effort picks visible options', () => {
  const idx = source.indexOf("case 'openAndPick'");
  assert.ok(idx > 0);
  const block = source.slice(idx, idx + 1800);
  assert.ok(block.includes('realClick(el)'));
  assert.ok(block.includes('[role="option"]'));
  assert.ok(block.includes('result.opened = true'));
});

console.log(`\n${checks} checks passed`);
