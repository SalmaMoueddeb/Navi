/**
 * NAVI — the read-results voice command is wired into submitUserTurn, ahead
 * of agent/chat routing.
 *
 * `NaviBrowserConversation.js` uses ES `import`/`export` and closes over a
 * module-level `host` singleton set by a live screen — not requireable or
 * instantiable under plain node, same situation as `NaviBrowserAgent.js`
 * (see mayNavigateEarly.check.js, getPageContext.check.js). Source-text
 * assertions, same convention.
 *
 * Run: node services/__manual__/naviBrowserConversation.check.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(path.join(__dirname, '../NaviBrowserConversation.js'), 'utf8');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

check('parseReadResultsCommand and describeReadResult are imported', () => {
  assert.ok(source.includes("from '@/services/calculations/readResultsCommand'"));
  assert.ok(source.includes('parseReadResultsCommand'));
  assert.ok(source.includes('describeReadResult'));
});

check('the read-result branch checks hasRecentResults before answering', () => {
  const idx = source.indexOf('const readCmd =');
  assert.ok(idx > 0, 'read-result branch not found');
  const block = source.slice(idx, idx + 700);
  assert.ok(block.includes('hasRecentResults()'));
  assert.ok(block.includes('getLastResults()'));
  assert.ok(block.includes("route: 'read_result'"));
});

check('the read-result branch runs before agent/chat routing decides anything', () => {
  const readIdx = source.indexOf('const readCmd =');
  const agentIdx = source.indexOf('const agent = host?.getAgent?.() || null;');
  assert.ok(readIdx > 0 && agentIdx > 0);
  assert.ok(
    readIdx < agentIdx,
    'a read-results command must be answered before it reaches agent/site-switch routing'
  );
});

check('getSharedBrowserAgent is still exported (point 2 regression guard)', () => {
  assert.ok(source.includes('export function getSharedBrowserAgent()'));
});

// --- Q&A routing: a page question must reach routeUserTurn's isQuestion ---

check('looksLikePageQuestion is imported', () => {
  assert.ok(source.includes("from '@/services/calculations/conversationRouting'"));
  assert.ok(source.includes('looksLikePageQuestion'));
});

check('routeFor computes isQuestion from the actual typed text', () => {
  const idx = source.indexOf('export function routeFor(');
  assert.ok(idx > 0, 'routeFor not found');
  const body = source.slice(idx, idx + 500);
  assert.ok(body.includes('isQuestion: looksLikePageQuestion(text)'));
});

check('both call sites in submitUserTurn pass the current text to routeFor', () => {
  const matches = source.match(/routeFor\(\{[^}]*\}\)/g) || [];
  const internal = matches.filter((m) => m.includes('hasImage'));
  assert.ok(internal.length >= 2, `expected at least 2 internal routeFor calls, found ${internal.length}`);
  for (const call of internal) {
    assert.ok(call.includes('text: trimmed'), call);
  }
});

console.log(`\n${checks} checks passed`);
