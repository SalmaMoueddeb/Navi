/**
 * NAVI — Browser agent host helpers (Phase 10 decomposition).
 *
 * Extracted from BrowserScreen responsibilities: create/start/stop the
 * on-device agent and map outcomes for the chat transcript. The WebView
 * inject/navigate callbacks stay in BrowserScreen; this module owns the
 * agent lifecycle glue.
 */

import NaviBrowserAgent from '@/services/NaviBrowserAgent';
import { reportAgentOutcome } from '@/services/naviChatSession';
import EventBus from '@/services/ExecutionEventBus';

/**
 * Create a NaviBrowserAgent bound to WebView callbacks.
 */
export function createBrowserAgent(host) {
  return new NaviBrowserAgent({
    inject: host.inject,
    navigate: host.navigate,
    onStateChange: host.onStateChange,
    onAskUser: host.onAskUser,
    onFollowUp: host.onFollowUp,
    highlightColor: host.highlightColor,
  });
}

/**
 * Start a task from an Agent 5 classification.
 */
export async function startAgentForTask(agent, agent5Output, { analysis = null } = {}) {
  if (!agent) {
    return { status: 'error', message: 'Aucun agent disponible.' };
  }
  EventBus.clear();
  return agent.start(agent5Output, { analysis });
}

/**
 * Stop the active agent and release adaptation gate via agent's finally.
 */
export function stopAgent(agent) {
  try {
    agent?.stop?.();
  } catch {
    /* ignore */
  }
}

/**
 * Publish a terminal outcome into the shared chat transcript.
 */
export function publishAgentOutcome(result, context = {}) {
  try {
    reportAgentOutcome(result, context);
  } catch {
    /* transcript must not break the host */
  }
}

/**
 * Subscribe UI to typed execution events (preferred over polling _status).
 */
export function subscribeAgentEvents(listener) {
  return EventBus.subscribe(listener);
}

export default {
  createBrowserAgent,
  startAgentForTask,
  stopAgent,
  publishAgentOutcome,
  subscribeAgentEvents,
};
