/**
 * NAVI — assert that the user's words go where the user meant them to go.
 *
 * The cases below are the specific ways a conversational browser gets this
 * wrong, each written as the thing it prevents:
 *
 *   - "oui" answering the agent's question, re-classified as a fresh web task;
 *   - "et ceux à Tunis ?" restarting the search from the site's home page,
 *     throwing away the results on screen;
 *   - a photo silently discarded because it arrived while the agent was waiting;
 *   - a first request captured by an agent that finished ten minutes ago.
 *
 * Run: node services/__manual__/conversationRouting.check.js
 */

const assert = require('assert');
const { routeUserTurn } = require('../calculations/conversationRouting');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

/** The browser is up, a page is loaded, the agent is idle between instructions. */
function browsing(overrides = {}) {
  return {
    hasHost: true,
    isAwaitingUser: false,
    canContinue: true,
    isPageOpen: true,
    hasImage: false,
    ...overrides,
  };
}

check('with no browser on screen, everything is a chat turn', () => {
  // The chat tab with the Navigator unmounted. Any task that comes out goes
  // through the handoff singleton instead.
  assert.strictEqual(routeUserTurn({ hasHost: false, isAwaitingUser: true }), 'chat');
  assert.strictEqual(routeUserTurn(), 'chat');
});

check('a parked agent gets the answer it is waiting for', () => {
  assert.strictEqual(routeUserTurn(browsing({ isAwaitingUser: true })), 'agent');
});

check('a parked agent wins even with no page open', () => {
  // The agent can be waiting while the WebView is mid-navigation. The answer is
  // still the answer.
  assert.strictEqual(
    routeUserTurn(browsing({ isAwaitingUser: true, isPageOpen: false, canContinue: false })),
    'agent'
  );
});

check('a follow-up on a live page continues the same session', () => {
  // THE CASE THE WHOLE FEATURE IS FOR. Sending this to Agent 5 would classify it
  // as a new search, navigate back to the site root, and lose the results.
  assert.strictEqual(routeUserTurn(browsing()), 'agent');
});

check('a finished agent with no page open does not capture the next turn', () => {
  // The user went back to the search home screen. Whatever they say next is a
  // new request, not a follow-up on a page that is no longer there.
  assert.strictEqual(routeUserTurn(browsing({ isPageOpen: false })), 'chat');
});

check('an agent that cannot take a follow-up does not capture the turn', () => {
  // `canContinue` is false in three situations that must all behave alike:
  // stopped by the user, refused before it began, and mid-step with nothing
  // being waited on. In the last of those the user gets a reply instead of
  // silence, and the agent is not interrupted between snapshot and action.
  assert.strictEqual(routeUserTurn(browsing({ canContinue: false })), 'chat');
});

check('a photo never goes to the agent, even while it waits', () => {
  // The agent plans against a DOM snapshot and has nowhere to put an image.
  // Routing it there would discard it with no message to the user.
  assert.strictEqual(routeUserTurn(browsing({ hasImage: true })), 'chat');
  assert.strictEqual(
    routeUserTurn(browsing({ hasImage: true, isAwaitingUser: true })),
    'chat'
  );
});

check('the decision is a pure function of its signals', () => {
  // No hidden state: the same signals must give the same verdict every time, or
  // two surfaces asking in the same moment could disagree.
  const signals = browsing({ isAwaitingUser: true });
  const verdicts = new Set([
    routeUserTurn(signals),
    routeUserTurn(signals),
    routeUserTurn({ ...signals }),
  ]);
  assert.strictEqual(verdicts.size, 1);
});

console.log(`\n${checks} checks passed`);
