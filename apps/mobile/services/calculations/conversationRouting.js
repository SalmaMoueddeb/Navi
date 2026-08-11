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
 *
 * A QUESTION IS THE SAME KIND OF EXCEPTION, ADDED LATER. "canContinue &&
 * isPageOpen -> agent" is exactly true right after a task finishes — the
 * moment someone is most likely to ask "qu'est-ce qu'il y a sur cette page ?"
 * Unrouted, that sentence went to `agent.continueWithUserInput`, which reads
 * it as a browsing INSTRUCTION (brand/sort heuristics, then a replanned
 * click) — never as something to answer. The page-content Q&A the chat model
 * can now do (see routers/chat.py::_page_context_prompt_block) was reachable
 * in theory and unreachable in the one moment it mattered. `isQuestion` is
 * the same shape of override the photo check already is: a narrow, checked
 * exception to "the agent gets the follow-up", not a new default.
 */

const { normalizeText } = require('./textNormalize');

// Word-boundary only, never a bare substring match, so "quelconque" does not
// trigger on "quel" and "acheter" does not trigger on "ou" hiding inside it.
// Unambiguous anywhere in the sentence: nothing ordinary in a browsing
// instruction happens to contain these as whole words.
const QUESTION_WORD_RE =
  /\b(qu est ce|qui est ce|quoi|quel|quelle|quels|quelles|comment|pourquoi|combien|est ce que|est ce qu)\b/;

// "ou" (accent-stripped "où") and "qui" are NOT safe to match anywhere —
// "ou" is also the everyday conjunction ("un café ou un thé"), "qui" is also
// the everyday relative pronoun ("le produit qui coûte le moins cher"), and
// both of those are ordinary browsing sentences, not questions. Anchored to
// the start of the sentence instead: "Où sont les moins chers ?" and "Qui a
// écrit cet article ?" open with the interrogative; "le produit qui coûte…"
// never does.
const QUESTION_OPENER_RE = /^(ou|qui)\b/;

/**
 * Does this sentence read as a question rather than an instruction?
 *
 * Deliberately loose in one direction only: a false positive here just means
 * a question-shaped new task goes through Agent 5 instead of straight to the
 * agent loop — which is where a genuinely new request belongs anyway. A false
 * negative is the actual cost (a real question misrouted as an instruction),
 * so word coverage is generous.
 *
 * @param {string} text
 * @returns {boolean}
 */
function looksLikePageQuestion(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return false;
  if (trimmed.endsWith('?')) return true;

  const normalized = normalizeText(trimmed).replace(/['-]/g, ' ').replace(/\s+/g, ' ').trim();
  return QUESTION_WORD_RE.test(normalized) || QUESTION_OPENER_RE.test(normalized);
}

/**
 * @param {object} signals
 * @param {boolean} signals.hasHost        the browser screen is mounted
 * @param {boolean} signals.isAwaitingUser the loop is parked on a question
 * @param {boolean} signals.canContinue    a finished run could take a follow-up
 * @param {boolean} signals.isPageOpen     a page is actually loaded, not the
 *                                         search home screen or an error
 * @param {boolean} signals.hasImage       the turn carries a photo
 * @param {boolean} signals.isQuestion     the turn reads as a question about
 *                                         the page, not an instruction to it
 * @returns {'agent'|'chat'}
 */
function routeUserTurn({
  hasHost = false,
  isAwaitingUser = false,
  canContinue = false,
  isPageOpen = false,
  hasImage = false,
  isQuestion = false,
} = {}) {
  // No browser on screen: there is nothing to follow up on, and the handoff
  // singleton will carry any task that comes out of the chat.
  if (!hasHost) return 'chat';

  // A photo has no meaning to the agent — it plans against a DOM snapshot, not
  // an image — and Agent 5 does handle them. Checked before the parked case on
  // purpose: sending a picture while the agent waits for a word is the user
  // changing the subject, and the picture must not be thrown away for it.
  if (hasImage) return 'chat';

  // The agent asked something and the loop is waiting. This outranks every
  // other consideration, including a question, including a reply still
  // streaming in the chat — an answer to a pending clarification must never
  // be read as a fresh question about the page.
  if (isAwaitingUser) return 'agent';

  // A finished run, on a page the user can still see. This is the case that
  // makes browsing conversational rather than one-shot — UNLESS the words
  // are a question, which the agent loop has no way to answer.
  if (canContinue && isPageOpen && !isQuestion) return 'agent';

  return 'chat';
}

module.exports = { routeUserTurn, looksLikePageQuestion };
