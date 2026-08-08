/**
 * Run: node services/__manual__/shoppingHeuristics.check.js
 */

const assert = require('assert');
const {
  detectCheapestIntent,
  findSearchField,
  findCheapestSortControl,
  suggestShoppingAction,
  normalizeShoppingFollowUp,
  isFacetControl,
  marksSearchSubmitted,
} = require('../calculations/shoppingHeuristics');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

check('moins couteaux means cheapest (typo)', () => {
  assert.strictEqual(detectCheapestIntent('Donner moi les moins couteaux'), true);
  assert.strictEqual(detectCheapestIntent('les moins chers'), true);
  assert.strictEqual(detectCheapestIntent('aspirateur robot'), false);
});

check('normalizeShoppingFollowUp fixes couteaux', () => {
  assert.ok(normalizeShoppingFollowUp('moins couteaux').includes('coûteux'));
});

check('search field preferred over price filter', () => {
  const elements = [
    { ref: '1', tag: 'input', type: 'text', label: 'Filtrer par Prix décroissant', name: 'price' },
    { ref: '2', tag: 'input', type: 'search', label: 'Rechercher un produit', name: 'q', role: 'searchbox' },
  ];
  const field = findSearchField(elements);
  assert.ok(field);
  assert.strictEqual(String(field.ref), '2');
  assert.strictEqual(isFacetControl(elements[0]), true);
});

check('cheapest sort prefers croissant control over empty price input', () => {
  const elements = [
    { ref: '1', tag: 'input', type: 'text', label: 'Filtrer par Prix décroissant', name: 'min' },
    { ref: '2', tag: 'button', label: 'Prix croissant', name: '' },
  ];
  const sort = findCheapestSortControl(elements);
  assert.ok(sort);
  assert.strictEqual(String(sort.ref), '2');
});

check('suggestShoppingAction types query without planner', () => {
  const action = suggestShoppingAction({
    elements: [
      { ref: '9', tag: 'input', type: 'search', label: 'Recherche', role: 'searchbox' },
    ],
    parameters: { query: 'aspirateur' },
    steps: 0,
  });
  assert.ok(action);
  assert.strictEqual(action.type, 'type');
  assert.strictEqual(action.text, 'aspirateur');
  assert.strictEqual(action.source, 'shopping_heuristic');
});

check('after typing, suggest submits search', () => {
  const action = suggestShoppingAction({
    elements: [
      {
        ref: '9',
        tag: 'input',
        type: 'search',
        label: 'Recherche',
        role: 'searchbox',
        filled: true,
      },
      { ref: '10', tag: 'button', type: 'submit', label: 'Rechercher' },
    ],
    parameters: { query: 'aspirateur' },
    queryTyped: true,
    steps: 1,
  });
  assert.ok(action);
  assert.strictEqual(action.type, 'click');
  assert.strictEqual(String(action.ref), '10');
});

check('cheapest follow-up clicks sort control', () => {
  const action = suggestShoppingAction({
    elements: [
      { ref: '3', tag: 'button', label: 'Prix croissant' },
      { ref: '1', tag: 'input', type: 'text', label: 'Filtrer par Prix' },
    ],
    parameters: { query: 'aspirateur', tri: 'moins cher' },
    userInput: 'les moins couteaux',
    searchSubmitted: true,
    steps: 3,
  });
  assert.ok(action);
  assert.strictEqual(action.type, 'click');
  assert.strictEqual(String(action.ref), '3');
});

check('binding wins over searchbox for shopping type', () => {
  const action = suggestShoppingAction({
    elements: [
      { ref: '76', tag: 'input', type: 'search', label: 'Recherche', role: 'searchbox' },
      { ref: '12', tag: 'input', type: 'text', label: 'Spécialité', name: 'specialite' },
    ],
    parameters: { query: 'médecin généraliste', produit: 'aspirateur' },
    bindings: [
      { key: 'query', value: 'médecin généraliste', ref: '12', label: 'Spécialité' },
    ],
    taskDescription: 'buy_product',
    steps: 0,
  });
  assert.ok(action);
  assert.strictEqual(String(action.ref), '12');
});

check('directory task with binding defers to planner', () => {
  const action = suggestShoppingAction({
    elements: [
      { ref: '76', tag: 'input', type: 'search', label: 'Recherche', role: 'searchbox' },
      { ref: '12', tag: 'input', type: 'text', label: 'Spécialité', name: 'specialite' },
    ],
    parameters: { query: 'médecin généraliste' },
    bindings: [
      { key: 'query', value: 'médecin généraliste', ref: '12', label: 'Spécialité' },
    ],
    taskDescription: 'search_general',
    steps: 0,
  });
  assert.strictEqual(action, null);
});

check('directory search_general never bootstraps (no binding)', () => {
  const action = suggestShoppingAction({
    elements: [
      { ref: '3', tag: 'input', type: 'search', label: 'Search Wikipedia', role: 'searchbox' },
      { ref: '4', tag: 'button', type: 'submit', label: 'Search' },
    ],
    parameters: { query: 'Rome wars' },
    taskDescription: 'search_general',
    steps: 4,
    searchSubmitted: false,
  });
  assert.strictEqual(action, null);
});

// THE FNAC LOOP. `search_general` on a shop: the planner filled the box, then
// proposed `type` into it three more times. The heuristic used to return null
// for every directory task and leave that entirely to the planner.
check('directory task submits a box that is filled right now', () => {
  const action = suggestShoppingAction({
    elements: [
      {
        ref: '7',
        tag: 'input',
        type: 'search',
        label: 'Rechercher un produit',
        role: 'searchbox',
        filled: true,
      },
      { ref: '8', tag: 'button', type: 'submit', label: 'Rechercher' },
    ],
    parameters: { query: 'PC gamer' },
    history: [{ type: 'type', ref: '7', textLength: 8, ok: true }],
    taskDescription: 'search_general',
    steps: 2,
    searchSubmitted: false,
  });
  assert.ok(action, 'a filled search box must be submitted, not retyped');
  assert.strictEqual(action.type, 'click');
  assert.strictEqual(String(action.ref), '8');
});

// The protection the directory guard was written for, unchanged: Wikipedia
// keeps an EMPTY header box on an article, and the history still remembers the
// search that got us there.
check('directory task does not submit an empty header box', () => {
  const action = suggestShoppingAction({
    elements: [
      {
        ref: '3',
        tag: 'input',
        type: 'search',
        label: 'Search Wikipedia',
        role: 'searchbox',
      },
      { ref: '4', tag: 'button', type: 'submit', label: 'Search' },
    ],
    parameters: { query: 'Rome wars' },
    history: [{ type: 'type', ref: '3', textLength: 9, ok: true }],
    taskDescription: 'search_general',
    steps: 4,
    searchSubmitted: false,
  });
  assert.strictEqual(action, null);
});

check('a shop still bootstraps by typing', () => {
  const action = suggestShoppingAction({
    elements: [
      { ref: '7', tag: 'input', type: 'search', label: 'Rechercher', role: 'searchbox' },
    ],
    parameters: { produit: 'PC gamer' },
    taskDescription: 'buy_product',
    steps: 0,
  });
  assert.ok(action);
  assert.strictEqual(action.type, 'type');
});

check('planner submit marks search submitted', () => {
  assert.strictEqual(
    marksSearchSubmitted({ type: 'submit', ref: '4', why: 'Soumettre' }, { ok: true }),
    true
  );
  assert.strictEqual(
    marksSearchSubmitted(
      { type: 'click', ref: '4', why: 'Lancer la recherche' },
      { ok: true }
    ),
    true
  );
  assert.strictEqual(
    marksSearchSubmitted(
      { type: 'click', ref: '13', why: 'Ouvrir le premier résultat' },
      { ok: true }
    ),
    false
  );
  assert.strictEqual(
    marksSearchSubmitted({ type: 'submit', ref: '4' }, { ok: false }),
    false
  );
});

check('disabled heuristic returns null', () => {
  const action = suggestShoppingAction({
    elements: [
      { ref: '9', tag: 'input', type: 'search', label: 'Recherche', role: 'searchbox' },
    ],
    parameters: { query: 'aspirateur' },
    disabled: true,
    steps: 0,
  });
  assert.strictEqual(action, null);
});

console.log(`\n${checks} checks passed`);
