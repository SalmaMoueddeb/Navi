/**
 * NAVI — one question, decided in one place: agent, or chat?
 *
 * WHY THIS IS ITS OWN PURE MODULE. Four surfaces send user turns — the chat
 * tab's composer, the dock over the live page, the floating mic, and the answer
 * field in the dock's agent-status header — and every one has to reach the same
 * verdict about the same words. Four copies of this decision is four chances for
 * "oui" to be treated as a new web search on one surface and as the answer to a
 * question on another. `NaviBrowserConversation` does the wiring; the decision
 * is here, where it can be asserted without a bundler, a WebView, or a network.
 *
 * WHAT THE VERDICTS MEAN.
 *
 *   'agent'  the words belong to the browser agent: it is parked on a question
 *            it asked, or it has finished a step on a page the user is still
 *            looking at and this is the next instruction for it. Sending these
 *            through Agent 5 instead would re-classify a follow-up as a fresh
 *            request — "et ceux à Tunis ?" becomes a new search, the agent
 *            navigates back to the home page, and the results the user was
 *            looking at are gone.
 *
 *   'chat'   everything else, including every first request. Agent 5 sees it,
 *            with the current page as context, and decides whether there is a
 *            task in it.
 *
 * THE ORDER OF THE RULES IS THE DESIGN. A parked agent wins over everything,
 * because a user answering a question must never have that answer read as a new
 * task. An image never goes to the agent, because the agent cannot act on one
 * and routing it there would silently discard it. And a busy agent — mid-click,
 * not waiting — falls to the chat rather than queueing, so the user gets an
 * answer instead of silence and the agent is not interrupted mid-action.
 */

/**
 * @param {object} signals
 * @param {boolean} signals.hasHost        the browser screen is mounted
 * @param {boolean} signals.isAwaitingUser the loop is parked on a question
 * @param {boolean} signals.canContinue    a finished run could take a follow-up
 * @param {boolean} signals.isPageOpen     a page is actually loaded, not the
 *                                         search home screen or an error
 * @param {boolean} signals.hasImage       the turn carries a photo
 * @returns {'agent'|'chat'}
 */
function routeUserTurn({
  hasHost = false,
  isAwaitingUser = false,
  canContinue = false,
  isPageOpen = false,
  hasImage = false,
} = {}) {
  // No browser on screen: there is nothing to follow up on, and the handoff
  // singleton will carry any task that comes out of the chat.
  if (!hasHost) return 'chat';

  // A photo has no meaning to the agent — it plans against a DOM snapshot, not
  // an image — and Agent 5 does handle them. Checked before the parked case on
  // purpose: sending a picture while the agent waits for a word is the user
  // changing the subject, and the picture must not be thrown away for it.
  if (hasImage) return 'chat';

  // The agent asked something and the loop is waiting. This outranks every other
  // consideration, including a reply still streaming in the chat.
  if (isAwaitingUser) return 'agent';

  // A finished run, on a page the user can still see. This is the case that
  // makes browsing conversational rather than one-shot.
  if (canContinue && isPageOpen) return 'agent';

  return 'chat';
}

module.exports = { routeUserTurn };
