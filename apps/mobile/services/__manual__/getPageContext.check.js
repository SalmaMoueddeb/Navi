/**
 * NAVI — the chat's page context must say when the page description is
 * stale, not just report it as if it were current.
 *
 * WHAT WAS MISSING. `getPageContext()` sends `page_summary`/`headings`/
 * `site_type` from `this._analysis` (Agent 6's last completed read of SOME
 * page) alongside `url`/`result_sample` from `this._lastSnapshot` (the
 * CURRENT page, always). `_refreshAnalysisIfUrlChanged` re-fires Agent 6 on
 * navigation, but that is async, rate-limited, and budgeted — a fast
 * follow-up question ("qu'est-ce qu'il y a sur cette page ?" right after a
 * search) can land before the re-analysis catches up, and nothing told the
 * chat model which half of the object to trust when they disagree.
 *
 * `NaviBrowserAgent` is a large stateful class (WebView refs, timers) with
 * no path to real instantiation under plain node — every check file that
 * touches it reads its source as text instead (see mayNavigateEarly.check.js,
 * performActionFingerprint.check.js, naviAgentScripts.check.js). This one
 * additionally asserts on the RETURNED SHAPE by grep, since the field is a
 * simple boolean expression this format can still catch a broken version of.
 *
 * Run: node services/__manual__/getPageContext.check.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(path.join(__dirname, '../NaviBrowserAgent.js'), 'utf8');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

function getPageContextBody() {
  const start = source.indexOf('getPageContext() {');
  assert.ok(start > 0, 'getPageContext not found');
  const end = source.indexOf('\n  /**', start);
  assert.ok(end > start, 'could not bound getPageContext by the next doc comment');
  return source.slice(start, end);
}

check('analysis_matches_current_page is present in the returned shape', () => {
  const body = getPageContextBody();
  assert.ok(body.includes('analysis_matches_current_page:'));
});

check('it compares the analysis URL against the LIVE snapshot URL, not against itself', () => {
  const body = getPageContextBody();
  const line = body
    .split('\n')
    .find((l) => l.includes('analysis_matches_current_page:'));
  assert.ok(line, 'field line not found');
  assert.ok(line.includes('analysis?.url'), line);
  assert.ok(line.includes('live?.url'), line);
});

check('an absent analysis (session just started) is never reported as matching', () => {
  const body = getPageContextBody();
  const line = body.split('\n').find((l) => l.includes('analysis_matches_current_page:'));
  // `!!analysis?.url && ...` — an undefined analysis.url must short-circuit
  // to false, not to `'' === ''` being true for two empty strings.
  assert.ok(/!!analysis\?\.url\s*&&/.test(line), line);
});

// --- the fields this is meant to disambiguate are still both present ------

check('the always-live fields (url, result_sample) are still sent', () => {
  const body = getPageContextBody();
  assert.ok(body.includes('url: live?.url'));
  assert.ok(body.includes('result_sample: resultSample'));
});

check('the analysis-derived fields (page_summary, headings, site_type) are still sent', () => {
  const body = getPageContextBody();
  assert.ok(body.includes('page_summary: analysis?.page_summary'));
  assert.ok(body.includes('site_type: analysis?.site_type'));
  assert.ok(body.includes('headings: (structure.headings'));
});

console.log(`\n${checks} checks passed`);
