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

check('compound fnac phrase extracts PC Gamer before puis', () => {
  const phrase =
    'va sur le site web Fnac.com et puis chercher un PC Gamer et puis filtrer selon le prix';
  const q = extractSearchQuery(phrase);
  assert.ok(q);
  assert.ok(/pc\s*gamer/i.test(q), q);
  assert.ok(!/filtrer/i.test(q), q);
});

check('admitTask recovers query from user_goal when parameters empty', () => {
  const admitted = admitTask({
    status: 'feasible',
    intent_type: 'direct_navigation',
    target_site: 'fnac.com',
    task_description: 'search_general',
    parameters: {},
    confidence: 0.9,
    user_goal:
      'va sur le site web Fnac.com et puis chercher un PC Gamer et puis filtrer selon le prix',
  });
  assert.ok(admitted.admitted);
  assert.ok(admitted.task.parameters.query, JSON.stringify(admitted.task.parameters));
  assert.ok(/gamer/i.test(admitted.task.parameters.query));
  assert.ok(admitted.task.allowedValues.has('pc gamer') || [...admitted.task.allowedValues].some((v) => /gamer/i.test(v)));
});
