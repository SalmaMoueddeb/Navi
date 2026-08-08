/**
 * NAVI — coordinate page adaptation with the active browser agent.
 *
 * Phase 8: when the agent is running, page adaptation must not hide elements
 * the agent needs. Either suspend adaptation or report that it is active so
 * the planner can treat the page carefully.
 */

let agentRunning = false;
/** @type {string[]} */
let lastHiddenSelectors = [];

function setAgentRunning(running) {
  agentRunning = !!running;
  if (!agentRunning) {
    lastHiddenSelectors = [];
  }
}

function isAgentRunning() {
  return agentRunning;
}

function setAdaptationHiddenSelectors(selectors) {
  lastHiddenSelectors = Array.isArray(selectors)
    ? selectors.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 80)
    : [];
}

function getAdaptationHiddenSelectors() {
  return [...lastHiddenSelectors];
}

/**
 * Whether adaptPage should refuse to mutate the live page.
 */
function shouldBlockAdaptation() {
  if (agentRunning) {
    return {
      blocked: true,
      reason: 'agent_running',
      message:
        'Navi travaille sur cette page. Arrêtez la tâche avant d’adapter l’affichage.',
    };
  }
  return { blocked: false };
}

/**
 * Flag + selectors to attach to BrowserState / plan requests.
 */
function adaptationStateForPlan() {
  return {
    adaptation_active: lastHiddenSelectors.length > 0,
    hidden_selectors: [...lastHiddenSelectors],
  };
}

module.exports = {
  setAgentRunning,
  isAgentRunning,
  setAdaptationHiddenSelectors,
  getAdaptationHiddenSelectors,
  shouldBlockAdaptation,
  adaptationStateForPlan,
};
