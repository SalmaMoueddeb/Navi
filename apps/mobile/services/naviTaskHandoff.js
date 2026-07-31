/**
 * NAVI — carrying a task from the chat tab to the Navigator tab.
 *
 * Agent 5 classifies the request in the Navi tab. The WebView that can act on it
 * lives in the Navigation tab. Something has to get the task across, and it has
 * to be the WHOLE task.
 *
 * WHY THE WHOLE Agent5Output AND NOT JUST A URL. Every bound the browser agent
 * operates under is a field of that object: `status` is its authorisation,
 * `task_description` is what it may attempt, `parameters` are the only values it
 * may ever type, `confidence` is whether it should run at all, `target_site` is
 * where it is allowed to be. Passing a URL and re-deriving the rest would mean
 * re-deriving the safety bounds from something that has already lost them — and
 * an agent whose typed values came from anywhere other than Agent 5's parameters
 * is an agent that can put anything into any field.
 *
 * WHY A MODULE SINGLETON RATHER THAN A ROUTE PARAM. `parameters` can contain
 * anything the user said, so serialising it through a URL would put the contents
 * of someone's request into navigation state and log history. It stays in memory.
 *
 * IT IS CONSUMED, NOT READ. `takePendingTask` clears as it returns. A handoff
 * that lingered would re-arm the agent every time the user came back to the tab,
 * which is exactly the sort of thing that turns into an agent doing something
 * nobody asked for twice.
 */

let pending = null;
const listeners = new Set();

function notify() {
  for (const listener of Array.from(listeners)) {
    try {
      listener(pending);
    } catch {
      // A listener throwing must not stop the others from hearing about it.
    }
  }
}

/**
 * Offer a task to the Navigator tab.
 *
 * `agent5Output` is stored as given. Validation is deliberately not done here —
 * `agentGuards.admitTask` is the one place that decides admissibility, and a
 * second, looser check in the transport would be a second answer to the same
 * question.
 */
export function offerTask(agent5Output, { origin = 'chat' } = {}) {
  pending = {
    task: agent5Output,
    origin,
    offeredAt: Date.now(),
  };
  notify();
}

/** The pending task, cleared as it is handed over. */
export function takePendingTask() {
  const taken = pending;
  pending = null;
  notify();
  return taken;
}

/** Look without consuming. For UI that needs to know a task is waiting. */
export function peekPendingTask() {
  return pending;
}

export function clearPendingTask() {
  pending = null;
  notify();
}

export function subscribePendingTask(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
