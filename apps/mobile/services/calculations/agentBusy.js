/**
 * NAVI — is the browser agent actually working right now?
 *
 * WHAT WAS WRONG. BrowserScreen asked `!!agentState`, and `NaviBrowserAgent`'s
 * `state` getter always returns an object — it is never null. Nothing sets it
 * back to null on a terminal status; only two user gestures do ("reprendre la
 * main", and dismissing a question). So `!!agentState` did not mean "an agent is
 * running", it meant "an agent has run at some point in this session".
 *
 * The visible consequence: run one task, stop it, and all three Adapter buttons
 * stay `disabled` for the rest of the session. The press never reaches
 * `handleAdaptPage`, so not even the "ignored" warning is logged — the button
 * looks broken rather than refusing, which is exactly what was reported.
 *
 * WHY THE GUARD EXISTS AT ALL. It is not arbitrary caution. The agent's
 * `DOM_CLEANER_SCRIPT` and the adaptation both hide "non-essential" elements,
 * including the consent wall the agent has to be able to click. The two cannot
 * be on the page at once. That conflict is real WHILE the agent is acting, and
 * over the moment it stops.
 */

/** The agent is mid-task: it is acting on the page, or parked on a question. */
const BUSY_STATUSES = ['running', 'awaiting_user', 'paused'];

/**
 * Statuses that mean the run is over. Listed explicitly rather than derived as
 * "not busy" so that a status added later fails loudly here instead of silently
 * being treated as finished — the direction that re-breaks the page.
 */
const FINISHED_STATUSES = [
  'idle',
  'done',
  'stuck',
  'error',
  'blocked',
  'budget',
  'refused',
  'stopped',
];

/**
 * @param {object|null} agentState the value BrowserScreen holds in state
 * @returns {boolean} true only while the agent still owns the page
 */
function agentIsBusy(agentState) {
  if (!agentState || typeof agentState !== 'object') return false;
  const status = typeof agentState.status === 'string' ? agentState.status.trim() : '';
  // No status at all is not a claim to the page — and treating it as one is how
  // a malformed state would disable Adapter for the rest of the session, which
  // is the bug this module exists to prevent.
  if (!status) return false;
  if (BUSY_STATUSES.includes(status)) return true;
  if (FINISHED_STATUSES.includes(status)) return false;
  // An unknown status is treated as busy: refusing to adapt is a button that
  // says why, while adapting under a live agent breaks the page it is working
  // on. Only one of those two mistakes is recoverable by the user.
  return true;
}

module.exports = {
  agentIsBusy,
  BUSY_STATUSES,
  FINISHED_STATUSES,
};
