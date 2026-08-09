/**
 * NAVI — saying what the agent is doing, in words a person uses.
 *
 * WHY A COUNTER IS NOT ENOUGH. The dock showed « 3/6 » and nothing else, so for
 * the whole of a run the only thing that moved was a number. A user watching
 * that cannot tell working from stuck, and cannot tell a search from a purchase.
 * The mytek log is the case in point: fourteen steps of the same wrong action,
 * and the only visible difference between that and real progress was how fast
 * the number climbed.
 *
 * WRITTEN FOR THE PERSON, NOT THE LOG. « Navi tape dans Rechercher » beats
 * « type ref=7 », and it is the same information. The element's own label is
 * used when there is one, because that is the word the user can see on screen.
 *
 * PURE, SO IT IS TESTABLE. Strings are the easiest thing in an app to get subtly
 * wrong — a missing verb, an untranslated action type leaking through — and the
 * hardest to notice, because nothing crashes.
 */

/** What each verb is called, when there is no element label to name. */
const PLAIN = {
  click: 'Navi clique',
  type: 'Navi remplit un champ',
  select: 'Navi choisit une option',
  openAndPick: 'Navi ouvre la liste',
  submit: 'Navi valide le formulaire',
  scroll: 'Navi fait défiler la page',
  scrollTo: 'Navi cherche plus bas',
  navigate: 'Navi change de page',
  wait: 'Navi attend que la page réponde',
  ask: 'Navi a une question',
  done: 'Navi a terminé',
};

/** With a label, the sentence can name the thing the user can see. */
const WITH_LABEL = {
  click: (label) => `Navi clique sur « ${label} »`,
  type: (label) => `Navi remplit « ${label} »`,
  select: (label) => `Navi choisit dans « ${label} »`,
  openAndPick: (label) => `Navi ouvre « ${label} »`,
  submit: (label) => `Navi valide « ${label} »`,
  scrollTo: (label) => `Navi va jusqu'à « ${label} »`,
};

/** A label long enough to be prose is not a name; it would wrap the header. */
const MAX_LABEL = 28;

function tidyLabel(raw) {
  const label = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!label) return '';
  return label.length > MAX_LABEL ? `${label.slice(0, MAX_LABEL - 1)}…` : label;
}

/** What each sub-goal action sounds like when spoken to the user. */
const SUB_GOAL_NARRATION = {
  navigate: 'Je vais sur le site',
  search: 'Je cherche',
  filter: 'Je filtre les résultats',
  sort: 'Je trie les résultats',
  open_result: "J'ouvre le résultat",
  fill: 'Je remplis le formulaire',
  read: 'Je lis la page',
};

/**
 * One line describing the action in progress.
 *
 * @param {object} action   the planned action
 * @param {Array}  elements the snapshot elements, to resolve the ref to a label
 * @param {object|null} subGoal current sub-goal from the task
 * @returns {string} never empty — an unknown verb still says something true
 */
function narrateAction(action, elements = [], subGoal = null) {
  if (subGoal && subGoal.action && SUB_GOAL_NARRATION[subGoal.action]) {
    const what = String(subGoal.what || '').trim();
    if (what) return `${SUB_GOAL_NARRATION[subGoal.action]} : ${what}`;
    return `${SUB_GOAL_NARRATION[subGoal.action]}…`;
  }

  if (!action || !action.type) return 'Navi réfléchit…';

  const target = action.ref
    ? (elements || []).find((element) => String(element.ref) === String(action.ref))
    : null;
  const label = tidyLabel(target?.label || target?.name);

  if (label && WITH_LABEL[action.type]) return WITH_LABEL[action.type](label);
  if (PLAIN[action.type]) return PLAIN[action.type];

  // An action type this file has not been taught. Better a vague true sentence
  // than the raw verb: « Navi travaille » is honest, « openAndPickV2 » is not
  // French and tells the user nothing.
  return 'Navi travaille sur la page…';
}

/**
 * Should the step counter be on screen at all?
 *
 * « Problème 11/14 » was read as eleven problems out of fourteen. A count of
 * steps only means anything while steps are still being taken; on a terminal
 * state it is at best noise and at worst alarming.
 */
function shouldShowSteps(_status) {
  return false;
}

/**
 * The buttons a terminal state should offer.
 *
 * Every ending needs a next move. The screenshots showed two stacked error
 * bubbles whose only control was « Fermer » — which closes the message and
 * leaves the user exactly where they were, with nothing to do.
 */
function terminalActions(status) {
  switch (status) {
    case 'done':
      return [{ id: 'continue', label: 'Autre chose' }];
    case 'awaiting_user':
      // The pre-payment stop. The remaining step is deliberately the user's.
      return [{ id: 'dismiss', label: 'Continuer moi-même' }];
    case 'error':
    case 'stuck':
    case 'budget':
    case 'blocked':
      return [
        { id: 'retry', label: 'Réessayer', primary: true },
        { id: 'dismiss', label: 'Continuer sans Navi' },
      ];
    case 'refused':
      return [{ id: 'continue', label: 'Demander autre chose' }];
    default:
      return [];
  }
}

module.exports = {
  narrateAction,
  shouldShowSteps,
  terminalActions,
  tidyLabel,
  MAX_LABEL,
};
