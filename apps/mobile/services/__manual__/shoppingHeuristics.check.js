/**
 * Run: node services/__manual__/shoppingHeuristics.check.js
 */

const assert = require('assert');
const {
  detectCheapestIntent,
  detectPriceSortIntent,
  findSearchField,
  findCheapestSortControl,
  findSearchSubmit,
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

check('fnac search_general prefers SearchResult navigate over typing header', () => {
  const action = suggestShoppingAction({
    elements: [
      { ref: '7', tag: 'input', type: 'search', label: 'Rechercher un produit', role: 'searchbox' },
      { ref: '8', tag: 'a', label: 'Trouver mon magasin', href: '/localiser-magasin-fnac' },
    ],
    parameters: { query: 'PC gamer' },
    taskDescription: 'search_general',
    targetSite: 'fnac.com',
    pageUrl: 'https://www.fnac.com/',
    steps: 0,
  });
  assert.ok(action);
  assert.strictEqual(action.type, 'navigate');
  assert.ok(action.url.includes('SearchResult/ResultList.aspx?Search='), action.url);
});

check('trier selon prix croissant opens sort on results', () => {
  assert.strictEqual(detectPriceSortIntent('trier selon prix croissant'), 'asc');
  const action = suggestShoppingAction({
    elements: [
      { ref: '20', tag: 'button', label: 'Trier' },
      { ref: '21', tag: 'button', label: 'Prix croissant' },
    ],
    parameters: { query: 'PC gamer' },
    userInput: 'trier selon prix croissant',
    pageUrl: 'https://www.fnac.com/SearchResult/ResultList.aspx?Search=PC+gamer',
    searchSubmitted: true,
    steps: 2,
  });
  assert.ok(action);
  assert.strictEqual(action.type, 'click');
  assert.strictEqual(String(action.ref), '21');
});

check('sort menu opens when direction option is not stamped', () => {
  const action = suggestShoppingAction({
    elements: [{ ref: '20', tag: 'button', label: 'Trier par : Pertinence' }],
    parameters: { query: 'PC gamer', tri: 'prix croissant' },
    userInput: 'trier selon prix croissant',
    pageUrl: 'https://www.fnac.com/SearchResult/ResultList.aspx?Search=PC+gamer',
    searchSubmitted: true,
    steps: 2,
  });
  assert.ok(action);
  assert.strictEqual(String(action.ref), '20');
  assert.ok(/menu de tri/i.test(action.why), action.why);
});

check('after typing, suggest prefers Enter on the field', () => {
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
  assert.strictEqual(action.type, 'submit');
  assert.strictEqual(String(action.ref), '9');
  assert.strictEqual(action.pressEnter, true);
});

check('after Enter with no_effect, prefer Rechercher over magasin', () => {
  const elements = [
    {
      ref: '9',
      tag: 'input',
      type: 'search',
      label: 'Recherche',
      role: 'searchbox',
      filled: true,
    },
    { ref: '8', tag: 'a', label: 'Trouver mon magasin', href: '/localiser-magasin-fnac' },
    { ref: '10', tag: 'button', type: 'submit', label: 'Rechercher' },
  ];
  assert.strictEqual(String(findSearchSubmit(elements, '9').ref), '10');
  const action = suggestShoppingAction({
    elements,
    parameters: { query: 'PC gamer' },
    queryTyped: true,
    history: [
      { type: 'type', ref: '9', textLength: 8, ok: true },
      { type: 'submit', ref: '9', ok: true, source: 'shopping_heuristic' },
    ],
    steps: 2,
  });
  assert.ok(action);
  assert.strictEqual(action.type, 'click');
  assert.strictEqual(String(action.ref), '10');
});

check('fnac with no field navigates to SearchResult template', () => {
  const action = suggestShoppingAction({
    elements: [{ ref: '8', tag: 'a', label: 'Trouver mon magasin', href: '/localiser-magasin-fnac' }],
    parameters: { query: 'PC gamer' },
    taskDescription: 'buy_product',
    targetSite: 'fnac.com',
    steps: 0,
  });
  assert.ok(action);
  assert.strictEqual(action.type, 'navigate');
  assert.ok(
    action.url.includes('SearchResult/ResultList.aspx?Search='),
    action.url
  );
  assert.ok(action.url.includes(encodeURIComponent('PC gamer')));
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
    pageUrl: 'https://www.fnac.com/SearchResult/ResultList.aspx?Search=aspirateur',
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
  assert.strictEqual(action.type, 'submit');
  assert.strictEqual(String(action.ref), '7');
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

// --- sorting, in both directions --------------------------------------------
//
// « trie par prix décroissant » on a results page produced `click ref=18` with
// `why: "Le bouton 'Tris : Pertinence' est le point d'entrée"`, and the next URL
// was /mp49559018/Pc-Gaming-Greed-MK2-… — a product sheet. Two causes, both here:
// nothing local understood "décroissant" so it fell to the planner, and nothing
// stops a product card from being scored as a sort control.

const {
  findPriceSortControl,
} = require('../calculations/shoppingHeuristics');

check('descending is understood, and is not read as ascending', () => {
  // THE TRAP: "décroissant" contains "croissant". An unanchored ascending
  // pattern would sort the user the wrong way round and look like it worked.
  assert.strictEqual(detectPriceSortIntent('trie par prix décroissant'), 'desc');
  assert.strictEqual(detectPriceSortIntent('du plus cher au moins cher'), 'desc');
  assert.strictEqual(detectPriceSortIntent('les plus chers'), 'desc');
});

check('ascending still works, unchanged', () => {
  assert.strictEqual(detectPriceSortIntent('les moins chers'), 'asc');
  assert.strictEqual(detectPriceSortIntent('trie par prix croissant'), 'asc');
  assert.strictEqual(detectPriceSortIntent('Donner moi les moins couteaux'), 'asc');
});

check('an unrelated sentence asks for no sort at all', () => {
  for (const text of ['aspirateur robot', 'ouvre le premier lien', '', null]) {
    assert.strictEqual(detectPriceSortIntent(text), null, String(text));
  }
});

check('the old cheapest detector keeps its meaning', () => {
  // Callers still use it; it must stay true for ascending and — importantly —
  // false for descending, or "décroissant" would trigger a cheapest-first sort.
  assert.strictEqual(detectCheapestIntent('les moins chers'), true);
  assert.strictEqual(detectCheapestIntent('trie par prix décroissant'), false);
});

check('THE MIS-CLICK: a product link is never a sort control', () => {
  const elements = [
    {
      ref: '18',
      tag: 'a',
      label: 'PC Gaming Greed MK2 — prix 1299€',
      href: '/mp49559018/Pc-Gaming-Greed-MK2-Nvidia-Geforce-RTX-3060/w-4',
    },
  ];
  assert.strictEqual(findPriceSortControl(elements, 'desc'), null);
  assert.strictEqual(findPriceSortControl(elements, 'asc'), null);
});

check('the real sort control is chosen, per direction', () => {
  const elements = [
    { ref: '18', tag: 'a', label: 'PC portable — 899€', href: '/mp123456/PC/w-4' },
    { ref: '20', tag: 'button', label: 'Prix décroissant' },
    { ref: '21', tag: 'button', label: 'Prix croissant' },
  ];
  assert.strictEqual(String(findPriceSortControl(elements, 'desc').ref), '20');
  assert.strictEqual(String(findPriceSortControl(elements, 'asc').ref), '21');
});

check('a select is preferred over a bare link', () => {
  const elements = [
    { ref: '5', tag: 'select', label: 'Trier par : Prix décroissant' },
    { ref: '6', tag: 'a', label: 'Prix décroissant', href: '/produit/xyz-12345' },
  ];
  assert.strictEqual(String(findPriceSortControl(elements, 'desc').ref), '5');
});

check('an empty price filter box is still not a sort control', () => {
  // The Boulanger failure mode, asserted again for the new function.
  const elements = [
    { ref: '1', tag: 'input', type: 'number', label: 'Prix min' },
    { ref: '2', tag: 'input', type: 'number', label: 'Prix max' },
  ];
  assert.strictEqual(findPriceSortControl(elements, 'asc'), null);
});

check('nothing sortable yields null rather than a guess', () => {
  assert.strictEqual(findPriceSortControl([{ ref: '1', tag: 'a', label: 'Aide' }], 'asc'), null);
  for (const junk of [null, undefined, 'nope', 42]) {
    assert.strictEqual(findPriceSortControl(junk, 'asc'), null, String(junk));
  }
});

check('THE fnac CASE END TO END: descending picks the control, not a product', () => {
  const action = suggestShoppingAction({
    elements: [
      { ref: '18', tag: 'a', label: 'PC Gaming Greed MK2 — 1299€', href: '/mp49559018/PC/w-4' },
      { ref: '20', tag: 'button', label: 'Tri : Prix décroissant' },
    ],
    parameters: { query: 'PC gamer' },
    userInput: 'trie selon prix décroissant',
    taskDescription: 'search_general',
    searchSubmitted: true,
    pageUrl: 'https://www.fnac.com/SearchResult/ResultList.aspx?Search=PC+gamer',
    steps: 2,
  });
  assert.ok(action, 'the local heuristic must answer rather than defer');
  assert.strictEqual(action.type, 'click');
  assert.strictEqual(String(action.ref), '20');
  assert.ok(/plus cher au moins cher/.test(action.why), action.why);
});

check('filtrer selon le prix on results page sorts ascending', () => {
  assert.strictEqual(detectPriceSortIntent('filtrer selon le prix'), 'asc');
  const action = suggestShoppingAction({
    elements: [
      { ref: '18', tag: 'a', label: 'PC — 1299€', href: '/mp49559018/PC/w-4' },
      { ref: '21', tag: 'button', label: 'Prix croissant' },
    ],
    parameters: { query: 'PC gamer' },
    userInput: 'va sur fnac et chercher un PC gamer et filtrer selon le prix',
    taskDescription: 'search_general',
    pageUrl: 'https://www.fnac.com/SearchResult/ResultList.aspx?Search=PC+gamer',
    searchSubmitted: true,
    steps: 3,
  });
  assert.ok(action);
  assert.strictEqual(String(action.ref), '21');
});

check('on results page do not retype the query', () => {
  const action = suggestShoppingAction({
    elements: [
      { ref: '7', tag: 'input', type: 'search', label: 'Rechercher', role: 'searchbox' },
    ],
    parameters: { query: 'PC gamer' },
    taskDescription: 'buy_product',
    pageUrl: 'https://www.fnac.com/SearchResult/ResultList.aspx?Search=PC+gamer',
    steps: 1,
  });
  assert.strictEqual(action, null);
});

check('Enter no_effect does not mark search submitted', () => {
  assert.strictEqual(
    marksSearchSubmitted(
      { type: 'submit', ref: '9', source: 'shopping_heuristic' },
      { ok: true, effect: 'no_effect', changed: false }
    ),
    false
  );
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

check('boulanger filter panel opens Trier par before hidden Prix croissant', () => {
  const action = suggestShoppingAction({
    elements: [
      { ref: '10', tag: 'h2', label: 'Famille de produits' },
      { ref: '11', tag: 'button', label: 'Trier par' },
      // Present in DOM but not an open option — must not be clicked first.
      { ref: '15', tag: 'span', label: 'Prix croissant' },
    ],
    parameters: { query: 'aspirateur', sort: 'prix croissant' },
    userInput: 'cherche aspirateur trie par prix croissant',
    pageUrl: 'https://www.boulanger.com/resultats?tr=aspirateur',
    searchSubmitted: true,
    steps: 2,
  });
  assert.ok(action);
  assert.strictEqual(action.type, 'click');
  assert.strictEqual(String(action.ref), '11');
  assert.ok(/trier par/i.test(action.why), action.why);
});

check('boulanger clicks Prix croissant once Trier par options are open', () => {
  const action = suggestShoppingAction({
    elements: [
      { ref: '10', tag: 'h2', label: 'Famille de produits' },
      { ref: '11', tag: 'button', label: 'Trier par' },
      { ref: '16', tag: 'li', role: 'option', label: 'Prix croissant' },
    ],
    parameters: { query: 'aspirateur', sort: 'prix croissant' },
    userInput: 'trie par prix croissant',
    pageUrl: 'https://www.boulanger.com/resultats?tr=aspirateur',
    searchSubmitted: true,
    steps: 3,
  });
  assert.ok(action);
  assert.strictEqual(action.type, 'click');
  assert.strictEqual(String(action.ref), '16');
});

check('heuristic skips covered sort refs', () => {
  const action = suggestShoppingAction({
    elements: [
      { ref: '10', tag: 'h2', label: 'Famille de produits' },
      { ref: '11', tag: 'button', label: 'Trier par' },
      { ref: '15', tag: 'span', label: 'Prix croissant' },
    ],
    parameters: { query: 'aspirateur', sort: 'prix croissant' },
    pageUrl: 'https://www.boulanger.com/resultats?tr=aspirateur',
    searchSubmitted: true,
    avoidRefs: ['11'],
    steps: 3,
  });
  // Covered "Trier par" must not be re-proposed; fall through rather than loop.
  assert.ok(!action || String(action.ref) !== '11');
});

check('boulanger singular Famille de produit still opens Trier par', () => {
  const action = suggestShoppingAction({
    elements: [
      { ref: '10', tag: 'summary', label: 'Famille de produit' },
      { ref: '11', tag: 'button', label: 'Trier par' },
      { ref: '15', tag: 'button', label: 'Filtrer par Prix croissant' },
    ],
    parameters: { query: 'aspirateur', sort: 'prix croissant' },
    pageUrl: 'https://www.boulanger.com/resultats?tr=aspirateur',
    searchSubmitted: true,
    steps: 2,
  });
  assert.ok(action);
  assert.strictEqual(String(action.ref), '11');
  assert.ok(/trier par/i.test(action.why), action.why);
});

check('Filtrer par Prix croissant is never treated as the sort control', () => {
  const action = suggestShoppingAction({
    elements: [
      { ref: '11', tag: 'button', label: 'Trier par' },
      { ref: '15', tag: 'button', label: 'Filtrer par Prix croissant' },
    ],
    parameters: { query: 'aspirateur', sort: 'prix croissant' },
    pageUrl: 'https://www.boulanger.com/resultats?tr=aspirateur',
    searchSubmitted: true,
    steps: 2,
  });
  assert.ok(action);
  assert.notStrictEqual(String(action.ref), '15');
});

check('does not click Filtrer when filter panel is already open', () => {
  const action = suggestShoppingAction({
    elements: [
      { ref: '8', tag: 'button', label: 'Filtrer' },
      { ref: '10', tag: 'h2', label: 'Famille de produits' },
      { ref: '12', tag: 'button', label: 'Afficher les 842 résultats' },
      // No Trier par stamped — still must not re-click Filtrer.
    ],
    parameters: { query: 'aspirateur', sort: 'prix croissant' },
    pageUrl: 'https://www.boulanger.com/resultats?tr=aspirateur',
    searchSubmitted: true,
    steps: 2,
  });
  assert.ok(!action || String(action.ref) !== '8');
  if (action) {
    assert.ok(!/panneau de filtres/i.test(action.why || ''), action.why);
  }
});

check('boulanger radiogroup clicks Prix croissant not Pertinence', () => {
  // From live sort_dom_debug: options are role=radio; Pertinence is already checked.
  const action = suggestShoppingAction({
    elements: [
      { ref: '14', tag: 'button', label: 'Filtrer', id: 'filterBtn' },
      { ref: '10', tag: 'h2', label: 'Famille de produits' },
      {
        ref: '13',
        tag: 'div',
        role: 'radio',
        label: 'Pertinence',
        ariaChecked: 'true',
      },
      {
        ref: '15',
        tag: 'div',
        role: 'radio',
        label: 'Prix croissant',
        ariaChecked: 'false',
      },
    ],
    parameters: { query: 'aspirateur', sort: 'prix croissant' },
    pageUrl: 'https://www.boulanger.com/resultats?tr=aspirateur',
    searchSubmitted: true,
    steps: 2,
  });
  assert.ok(action);
  assert.strictEqual(String(action.ref), '15');
  assert.ok(/prix croissant/i.test(action.why), action.why);
  assert.notStrictEqual(String(action.ref), '13');
});

check('closed details radios open Trier par summary first', () => {
  // Live failure: radios stamped with rects while parent <details> is closed;
  // Famille covers the phantom radio. Must open Trier par, not click ref 15.
  // The SUMMARY is also insideClosedDetails (it lives in the closed <details>) —
  // opener lookup must still accept it.
  const action = suggestShoppingAction({
    elements: [
      { ref: '10', tag: 'summary', label: 'Famille de produits' },
      {
        ref: '13',
        tag: 'summary',
        label: 'Trier par',
        insideClosedDetails: true,
        detailsOpen: false,
      },
      {
        ref: '14',
        tag: 'div',
        role: 'radio',
        label: 'Pertinence',
        ariaChecked: 'true',
        insideClosedDetails: true,
        detailsOpen: false,
        detailsLabel: 'Trier par',
      },
      {
        ref: '16',
        tag: 'div',
        role: 'radio',
        label: 'Prix croissant',
        ariaChecked: 'false',
        insideClosedDetails: true,
        detailsOpen: false,
        detailsLabel: 'Trier par',
      },
    ],
    parameters: { query: 'aspirateur', sort: 'prix croissant' },
    pageUrl: 'https://www.boulanger.com/resultats?tr=aspirateur',
    searchSubmitted: true,
    steps: 2,
  });
  assert.ok(action);
  // Actuator opens closed <details> when clicking the radio — prefer ref 16
  // over re-clicking Trier par (that caused repeat_stall on sid 1t28vd).
  assert.strictEqual(String(action.ref), '16');
  assert.ok(/prix croissant/i.test(action.why), action.why);
  assert.notStrictEqual(String(action.ref), '13');
});

check('stamped Prix croissant wins over re-opening Trier par (sid 1t28vd)', () => {
  // DETAILS height 65 + radios stamped: heuristic must not loop on summary 13.
  const action = suggestShoppingAction({
    elements: [
      {
        ref: '13',
        tag: 'summary',
        label: 'Trier par',
        insideClosedDetails: true,
        detailsOpen: false,
      },
      {
        ref: '14',
        tag: 'div',
        role: 'radio',
        label: 'Pertinence',
        ariaChecked: 'true',
        insideClosedDetails: true,
        detailsOpen: false,
        detailsLabel: 'Trier par',
      },
      {
        ref: '16',
        tag: 'div',
        role: 'radio',
        label: 'Prix croissant',
        ariaChecked: 'false',
        insideClosedDetails: true,
        detailsOpen: false,
        detailsLabel: 'Trier par',
      },
      {
        ref: '116',
        tag: 'bl-button',
        label: 'Afficher les 842 résultats',
        inViewport: true,
      },
    ],
    parameters: { query: 'aspirateur', sort: 'prix croissant' },
    pageUrl: 'https://www.boulanger.com/resultats?tr=aspirateur',
    searchSubmitted: true,
    steps: 2,
    history: [
      { type: 'click', ref: '13', ok: true, changed: false, effect: 'no_effect' },
    ],
  });
  assert.ok(action);
  assert.strictEqual(String(action.ref), '16', action && action.why);
  assert.ok(!/ouvrir/i.test(action.why || ''), action.why);
});

check('after Trier par is open, click Prix croissant radio not re-open', () => {
  // Live failure: opened_container succeeded, then heuristic chose
  // "Ouvrir le menu de tri" (ref 13) again instead of Prix croissant (ref 16).
  const action = suggestShoppingAction({
    elements: [
      { ref: '10', tag: 'summary', label: 'Famille de produits' },
      {
        ref: '13',
        tag: 'summary',
        label: 'Trier par',
        detailsOpen: true,
        insideClosedDetails: false,
      },
      {
        ref: '14',
        tag: 'div',
        role: 'radio',
        label: 'Pertinence',
        ariaChecked: 'true',
        detailsOpen: true,
        insideClosedDetails: false,
      },
      {
        ref: '16',
        tag: 'div',
        role: 'radio',
        label: 'Prix croissant',
        ariaChecked: 'false',
        detailsOpen: true,
        insideClosedDetails: false,
      },
    ],
    parameters: { query: 'aspirateur', sort: 'prix croissant' },
    pageUrl: 'https://www.boulanger.com/resultats?tr=aspirateur',
    searchSubmitted: true,
    steps: 3,
  });
  assert.ok(action);
  assert.strictEqual(String(action.ref), '16');
  assert.ok(/prix croissant/i.test(action.why), action.why);
  assert.ok(!/ouvrir/i.test(action.why || ''), action.why);
});

check('visually open radios still win when detailsOpen flag lags false', () => {
  // Boulanger can expand the panel while .open / insideClosedDetails lags.
  // Prefer clicking the unchecked Prix croissant radio over re-opening.
  const action = suggestShoppingAction({
    elements: [
      { ref: '10', tag: 'summary', label: 'Famille de produits' },
      {
        ref: '13',
        tag: 'summary',
        label: 'Trier par',
        insideClosedDetails: true,
        detailsOpen: false,
      },
      {
        ref: '14',
        tag: 'div',
        role: 'radio',
        label: 'Pertinence',
        ariaChecked: 'true',
        insideClosedDetails: true,
        detailsOpen: false,
        detailsLabel: 'Trier par',
      },
      {
        ref: '16',
        tag: 'div',
        role: 'radio',
        label: 'Prix croissant',
        ariaChecked: 'false',
        insideClosedDetails: true,
        detailsOpen: false,
        detailsLabel: 'Trier par',
        // Actuator already opened once this session — treat as available when
        // aria state shows a real radiogroup choice (unchecked target).
        inViewport: true,
      },
    ],
    parameters: { query: 'aspirateur', sort: 'prix croissant' },
    pageUrl: 'https://www.boulanger.com/resultats?tr=aspirateur',
    searchSubmitted: true,
    steps: 3,
    history: [
      {
        type: 'click',
        ref: '13',
        ok: true,
        effect: 'opened_container',
        deferredTargetRef: '16',
      },
    ],
  });
  assert.ok(action);
  assert.strictEqual(String(action.ref), '16', action && action.why);
  assert.ok(!/ouvrir le menu de tri/i.test(action.why || ''), action.why);
});

check('after Prix croissant selected, click Afficher les N résultats', () => {
  const action = suggestShoppingAction({
    elements: [
      { ref: '10', tag: 'summary', label: 'Famille de produits' },
      {
        ref: '13',
        tag: 'summary',
        label: 'Trier par',
        detailsOpen: true,
      },
      {
        ref: '14',
        tag: 'div',
        role: 'radio',
        label: 'Pertinence',
        ariaChecked: 'false',
      },
      {
        ref: '16',
        tag: 'div',
        role: 'radio',
        label: 'Prix croissant',
        ariaChecked: 'true',
      },
      {
        ref: '22',
        tag: 'button',
        label: 'Afficher les 838 résultats',
        inViewport: true,
      },
    ],
    parameters: { query: 'aspirateur', sort: 'prix croissant' },
    pageUrl: 'https://www.boulanger.com/resultats?tr=aspirateur',
    searchSubmitted: true,
    steps: 4,
    history: [
      { type: 'click', ref: '13', ok: true, effect: 'opened_container', deferredTargetRef: '16' },
      { type: 'click', ref: '16', ok: true, changed: true },
    ],
  });
  assert.ok(action);
  assert.strictEqual(String(action.ref), '22');
  assert.ok(/afficher|resultats/i.test(action.why), action.why);
  assert.notStrictEqual(String(action.ref), '16');
});

check('pertinence is not classified as a sort menu opener', () => {
  const action = suggestShoppingAction({
    elements: [
      {
        ref: '13',
        tag: 'div',
        role: 'radio',
        label: 'Pertinence',
        ariaChecked: 'true',
      },
    ],
    parameters: { query: 'aspirateur', sort: 'prix croissant' },
    pageUrl: 'https://www.boulanger.com/resultats?tr=aspirateur',
    searchSubmitted: true,
    steps: 2,
  });
  assert.ok(!action || !/menu de tri/i.test(action.why || ''), action && action.why);
  assert.ok(!action || String(action.ref) !== '13' || !/ouvrir/i.test(action.why || ''));
});

console.log(`\n${checks} checks passed`);
