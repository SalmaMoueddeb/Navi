/**
 * Run: node services/__manual__/taskLabels.check.js
 */

const assert = require('assert');
const { frenchTaskLabel, TASK_TRANSLATIONS } = require('../calculations/taskLabels');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

check('search_professional is French, not English jargon', () => {
  assert.strictEqual(frenchTaskLabel('search_professional'), 'chercher un professionnel');
  assert.ok(!frenchTaskLabel('search_professional').includes('search'));
});

check('unknown enums do not leak snake_case via underscore replace', () => {
  assert.strictEqual(frenchTaskLabel('wire_my_savings'), 'cette démarche');
});

check('null falls back safely', () => {
  assert.strictEqual(frenchTaskLabel(null), 'cette démarche');
});

check('known map covers search_general', () => {
  assert.ok(TASK_TRANSLATIONS.search_general);
});

console.log(`\n${checks} checks passed`);
