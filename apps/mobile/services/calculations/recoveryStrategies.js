/**
 * NAVI — what to try when an action achieved nothing.
 *
 * WHY A MODULE AND NOT MORE BRANCHES IN THE LOOP. Four of these five decisions
 * already existed inside `_runLoop`, spread across the guard-verdict handling,
 * the transient-plan retry and the repeat detector. They worked, but they were
 * unreachable from a test: exercising them meant driving a real WebView. Pulling
 * the DECISION out — leaving the loop to carry it out — is what makes the
 * recovery policy something that can be asserted.
 *
 * THE ONE GENUINELY NEW STRATEGY IS `use_vision`. Today a screenshot is sent
 * when the page looks sparse or the planner repeats itself. "The click succeeded
 * and nothing changed" is a third trigger and a better one — it is the exact
 * signature of a click that landed on an overlay, or on a widget that only
 * listens for `pointerdown`. A picture answers that; a longer element list does
 * not.
 *
 * RETURNS A SUGGESTION, NEVER AN ACTION. Nothing here touches the page. The loop
 * decides whether to follow the advice, and every action it then performs still
 * crosses `agentGuards` unchanged.
 */

const { actionKey } = require('./repeatDetection');

/** How long to wait before retrying something that timed out. */
const RETRY_WAIT_MS = 2000;

/** After this many attempts at the same action, stop guessing and ask. */
const MAX_ATTEMPTS_BEFORE_ASKING = 2;

function lastActionsMatch(history, action) {
  if (!Array.isArray(history) || history.length < 2 || !action) return false;
  const key = actionKey(action);
  const recent = history.slice(-2);
  return recent.every((past) => past && actionKey(past) === key);
}

/**
 * The next thing worth trying, or null when nothing here applies.
 *
 * @param {object} action    what was attempted
 * @param {object} result    what came back from the page
 * @param {object} snapshot  the page as it is NOW (after the action)
 * @param {object} context   `{history, attemptCount, guardReason}`
 */
function suggestRecovery(action, result, snapshot, context = {}) {
  const { history = [], attemptCount = 1, guardReason = null } = context;

  // A value that belonged in another box. The binding already knows which one,
  // so the question can name it — « que faut-il mettre dans X ? » is answerable
  // in a way that « je n'ai pas pu » is not.
  if (guardReason === 'wrong_field') {
    return {
      strategy: 'ask_user_wrong_field',
      question:
        'Je ne suis pas sûr du champ à remplir. Pouvez-vous me dire où doit aller cette information ?',
    };
  }

  // Nothing came back at all. Usually the page was mid-navigation; a short wait
  // and one more attempt costs less than a question.
  if (result?.error === 'timeout' && attemptCount < MAX_ATTEMPTS_BEFORE_ASKING) {
    return { strategy: 'retry_with_wait', waitMs: RETRY_WAIT_MS, thenRetry: action };
  }

  // The element moved between the plan and the click. Deliberately NOT a
  // "re_snapshot" instruction: the loop already re-snapshots at the top of every
  // pass, so the fix is simply to let it go round again.
  if (result?.error === 'stale_ref' || result?.error === 'ref_not_found') {
    return {
      strategy: 'stale_ref',
      note: 'the next pass re-snapshots; no explicit re-read is needed',
    };
  }

  // THE NEW ONE. It worked, and the page did not move — the signature of a click
  // absorbed by an overlay, or a widget that ignores synthetic events. The
  // element list cannot show that; a screenshot can.
  if (result?.ok && result.changed !== true && action?.type === 'click') {
    return {
      strategy: 'use_vision',
      reason: 'click_had_no_effect',
    };
  }

  // SOMETHING IS ON TOP OF IT. The in-page executor found the ref, aimed at it,
  // and hit a different element — a sticky header, a cookie layer, a filter
  // panel's own backdrop.
  //
  // THIS USED TO RETURN NULL, which the loop reads as "just go round again", so
  // the planner re-proposed the same covered element and got the same refusal.
  // On boulanger.com that happened three times against the sort control while
  // the run had no idea anything was in the way.
  //
  // A picture is the right answer for the same reason it is for a silent click:
  // what is covering the element is visible and is not in the element list.
  //
  // BOUNDED BY `attemptCount`, like `timeout` above: looking is a guess too,
  // and after MAX_ATTEMPTS_BEFORE_ASKING identical failures the user redirects
  // in one sentence. The ask below must keep outranking this.
  if (result?.error === 'covered' && attemptCount < MAX_ATTEMPTS_BEFORE_ASKING) {
    return {
      strategy: 'use_vision',
      reason: 'element_covered',
    };
  }

  // The planner aimed `type` at something that is not a field — on
  // boulanger.com, at a product link. Asking the user would be absurd: they
  // said what to search for, and this is the planner's mistake to correct.
  if (result?.error === 'not_editable') {
    return {
      strategy: 'stale_ref',
      note: 'not a field — the next pass re-plans against a fresh element list',
    };
  }

  // Twice through the same action with nothing to show. Guessing a third time
  // is how a budget gets spent; the user can redirect in one sentence.
  if (attemptCount >= MAX_ATTEMPTS_BEFORE_ASKING && lastActionsMatch(history, action)) {
    return {
      strategy: 'ask_user_repeat',
      question:
        'Je bute sur la même étape. Voulez-vous que j’essaie autrement, que je passe à la suite, ou que je m’arrête ?',
    };
  }

  return null;
}

module.exports = {
  suggestRecovery,
  RETRY_WAIT_MS,
  MAX_ATTEMPTS_BEFORE_ASKING,
};
