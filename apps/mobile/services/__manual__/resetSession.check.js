/**
 * NAVI — a session reset must stop everything, not just make the chat look
 * empty.
 *
 * WHAT WAS MISSING. `resetChatSession()` already aborts the chat stream
 * correctly (`NaviChatbotService.reset()` → `cancel()` →
 * `_abortController.abort()`, verified below) — that half was never broken.
 * What was missing sat one layer up: if `NaviBrowserAgent` was mid-task, its
 * own loop kept calling `/api/v1/browser/plan` every step, oblivious to the
 * chat being reset, because nothing in the reset path ever touched it.
 * `NaviIntakeScreen.js::onReset` now stops the agent (and clears
 * `NaviContextManager`, the last-search/filter state a follow-up like
 * "lis-moi le premier" would otherwise answer from) before resetting the
 * chat — this file checks that ordering held, source-text style, the same
 * technique this suite already uses for methods on classes too large/
 * stateful to instantiate here (see naviAgentScripts.check.js,
 * mayNavigateEarly.check.js).
 *
 * Run: node services/__manual__/resetSession.check.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const intakeSource = fs.readFileSync(
  path.join(__dirname, '../../components/NaviIntakeScreen.js'),
  'utf8'
);
const conversationSource = fs.readFileSync(
  path.join(__dirname, '../NaviBrowserConversation.js'),
  'utf8'
);
const chatbotSource = fs.readFileSync(
  path.join(__dirname, '../NaviChatbotService.js'),
  'utf8'
);

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

function onResetBody() {
  const start = intakeSource.indexOf('const onReset = () => {');
  assert.ok(start > 0, 'onReset not found');
  const end = intakeSource.indexOf('};', start);
  assert.ok(end > start);
  return intakeSource.slice(start, end);
}

check('onReset stops the active browser agent', () => {
  const body = onResetBody();
  assert.ok(
    /getSharedBrowserAgent\(\)\?\.stop\(/.test(body),
    'onReset must stop any running NaviBrowserAgent'
  );
});

check('onReset clears the product/session context', () => {
  const body = onResetBody();
  assert.ok(
    /getNaviContextManager\(\)\.reset\(\)/.test(body),
    'onReset must clear NaviContextManager (last search results, filters)'
  );
});

check('the agent is stopped before the chat session is reset', () => {
  const body = onResetBody();
  // The CALL, not the explanatory comment above it that also names the
  // function — indexOf on the bare text would find the comment first.
  const agentCallIdx = body.indexOf('getSharedBrowserAgent()?.stop(');
  const chatCallIdx = body.indexOf('resetChatSession();');
  assert.ok(agentCallIdx >= 0 && chatCallIdx >= 0, 'both calls must be present');
  assert.ok(
    agentCallIdx < chatCallIdx,
    'stopping the agent must happen before resetChatSession(), so no browser-agent API call is still in flight once the reset is done'
  );
});

check('getSharedBrowserAgent reads the same host singleton as isAgentAwaitingUser', () => {
  const idx = conversationSource.indexOf('export function getSharedBrowserAgent()');
  assert.ok(idx > 0, 'getSharedBrowserAgent not exported');
  const body = conversationSource.slice(idx, idx + 200);
  assert.ok(body.includes('host?.getAgent?.()'));
});

// --- regression guard: the chat-stream half was never actually broken -----

check('NaviChatbotService.reset() still aborts the in-flight stream first', () => {
  const idx = chatbotSource.indexOf('reset() {');
  assert.ok(idx > 0);
  const body = chatbotSource.slice(idx, idx + 200);
  assert.ok(body.includes('this.cancel()'));
  assert.ok(chatbotSource.includes('this._abortController?.abort()'));
});

check('NaviChatbotService.reset() clears history and sessionId', () => {
  const idx = chatbotSource.indexOf('reset() {');
  const body = chatbotSource.slice(idx, idx + 200);
  assert.ok(body.includes('this.history = []'));
  assert.ok(body.includes('this.sessionId = null'));
});

console.log(`\n${checks} checks passed`);
