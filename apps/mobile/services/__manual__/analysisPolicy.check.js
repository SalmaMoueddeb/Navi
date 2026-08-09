/**
 * NAVI — Agent 6 must not spend the whole system's quota on itself.
 *
 * THE SESSION THIS IS WRITTEN AGAINST. One boulanger run made six
 * `/web/analyze` calls, because the old rule was "re-analyse whenever the URL
 * changes" and a shop changes its URL when you sort, filter or paginate. The
 * server log:
 *
 *   [gemini_client] cooling down 19.2s after rate limit
 *   [agent6] groq failed: tokens per day (TPD): Limit 100000, Used 98808
 *   [agent6] provider {'provider': 'mistral'}
 *
 * Agent 6 exhausted Gemini and Groq, so the PLANNER — which runs once per step
 * — fell through to the slowest provider for the rest of the session. The user
 * experienced that as latency, and its cause was an orientation call nobody
 * asked for.
 *
 * Run: node services/__manual__/analysisPolicy.check.js
 */

const assert = require('assert');
const {
  shouldAnalyse,
  pageIdentity,
  MIN_INTERVAL_MS,
  MAX_PER_SESSION,
} = require('../calculations/analysisPolicy');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

const SHOP = 'https://www.boulanger.com/c/aspirateur-balai';

check('the first page of a session is always analysed', () => {
  const out = shouldAnalyse({ previousUrl: '', nextUrl: SHOP });
  assert.strictEqual(out.analyse, true);
  assert.strictEqual(out.reason, 'first_page');
});

check('THE QUOTA BURN: a sort or a filter is not a new page', () => {
  for (const changed of [
    `${SHOP}?sort=price_asc`,
    `${SHOP}?page=2`,
    `${SHOP}#results`,
    `${SHOP}/`,
    `${SHOP}?tri=moins-cher&page=3`,
  ]) {
    const out = shouldAnalyse({ previousUrl: SHOP, nextUrl: changed, count: 1 });
    assert.strictEqual(out.analyse, false, changed);
    assert.strictEqual(out.reason, 'same_page', changed);
  }
});

check('a genuinely different page is analysed', () => {
  const out = shouldAnalyse({
    previousUrl: SHOP,
    nextUrl: 'https://www.boulanger.com/ref/dyson-v15',
    count: 1,
    lastAt: 0,
    now: MIN_INTERVAL_MS + 1,
  });
  assert.strictEqual(out.analyse, true);
  assert.strictEqual(out.reason, 'new_page');
});

check('a redirect chain counts once, not three times', () => {
  // SPA route changes and redirects fire several times within a second.
  const out = shouldAnalyse({
    previousUrl: 'https://boulanger.com/a',
    nextUrl: 'https://boulanger.com/b',
    lastAt: 1000,
    now: 1000 + MIN_INTERVAL_MS - 1,
    count: 1,
  });
  assert.strictEqual(out.analyse, false);
  assert.strictEqual(out.reason, 'too_soon');
});

check('a session has a hard ceiling', () => {
  const out = shouldAnalyse({
    previousUrl: 'https://boulanger.com/a',
    nextUrl: 'https://boulanger.com/z',
    count: MAX_PER_SESSION,
    lastAt: 0,
    now: 10 * MIN_INTERVAL_MS,
  });
  assert.strictEqual(out.analyse, false);
  assert.strictEqual(out.reason, 'session_cap');
});

check('the cap never blocks the first page', () => {
  // A new task on a new site must not inherit the previous session's spend —
  // and `first_page` is checked before the cap for exactly that reason.
  const out = shouldAnalyse({ previousUrl: '', nextUrl: SHOP, count: 99 });
  assert.strictEqual(out.analyse, true);
});

check('a caller that knows better can force it', () => {
  const out = shouldAnalyse({
    previousUrl: SHOP,
    nextUrl: `${SHOP}?sort=price`,
    count: 1,
    force: true,
  });
  assert.strictEqual(out.analyse, true);
  assert.strictEqual(out.reason, 'forced');
});

check('page identity ignores query, fragment and trailing slash', () => {
  const base = pageIdentity(SHOP);
  for (const variant of [`${SHOP}?a=1`, `${SHOP}#x`, `${SHOP}/`, SHOP.toUpperCase()]) {
    assert.strictEqual(pageIdentity(variant), base, variant);
  }
  assert.notStrictEqual(pageIdentity('https://boulanger.com/ref/dyson'), base);
});

check('garbage never throws and never analyses', () => {
  for (const bad of [null, undefined, '', '   ', 42]) {
    assert.strictEqual(shouldAnalyse({ previousUrl: SHOP, nextUrl: bad }).analyse, false);
  }
  assert.strictEqual(shouldAnalyse().analyse, false);
});

// --- the whole boulanger session, replayed ---------------------------------

check('the six-call session becomes two', () => {
  const visited = [
    'https://www.boulanger.com/',                       // landing
    'https://www.boulanger.com/?consent=1',             // consent banner
    'https://www.boulanger.com/c/aspirateur-balai',     // category
    'https://www.boulanger.com/c/aspirateur-balai?tri=prix',
    'https://www.boulanger.com/c/aspirateur-balai?tri=prix&page=2',
    'https://www.boulanger.com/c/aspirateur-balai#top',
  ];

  let previousUrl = '';
  let count = 0;
  let lastAt = 0;
  let now = 0;
  const analysed = [];

  for (const url of visited) {
    now += 5000; // the session ran fast — five seconds a step
    const out = shouldAnalyse({ previousUrl, nextUrl: url, count, lastAt, now });
    if (out.analyse) {
      analysed.push(url);
      count += 1;
      lastAt = now;
    }
    previousUrl = url;
  }

  assert.strictEqual(analysed.length, 2, `expected 2 analyses, got ${analysed.length}`);
  assert.ok(analysed[0].endsWith('boulanger.com/'), 'the landing page');
  assert.ok(analysed[1].includes('aspirateur-balai'), 'and the category page');
});

console.log(`\n${checks} checks passed.`);
