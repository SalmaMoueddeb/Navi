/**
 * NAVI — the one class of page where stopping is the correct action.
 *
 * A CAPTCHA is not a stall, a failure, or a page the agent misread. It is a site
 * asking the human to prove they are human, and the honest response is to hand
 * back and say so. Today the agent has no concept of this: it keeps proposing
 * clicks, the page does not move, the no-progress detector eventually fires, and
 * the user is told « Navi n'avance plus » — true, and useless. It does not say
 * the site is asking them for something only they can give.
 *
 * WHAT COUNTS AS A WALL HERE, AND WHAT DOES NOT.
 *
 *   captcha / bot_check    the agent cannot pass these, by design. Hand back.
 *   login challenge        the credentials are the user's; the agent never types
 *                          into a sensitive field anyway (see `agentGuards`).
 *   cookie / consent       NOT a wall. The agent can click "Accepter", and doing
 *                          the tedious thing for the user is the entire point of
 *                          it existing. Handing these back would be a downgrade
 *                          dressed up as caution.
 *
 * THE HANDBACK IS NOT A PLANNER `ask`. It must not spend the asking budget — the
 * budget exists to stop a planner going in circles, and a captcha is not the
 * planner's fault. And it must leave the session resumable, because the user
 * completing the challenge and saying "continue" is the expected happy path.
 */

/** Signals the in-page detector can send. See `naviAgentScripts.detectChallenge`. */
const PAGE_CHALLENGE_KINDS = new Set(['captcha', 'bot_check']);

/**
 * Login walls, recognised from the element list rather than in-page.
 *
 * Deliberately narrow: the presence of a password field is NOT enough on its
 * own, because plenty of ordinary pages carry a login form in a header or a
 * modal while the actual content is right there and perfectly workable. It only
 * counts when the password field is essentially all there is.
 */
const MAX_ELEMENTS_FOR_LOGIN_WALL = 12;

function isSensitivePassword(element) {
  return !!(element && (element.sensitive || element.type === 'password'));
}

/**
 * Does this snapshot show a wall the agent should hand back on?
 *
 * @returns {{kind: string, message: string} | null}
 */
function detectChallenge(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return null;

  if (PAGE_CHALLENGE_KINDS.has(snapshot.challenge)) {
    return {
      kind: snapshot.challenge,
      message:
        snapshot.challenge === 'captcha'
          ? 'Ce site demande une vérification « je ne suis pas un robot ». ' +
            'Faites-la et dites-moi quand je peux reprendre.'
          : 'Ce site est en train de vérifier le navigateur. ' +
            'Dites-moi quand la page est passée et je reprends.',
    };
  }

  const elements = Array.isArray(snapshot.elements) ? snapshot.elements : [];

  // A login wall: a password field, on a page with nothing else to do. The
  // agent never fills these — `agentGuards` refuses sensitive fields outright —
  // so continuing would only produce a run of blocked actions.
  if (
    elements.length > 0 &&
    elements.length <= MAX_ELEMENTS_FOR_LOGIN_WALL &&
    elements.some(isSensitivePassword)
  ) {
    return {
      kind: 'login',
      message:
        'Cette page demande une connexion. Le mot de passe est à vous — ' +
        'connectez-vous et dites-moi quand je peux continuer.',
    };
  }

  return null;
}

module.exports = {
  detectChallenge,
  PAGE_CHALLENGE_KINDS,
  MAX_ELEMENTS_FOR_LOGIN_WALL,
};
