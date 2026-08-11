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
const { routeUserTurn, looksLikePageQuestion } = require('../calculations/conversationRouting');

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

// --- isQuestion: a question about the page reaches the Q&A-capable chat --

check('a page question after a finished task reaches the chat, not the agent', () => {
  // THE BUG. "qu'est-ce qu'il y a sur cette page ?" right after a search
  // used to go to agent.continueWithUserInput — a browsing instruction
  // handler with no way to answer a question.
  assert.strictEqual(routeUserTurn(browsing({ isQuestion: true })), 'chat');
});

check('a pending clarification still wins over a question', () => {
  // Answering "oui" to a parked confirmation must never be read as a fresh
  // question about the page, even if it happened to look like one.
  assert.strictEqual(
    routeUserTurn(browsing({ isQuestion: true, isAwaitingUser: true })),
    'agent'
  );
});

check('without isQuestion, the existing follow-up case is untouched', () => {
  // Regression guard: omitting the new signal must behave exactly as before.
  assert.strictEqual(routeUserTurn(browsing()), 'agent');
  assert.strictEqual(routeUserTurn(browsing({ isQuestion: false })), 'agent');
});

check('a question with no page open still goes to chat (same as before)', () => {
  assert.strictEqual(
    routeUserTurn(browsing({ isPageOpen: false, isQuestion: true })),
    'chat'
  );
});

// --- looksLikePageQuestion ------------------------------------------------

check('a trailing question mark is always a question', () => {
  assert.strictEqual(looksLikePageQuestion('le prix ?'), true);
});

check('common French interrogatives are recognised, accents or not', () => {
  for (const text of [
    "Qu'est-ce qu'il y a sur cette page",
    'Quel est le prix du premier',
    'Comment ça marche',
    'Pourquoi ce produit est en rupture',
    'Combien coûte la livraison',
    "Est-ce que c'est en stock",
  ]) {
    assert.strictEqual(looksLikePageQuestion(text), true, text);
  }
});

check('où (opener only) is recognised, accented or not', () => {
  assert.strictEqual(looksLikePageQuestion('Où sont les moins chers'), true);
  assert.strictEqual(looksLikePageQuestion('ou sont les moins chers'), true);
});

check('qui (opener only) is recognised', () => {
  assert.strictEqual(looksLikePageQuestion('Qui a écrit cet article'), true);
});

check('ordinary sentences containing "ou" or "qui" mid-sentence are not questions', () => {
  // THE FALSE-POSITIVE THIS AVOIDS. "ou" (or) and "qui" (relative pronoun)
  // are everyday words unrelated to "où" (where) and "qui a…" (who) once
  // accents are stripped — anchoring them to the sentence opener is what
  // keeps ordinary browsing instructions from being misread as questions.
  assert.strictEqual(looksLikePageQuestion('un café ou un thé'), false);
  assert.strictEqual(
    looksLikePageQuestion('choisis le produit qui coûte le moins cher'),
    false
  );
});

check('browsing instructions are not questions', () => {
  for (const text of [
    'filtre selon le prix',
    'clique sur le premier',
    'va sur amazon.fr',
    'ajoute au panier',
  ]) {
    assert.strictEqual(looksLikePageQuestion(text), false, text);
  }
});

check('garbage input never throws', () => {
  for (const bad of [null, undefined, '', '   ', 42, {}]) {
    assert.strictEqual(looksLikePageQuestion(bad), false, JSON.stringify(bad));
  }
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
