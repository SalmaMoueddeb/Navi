/**
 * Run: node services/__manual__/searchQuery.check.js
 */
const assert = require('assert');
const {
  extractSearchQuery,
  normalizeSearchQuery,
} = require('../calculations/searchQuery');
const { checkAction, admitTask, admitUserValue } = require('../calculations/agentGuards');

function check(name, fn) {
  try {
    fn();
    console.log(`ok ${name}`);
  } catch (e) {
    console.error(`FAIL ${name}:`, e.message);
    process.exitCode = 1;
  }
}

check('chercher sur extracts topic', () => {
  const q = extractSearchQuery('Chercher sur mise à jour des impôts');
  assert.strictEqual(q, 'mise à jour des impôts');
});

check('normalize strips command from user answer', () => {
  const q = normalizeSearchQuery(
    'Chercher sur mise à jour des impôts',
    'Chercher sur mise à jour des impôts'
  );
  assert.strictEqual(q, 'mise à jour des impôts');
});

check('admitUserValue for search extracts term from user answer', () => {
  const admitted = admitTask({
    status: 'feasible',
    intent_type: 'specific_task',
    target_site: 'bofip.impots.gouv.fr',
    task_description: 'search_general',
    parameters: { query: 'impôts' },
    confidence: 0.9,
    user_goal: 'Chercher sur mise à jour des impôts',
  });
  assert.ok(admitted.admitted);
  const value = admitUserValue('Chercher sur mise à jour des impôts', {
    count: 0,
    allowedValues: admitted.task.allowedValues,
    taskDescription: 'search_general',
    userGoal: admitted.task.userGoal,
  });
  assert.ok(value.admitted);
  assert.strictEqual(value.value, 'mise à jour des impôts');
});

check('effacer la saisie is not forbidden on search control', () => {
  const admitted = admitTask({
    status: 'feasible',
    intent_type: 'specific_task',
    target_site: 'bofip.impots.gouv.fr',
    task_description: 'search_general',
    parameters: { query: 'impôts' },
    confidence: 0.9,
  });
  const guard = checkAction(
    { type: 'click', ref: '8' },
    {
      elements: [
        {
          ref: '8',
          label: 'Rechercher Effacer la saisie',
          name: 'search',
          type: 'submit',
        },
      ],
      task: admitted.task,
    }
  );
  assert.strictEqual(guard.verdict, 'allow');
});
