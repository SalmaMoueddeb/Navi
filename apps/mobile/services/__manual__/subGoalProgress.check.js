/**
 * NAVI — the step list must not lie to the planner.
 *
 * WHY THIS FILE IS MOSTLY FAILURE MODES. The obvious implementation is "mark
 * step n done when the planner said `sub_goal: n` and the page moved", and it is
 * wrong in four ordinary ways — an untagged heuristic action, a cookie banner
 * that counts as `major`, a search submit that changes the URL while the result
 * click is never tagged, and a model that simply omits the field. Each of those
 * is a case below.
 *
 * A step wrongly marked done is skipped for the rest of the run. A step wrongly
 * left open is repeated until the budget is gone — which is the run this whole
 * workstream exists for. Neither failure announces itself, so the guards get
 * tests rather than comments.
 *
 * Run: node services/__manual__/subGoalProgress.check.js
 */

const assert = require('assert');
const {
  updateSubGoals,
  isStepComplete,
  allComplete,
  currentSubGoal,
  searchWasSubmitted,
  looksLikeSearchUrl,
} = require('../calculations/subGoalProgress');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

// The trigger run's step list.
const WIKI_GOALS = [
  { order: 1, action: 'navigate', what: 'Wikipedia', done: false },
  { order: 2, action: 'search', what: 'Rome wars', done: false },
  { order: 3, action: 'open_result', what: 'premier lien', done: false },
];

const RESULTS_URL = 'https://en.wikipedia.org/w/index.php?search=Rome+wars';
const ARTICLE_URL = 'https://en.wikipedia.org/wiki/History_of_Rome';
const HOME_URL = 'https://en.wikipedia.org/wiki/Main_Page';

const analysisOf = (state) => ({ goal_progress: { page_state: state } });
const TYPED_AND_SUBMITTED = [
  { type: 'type', ok: true },
  { type: 'submit', ok: true },
];

// --- the happy path, step by step ------------------------------------------

check('arriving on the site finishes `navigate`', () => {
  const { subGoals, current } = updateSubGoals(WIKI_GOALS, {
    beforeUrl: '',
    afterUrl: HOME_URL,
    targetSite: 'en.wikipedia.org',
  });
  assert.strictEqual(subGoals[0].done, true);
  assert.strictEqual(subGoals[1].done, false);
  assert.strictEqual(current.action, 'search', 'search is now the current step');
});

check('a submitted search that produced results finishes `search`', () => {
  const started = [{ ...WIKI_GOALS[0], done: true }, WIKI_GOALS[1], WIKI_GOALS[2]];
  const { subGoals, current } = updateSubGoals(started, {
    beforeUrl: HOME_URL,
    afterUrl: RESULTS_URL,
    targetSite: 'en.wikipedia.org',
    analysis: analysisOf('results'),
    history: TYPED_AND_SUBMITTED,
  });
  assert.strictEqual(subGoals[1].done, true);
  assert.strictEqual(current.action, 'open_result');
});

check('leaving the results for an article finishes `open_result`', () => {
  const started = [
    { ...WIKI_GOALS[0], done: true },
    { ...WIKI_GOALS[1], done: true },
    WIKI_GOALS[2],
  ];
  const { subGoals } = updateSubGoals(started, {
    beforeUrl: RESULTS_URL,
    afterUrl: ARTICLE_URL,
    targetSite: 'en.wikipedia.org',
    analysis: analysisOf('article'),
    history: TYPED_AND_SUBMITTED,
  });
  assert.strictEqual(subGoals[2].done, true);
  assert.strictEqual(allComplete(subGoals), true, 'the planner may now answer done');
  assert.strictEqual(currentSubGoal(subGoals), null);
});

// --- the four ways the planner's own tag would lie -------------------------

check('a cookie banner dismissal marks NOTHING done', () => {
  // `impact: major` for a reason that has nothing to do with the goal. The
  // naive rule ("page moved + planner said step 2") would retire the search.
  const started = [{ ...WIKI_GOALS[0], done: true }, WIKI_GOALS[1], WIKI_GOALS[2]];
  const { subGoals, changed } = updateSubGoals(started, {
    beforeUrl: HOME_URL,
    afterUrl: HOME_URL,
    targetSite: 'en.wikipedia.org',
    analysis: analysisOf('other'),
    history: [{ type: 'click', ok: true }], // consent button, nothing typed
  });
  assert.strictEqual(changed, false);
  assert.strictEqual(subGoals[1].done, false, 'no search was ever submitted');
});

check('an untagged heuristic action still advances `search`', () => {
  // `suggestShoppingAction` emits actions with no `sub_goal` at all. Progress
  // has to come from the page, not from the tag.
  const started = [{ ...WIKI_GOALS[0], done: true }, WIKI_GOALS[1], WIKI_GOALS[2]];
  const { subGoals } = updateSubGoals(started, {
    beforeUrl: HOME_URL,
    afterUrl: RESULTS_URL,
    targetSite: 'en.wikipedia.org',
    analysis: analysisOf('results'),
    history: [
      { type: 'type', ok: true, source: 'shopping_heuristic' },
      { type: 'click', ok: true, source: 'shopping_heuristic', searchSubmit: true },
    ],
  });
  assert.strictEqual(subGoals[1].done, true);
});

check('`open_result` cannot complete before `search`', () => {
  // Arriving on an article by luck — a "did you mean" redirect, a stale tab —
  // must not retire the search the user actually asked for.
  const { subGoals } = updateSubGoals(WIKI_GOALS, {
    beforeUrl: '',
    afterUrl: ARTICLE_URL,
    targetSite: 'en.wikipedia.org',
    analysis: analysisOf('article'),
    history: [],
  });
  assert.strictEqual(subGoals[0].done, true, 'we did arrive on the site');
  assert.strictEqual(subGoals[1].done, false, 'no search was submitted');
  assert.strictEqual(subGoals[2].done, false, 'so nothing can have been opened from it');
});

check('going back to the results does NOT re-open `search`', () => {
  // THE OSCILLATION. Without "done is forever": open a result, go back, decide
  // the search is unfinished, search again — the original bug with extra steps.
  const finished = [
    { ...WIKI_GOALS[0], done: true },
    { ...WIKI_GOALS[1], done: true },
    { ...WIKI_GOALS[2], done: true },
  ];
  const { subGoals, changed } = updateSubGoals(finished, {
    beforeUrl: ARTICLE_URL,
    afterUrl: RESULTS_URL,
    targetSite: 'en.wikipedia.org',
    analysis: analysisOf('results'),
    history: TYPED_AND_SUBMITTED,
  });
  assert.strictEqual(changed, false);
  assert.deepStrictEqual(subGoals.map((g) => g.done), [true, true, true]);
});

// --- degrading without Agent 6 ---------------------------------------------

check('no Agent 6: rules fall back to the URL, never to `true`', () => {
  const started = [{ ...WIKI_GOALS[0], done: true }, WIKI_GOALS[1], WIKI_GOALS[2]];

  // A search URL after a submit is good enough evidence for `search`.
  const searched = updateSubGoals(started, {
    beforeUrl: HOME_URL,
    afterUrl: RESULTS_URL,
    targetSite: 'en.wikipedia.org',
    analysis: null,
    history: TYPED_AND_SUBMITTED,
  });
  assert.strictEqual(searched.subGoals[1].done, true);

  // But a page that never moved is not a search, analysis or no analysis.
  const stuck = updateSubGoals(started, {
    beforeUrl: HOME_URL,
    afterUrl: HOME_URL,
    targetSite: 'en.wikipedia.org',
    analysis: null,
    history: TYPED_AND_SUBMITTED,
  });
  assert.strictEqual(stuck.subGoals[1].done, false);
});

check('no Agent 6: leaving a search URL for a content URL opens a result', () => {
  const started = [
    { ...WIKI_GOALS[0], done: true },
    { ...WIKI_GOALS[1], done: true },
    WIKI_GOALS[2],
  ];
  const { subGoals } = updateSubGoals(started, {
    beforeUrl: RESULTS_URL,
    afterUrl: ARTICLE_URL,
    targetSite: 'en.wikipedia.org',
    analysis: null,
    history: TYPED_AND_SUBMITTED,
  });
  assert.strictEqual(subGoals[2].done, true);
});

check('no Agent 6: another search page is not an opened result', () => {
  const started = [
    { ...WIKI_GOALS[0], done: true },
    { ...WIKI_GOALS[1], done: true },
    WIKI_GOALS[2],
  ];
  const { subGoals } = updateSubGoals(started, {
    beforeUrl: RESULTS_URL,
    afterUrl: 'https://en.wikipedia.org/w/index.php?search=Rome+empire',
    targetSite: 'en.wikipedia.org',
    analysis: null,
    history: TYPED_AND_SUBMITTED,
  });
  assert.strictEqual(subGoals[2].done, false, 're-searching is not opening a result');
});

// --- filter / sort ----------------------------------------------------------

check('a sort that changed the query string counts', () => {
  const goals = [{ order: 1, action: 'sort', what: 'prix croissant', done: false }];
  const { subGoals } = updateSubGoals(goals, {
    beforeUrl: 'https://x.com/s?q=aspirateur',
    afterUrl: 'https://x.com/s?q=aspirateur&sort=price_asc',
    targetSite: 'x.com',
  });
  assert.strictEqual(subGoals[0].done, true);
});

check('a filter that visibly changed the list counts', () => {
  const goals = [{ order: 1, action: 'filter', what: 'moins de 300€', done: false }];
  const { subGoals } = updateSubGoals(goals, {
    beforeUrl: 'https://x.com/s?q=aspirateur',
    afterUrl: 'https://x.com/s?q=aspirateur',
    targetSite: 'x.com',
    beforeElementCount: 40,
    afterElementCount: 12,
  });
  assert.strictEqual(subGoals[0].done, true);
});

check('a filter that changed nothing does not count', () => {
  const goals = [{ order: 1, action: 'filter', what: 'moins de 300€', done: false }];
  const { subGoals } = updateSubGoals(goals, {
    beforeUrl: 'https://x.com/s?q=aspirateur',
    afterUrl: 'https://x.com/s?q=aspirateur',
    targetSite: 'x.com',
    beforeElementCount: 40,
    afterElementCount: 41,
  });
  assert.strictEqual(subGoals[0].done, false);
});

// --- resultCountChanged: a facet click that filters in place ---------------
//
// THE BOULANGER LOG. BEKO (5) is clicked, the URL does not change (yet — the
// site updates it asynchronously), the element count barely moves, but
// "Afficher les 796 résultats" becomes "Afficher les 5 résultats". None of
// the existing signals in this case see it; `resultCountChanged` — computed
// device-side by `actionEvaluation.js::detectChanges` and threaded through
// `NaviBrowserAgent.js::_updateGoalProgress` — is the one that does.

check('a moved result counter completes filter/sort even with the same URL', () => {
  const goals = [{ order: 1, action: 'filter', what: 'marque Beko', done: false }];
  const { subGoals } = updateSubGoals(goals, {
    beforeUrl: 'https://www.boulanger.com/resultats?tr=aspirateur',
    afterUrl: 'https://www.boulanger.com/resultats?tr=aspirateur',
    targetSite: 'boulanger.com',
    beforeElementCount: 120,
    afterElementCount: 120,
    resultCountChanged: true,
  });
  assert.strictEqual(subGoals[0].done, true);
});

check('resultCountChanged: false does not complete filter/sort by itself', () => {
  const goals = [{ order: 1, action: 'sort', what: 'prix croissant', done: false }];
  const { subGoals } = updateSubGoals(goals, {
    beforeUrl: 'https://www.boulanger.com/resultats?tr=aspirateur',
    afterUrl: 'https://www.boulanger.com/resultats?tr=aspirateur',
    targetSite: 'boulanger.com',
    beforeElementCount: 120,
    afterElementCount: 120,
    resultCountChanged: false,
  });
  assert.strictEqual(subGoals[0].done, false);
});

check('omitting resultCountChanged entirely behaves exactly as before', () => {
  // Regression guard: older callers (or a context object with no signal at
  // all) must fall through to the pre-existing checks, not throw and not
  // silently mark anything done.
  const goals = [{ order: 1, action: 'filter', what: 'moins de 300€', done: false }];
  const { subGoals } = updateSubGoals(goals, {
    beforeUrl: 'https://x.com/s?q=aspirateur',
    afterUrl: 'https://x.com/s?q=aspirateur',
    targetSite: 'x.com',
    beforeElementCount: 40,
    afterElementCount: 41,
  });
  assert.strictEqual(subGoals[0].done, false);
});

check('landing on results alone does NOT complete filter/sort', () => {
  const goals = [{ order: 1, action: 'filter', what: 'prix croissant', done: false }];
  const { subGoals } = updateSubGoals(goals, {
    beforeUrl: 'https://www.fnac.com/',
    afterUrl: 'https://www.fnac.com/SearchResult/ResultList.aspx?Search=PC+gamer',
    targetSite: 'fnac.com',
    analysis: analysisOf('results'),
    history: [{ type: 'navigate', ok: true }],
  });
  assert.strictEqual(subGoals[0].done, false);
});

check('a sort click in history completes filter/sort', () => {
  const goals = [{ order: 1, action: 'sort', what: 'prix croissant', done: false }];
  const { subGoals } = updateSubGoals(goals, {
    beforeUrl: 'https://www.fnac.com/SearchResult/ResultList.aspx?Search=PC',
    afterUrl: 'https://www.fnac.com/SearchResult/ResultList.aspx?Search=PC',
    targetSite: 'fnac.com',
    beforeElementCount: 40,
    afterElementCount: 41,
    history: [
      {
        type: 'click',
        ok: true,
        why: 'Trier du moins cher au plus cher',
        source: 'shopping_heuristic',
      },
    ],
  });
  assert.strictEqual(subGoals[0].done, true);
});

check('a click after type on a non-search control does not count as submit', () => {
  assert.strictEqual(
    searchWasSubmitted([
      { type: 'type', ok: true },
      { type: 'click', ok: true },
    ]),
    false
  );
});

check('existing query params alone do not complete search', () => {
  const started = [{ ...WIKI_GOALS[0], done: true }, WIKI_GOALS[1], WIKI_GOALS[2]];
  const url = 'https://shop.example/catalog?season=summer';
  const { subGoals } = updateSubGoals(started, {
    beforeUrl: url,
    afterUrl: url,
    targetSite: 'shop.example',
    history: [{ type: 'click', ok: true }],
    analysis: null,
  });
  assert.strictEqual(subGoals[1].done, false);
});

check('SPA search: heavy DOM refill completes search without URL change', () => {
  const started = [{ ...WIKI_GOALS[0], done: true }, WIKI_GOALS[1], WIKI_GOALS[2]];
  const { subGoals } = updateSubGoals(started, {
    beforeUrl: 'https://www.youtube.com/',
    afterUrl: 'https://www.youtube.com/',
    targetSite: 'youtube.com',
    history: [
      { type: 'type', ok: true },
      { type: 'click', ok: true, searchSubmit: true },
    ],
    analysis: null,
    beforeElementCount: 15,
    afterElementCount: 80,
  });
  assert.strictEqual(subGoals[1].done, true);
});

check('youtube results URL completes search', () => {
  const goals = [{ order: 1, action: 'search', what: 'fnaf', done: false }];
  assert.strictEqual(
    isStepComplete(goals[0], {
      beforeUrl: 'https://www.youtube.com/',
      afterUrl: 'https://www.youtube.com/results?search_query=fnaf',
      history: [{ type: 'submit', ok: true }],
    }),
    true
  );
});

// --- helpers and hostile input ---------------------------------------------

check('www and subdomains count as the target site', () => {
  const goals = [{ order: 1, action: 'navigate', what: 'wikipedia', done: false }];
  for (const url of [
    'https://en.wikipedia.org/wiki/X',
    'https://www.wikipedia.org/',
    'https://wikipedia.org/',
  ]) {
    const { subGoals } = updateSubGoals(goals, { afterUrl: url, targetSite: 'wikipedia.org' });
    assert.strictEqual(subGoals[0].done, true, url);
  }
  const other = updateSubGoals(goals, {
    afterUrl: 'https://wikipedia.org.evil.com/',
    targetSite: 'wikipedia.org',
  });
  assert.strictEqual(other.subGoals[0].done, false, 'a lookalike host is not the site');
});

check('a search is submitted by submit, or by a search-control click after typing', () => {
  assert.strictEqual(searchWasSubmitted([{ type: 'submit', ok: true }]), true);
  assert.strictEqual(
    searchWasSubmitted([
      { type: 'type', ok: true },
      { type: 'click', ok: true, searchSubmit: true },
    ]),
    true
  );
  // A click BEFORE anything was typed is a menu, a banner, a cookie wall.
  assert.strictEqual(searchWasSubmitted([{ type: 'click', ok: true }]), false);
  // A failed submit is not a submit.
  assert.strictEqual(searchWasSubmitted([{ type: 'submit', ok: false }]), false);
});

check('search URLs are recognised across the shapes sites use', () => {
  for (const url of [
    'https://en.wikipedia.org/w/index.php?search=Rome',
    'https://x.com/search?q=abc',
    'https://x.com/recherche?text=abc',
    'https://boulanger.com/resultats?k=aspirateur',
    'https://www.fnac.com/SearchResult/ResultList.aspx?Search=PC+gamer',
  ]) {
    assert.strictEqual(looksLikeSearchUrl(url), true, url);
  }
  assert.strictEqual(looksLikeSearchUrl('https://en.wikipedia.org/wiki/History'), false);
  assert.strictEqual(
    looksLikeSearchUrl('https://www.fnac.com/localiser-magasin-fnac/w-4'),
    false
  );
});

check('garbage never throws and never invents progress', () => {
  for (const bad of [null, undefined, 'nope', 42, {}]) {
    const out = updateSubGoals(bad, {});
    assert.deepStrictEqual(out.changed, false);
    assert.strictEqual(currentSubGoal(out.subGoals), null);
  }
  const withJunk = updateSubGoals([null, 'x', { order: 1, action: 'navigate', what: 'a' }], {
    afterUrl: '',
    targetSite: '',
  });
  assert.strictEqual(withJunk.subGoals.length, 1, 'unusable entries dropped');
  assert.strictEqual(withJunk.subGoals[0].done, false);
});

check('an unknown action is never silently completed', () => {
  assert.strictEqual(
    isStepComplete({ action: 'teleport' }, { afterUrl: ARTICLE_URL }),
    false
  );
});

check('an empty list is not "all complete"', () => {
  // Otherwise a single-step request, which carries no sub_goals at all, would
  // read as finished before the agent had done anything.
  assert.strictEqual(allComplete([]), false);
  assert.strictEqual(allComplete(null), false);
});

check('THE FOLLOW-UP TRAP: a finished list must not be reused next turn', () => {
  // Not a property of this module — a property of how the agent uses it, and
  // the reason `_resume` sets `_task.subGoals = []`.
  //
  // « ouvre Wikipedia, cherche X, ouvre le premier lien » completes. The user
  // then says « et cherche Y ». If the finished list were carried over,
  // `allComplete` is true on the first evaluated action and the loop breaks
  // with "Navi a terminé" — the follow-up never runs at all.
  const finished = WIKI_GOALS.map((goal) => ({ ...goal, done: true }));
  assert.strictEqual(allComplete(finished), true, 'the previous instruction is done');
  assert.strictEqual(allComplete([]), false, 'a cleared list must not read as finished');
  assert.strictEqual(currentSubGoal([]), null, 'and offers no step to plan for');
});

// --- a search does not end wherever the page happens to go ------------------
//
// THE fnac RUN. The agent clicked « Trouver mon magasin » — the labelled
// neighbour of an icon-only search box — landed on /localiser-magasin-fnac/w-4,
// typed "PC gamer" into the POSTCODE field there, and clicked. The URL had
// moved, `searchWasSubmitted` saw type-then-click, and the final rule here was
// `return !!moved`. So the search was marked done, both sub-goals completed, and
// Navi said « j'ai terminé ce que vous avez demandé » from the store locator.
//
// `moved` is my own addition from an earlier session, put in to fix a Wikipedia
// false negative where a good search landed on a URL the shape test did not
// recognise. It was too broad. The narrower fact that separates the two cases:
// on a real search the TERM is at the destination, and on a wrong turn it is not.
//
// The Wikipedia case that motivated the loose rule is asserted below and must
// stay green.

check('THE REGRESSION: the store locator does not complete a search', () => {
  const goal = { order: 1, action: 'search', what: 'PC gamer', done: false };
  assert.strictEqual(
    isStepComplete(goal, {
      beforeUrl: 'https://www.fnac.com/',
      afterUrl: 'https://www.fnac.com/localiser-magasin-fnac/w-4',
      afterTitle: 'Trouver un magasin Fnac',
      history: [
        { type: 'type', ok: true, textLength: 8 },
        { type: 'click', ok: true, searchSubmit: true },
      ],
    }),
    false,
    'the page moved, but not to the results'
  );
});

check('the real results page does complete it', () => {
  const goal = { order: 1, action: 'search', what: 'PC gamer', done: false };
  assert.strictEqual(
    isStepComplete(goal, {
      beforeUrl: 'https://www.fnac.com/',
      afterUrl: 'https://www.fnac.com/SearchResult/ResultList.aspx?Search=PC+gamer',
      history: [
        { type: 'type', ok: true, textLength: 8 },
        { type: 'click', ok: true, searchSubmit: true },
      ],
    }),
    true
  );
});

check('the term in the TITLE is enough when the URL hides it', () => {
  // Plenty of sites POST the search and show a clean URL.
  const goal = { order: 1, action: 'search', what: 'PC gamer', done: false };
  assert.strictEqual(
    isStepComplete(goal, {
      beforeUrl: 'https://shop.test/',
      afterUrl: 'https://shop.test/produits',
      afterTitle: 'Résultats pour PC gamer — Shop',
      history: [{ type: 'submit', ok: true }],
    }),
    true
  );
});

check('a page that moved with the term nowhere in sight does not complete', () => {
  const goal = { order: 1, action: 'search', what: 'aspirateur', done: false };
  assert.strictEqual(
    isStepComplete(goal, {
      beforeUrl: 'https://shop.test/',
      afterUrl: 'https://shop.test/nos-magasins',
      afterTitle: 'Nos magasins',
      history: [{ type: 'submit', ok: true }],
    }),
    false
  );
});

check('a search-shaped URL still completes without the term anywhere', () => {
  // The shape test comes first and is unchanged: some sites carry an opaque
  // search id rather than the words.
  const goal = { order: 1, action: 'search', what: 'Rome wars', done: false };
  assert.strictEqual(
    isStepComplete(goal, {
      beforeUrl: 'https://en.wikipedia.org/wiki/Main_Page',
      afterUrl: 'https://en.wikipedia.org/w/index.php?search=Rome+wars',
      history: [{ type: 'submit', ok: true }],
    }),
    true
  );
});

check('Agent 6 still outranks every URL heuristic', () => {
  const goal = { order: 1, action: 'search', what: 'PC gamer', done: false };
  assert.strictEqual(
    isStepComplete(goal, {
      beforeUrl: 'https://www.fnac.com/',
      afterUrl: 'https://www.fnac.com/quelque-chose',
      analysis: { goal_progress: { page_state: 'results' } },
      history: [{ type: 'submit', ok: true }],
    }),
    true
  );
});

check('a goal with no term falls back to the shape test alone', () => {
  // `what` is optional — a derived sub-goal may carry nothing useful.
  const goal = { order: 1, action: 'search', done: false };
  assert.strictEqual(
    isStepComplete(goal, {
      beforeUrl: 'https://shop.test/',
      afterUrl: 'https://shop.test/search?q=x',
      history: [{ type: 'submit', ok: true }],
    }),
    true
  );
});

console.log(`\n${checks} checks passed.`);
