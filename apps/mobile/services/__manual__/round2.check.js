/**
 * Run: node services/__manual__/snapshotCap.check.js
 */

const assert = require('assert');
const { capElementsForPlan, MAX_ELEMENTS_TO_SEND } = require('../calculations/snapshotCap');
const { isMainDocumentHttpFailure } = require('../calculations/mainDocumentError');
const {
  estimateStepBudgetFromInstruction,
  BUDGET_BY_SHAPE,
} = require('../calculations/estimateStepBudget');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

check('cap keeps in-viewport elements first', () => {
  const elements = [];
  for (let i = 0; i < 100; i += 1) {
    elements.push({ ref: String(i), tag: 'a', href: `/p/${i}`, inViewport: i >= 90 });
  }
  const capped = capElementsForPlan(elements, 20);
  assert.strictEqual(capped.length, 20);
  assert.ok(capped.slice(0, 10).every((e) => e.inViewport));
});

check('cap ranks then slices under the limit', () => {
  const elements = [
    { ref: '1', tag: 'a', href: '/x', label: 'Footer cookie' },
    { ref: '2', tag: 'input', type: 'search', role: 'searchbox', label: 'Recherche', inViewport: true },
  ];
  const capped = capElementsForPlan(elements, 1);
  assert.strictEqual(capped.length, 1);
  assert.strictEqual(String(capped[0].ref), '2');
  assert.ok(MAX_ELEMENTS_TO_SEND >= 60);
});

check('sub-resource URL is not main-document failure', () => {
  assert.strictEqual(
    isMainDocumentHttpFailure(
      'https://tunisiebooking.com/nos_agences.html',
      'https://tunisiebooking.com/hotel/search'
    ),
    false
  );
});

check('same path is main-document failure', () => {
  assert.strictEqual(
    isMainDocumentHttpFailure(
      'https://tunisiebooking.com/hotel/search',
      'https://www.tunisiebooking.com/hotel/search/'
    ),
    true
  );
});

check('resume instruction raises navigate budget to search', () => {
  const nav = {
    intent_type: 'direct_navigation',
    task_description: 'search_general',
    parameters: {},
  };
  assert.strictEqual(
    estimateStepBudgetFromInstruction('cherche un hôtel à Tunis', nav),
    BUDGET_BY_SHAPE.search
  );
});

console.log(`\n${checks} checks passed`);
