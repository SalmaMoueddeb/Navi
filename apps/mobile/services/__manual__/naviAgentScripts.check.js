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

check('realClick emits only one click activation', () => {
  const start = source.indexOf('function realClick(el');
  assert.ok(start > 0);
  const end = source.indexOf('\n  function ', start + 1);
  const block = source.slice(start, end > start ? end : start + 1200);
  assert.ok(block.includes('el.click()'));
  // Must NOT also dispatch a synthetic MouseEvent('click') — that toggles
  // Boulanger « Trier par » open then closed.
  assert.ok(
    !/dispatchEvent\(\s*new MouseEvent\(\s*['"]click['"]/.test(block),
    'synthetic MouseEvent(click) must not accompany el.click()'
  );
  assert.ok(block.includes('pointerdown'));
  assert.ok(block.includes('mousedown'));
});

check('click reports menu open as changed (not only url/detach)', () => {
  assert.ok(source.includes('menuOpened'));
  assert.ok(source.includes('popupCountAfter'));
  assert.ok(source.includes("el.getAttribute('aria-expanded')"));
  assert.ok(source.includes('radioSelected'));
  assert.ok(
    /result\.changed\s*=\s*urlChanged\s*\|\|\s*elementGone\s*\|\|\s*menuOpened\s*\|\|\s*radioSelected/.test(
      source.replace(/\s+/g, ' ')
    ) || source.includes('menuOpened || radioSelected')
  );
});

check('click skips scrollIntoView when mostly visible', () => {
  assert.ok(source.includes('function mostlyVisible(el)'));
  assert.ok(source.includes('if (!mostlyVisible(el))'));
  assert.ok(source.includes("scrollIntoView({ block: 'center', behavior: 'instant' })"));
});

check('click uses multi-point hit testing', () => {
  assert.ok(source.includes('function findClearClickPoint(el)'));
  assert.ok(source.includes('findClearClickPoint(el)'));
  assert.ok(source.includes('elementFromPoint'));
});

check('click resolves interactive ancestor and posts debug channels', () => {
  assert.ok(source.includes('function resolveClickableTarget(el)'));
  assert.ok(source.includes('function debugInteraction(el)'));
  assert.ok(source.includes('function debugSortDom()'));
  assert.ok(source.includes("post('navi_debug_event'"));
  assert.ok(source.includes("post('navi_debug_target'"));
  assert.ok(source.includes("post('navi_sort_dom_debug'"));
  assert.ok(source.includes('debugInteraction(el)'));
  assert.ok(source.includes('resolveClickableTarget(el)'));
});

check('INTERACTIVE stamps summary for details openers', () => {
  const start = source.indexOf('var INTERACTIVE');
  assert.ok(start > 0);
  const end = source.indexOf('].join(', start);
  const block = source.slice(start, end > start ? end : start + 400);
  assert.ok(
    /['"]summary['"]/.test(block),
    'summary must be in INTERACTIVE so Trier par gets a ref'
  );
});

check('click opens closed details ancestor before hit-testing the target', () => {
  assert.ok(source.includes('function findClosedDetailsAncestor'));
  assert.ok(source.includes('function directSummary'));
  const idx = source.indexOf("case 'click'");
  assert.ok(idx > 0);
  const block = source.slice(idx, idx + 3500);
  assert.ok(block.includes('findClosedDetailsAncestor'));
  assert.ok(block.includes("opened_container"));
  assert.ok(block.includes('deferredTargetRef'));
  // Must run before the covered failure path.
  const closedIdx = block.indexOf('findClosedDetailsAncestor');
  const coveredIdx = block.indexOf("result.error = 'covered'");
  assert.ok(closedIdx >= 0 && coveredIdx > closedIdx);
});

check('describe reports insideClosedDetails for accordion children', () => {
  assert.ok(source.includes('insideClosedDetails'));
  assert.ok(source.includes('detailsOpen'));
  assert.ok(source.includes('detailsLabel'));
});

check('INTERACTIVE stamps bl-button and posts apply_button_debug', () => {
  const start = source.indexOf('var INTERACTIVE');
  assert.ok(start > 0);
  const end = source.indexOf('].join(', start);
  const block = source.slice(start, end > start ? end : start + 400);
  assert.ok(/['"]bl-button['"]/.test(block), 'bl-button must be stamped');
  assert.ok(source.includes('function debugApplyButtons'));
  assert.ok(source.includes("post('navi_apply_button_debug'"));
});

check('stamp reserves slots for Afficher les N résultats apply buttons', () => {
  assert.ok(source.includes('function stampApplyFilterButtons'));
  assert.ok(source.includes('stampApplyFilterButtons(out, state)'));
  assert.ok(source.includes('APPLY_STAMP_RESERVE') || source.includes('facets-popin__btn-search'));
  const stampFn = source.indexOf('function stamp()');
  assert.ok(stampFn > 0);
  const stampBlock = source.slice(stampFn, stampFn + 800);
  assert.ok(stampBlock.includes('stampApplyFilterButtons'));
});

check('click treats aria-checked flip on radio as changed', () => {
  const idx = source.indexOf("case 'click'");
  assert.ok(idx > 0);
  const block = source.slice(idx, idx + 12000);
  assert.ok(block.includes('readAriaChecked') || block.includes('aria-checked'));
  assert.ok(
    /radioSelected|checkedAfter|checkedBefore/.test(block),
    'must detect aria-checked change on sort radios'
  );
  assert.ok(
    block.includes('resolveRadioClickTarget') &&
      block.includes('facets-items__label'),
    'must strengthen radio / sort option activation'
  );
});

console.log(`\n${checks} checks passed`);
