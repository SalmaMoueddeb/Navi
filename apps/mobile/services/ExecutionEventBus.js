/**
 * NAVI — typed execution event bus for the browser agent.
 *
 * THE UI MUST NOT INFER BACKEND STATE. Components subscribe here and render
 * what the TaskRunner / NaviBrowserAgent actually emitted. No polling, no
 * "is it still working?" timers that guess.
 *
 * Events are append-only for the life of a session. Subscribers receive every
 * new event; late subscribers can request `getHistory()`.
 */

/** @typedef {import('./schemas/executionEvent').ExecutionEvent} ExecutionEvent */

const EVENT_TYPES = [
  'TASK_CREATED',
  'TASK_UNDERSTOOD',
  'PLAN_REQUESTED',
  'ACTION_PLANNED',
  'ACTION_STARTED',
  'ACTION_COMPLETED',
  'ACTION_FAILED',
  'VERIFICATION_PASSED',
  'VERIFICATION_FAILED',
  'RECOVERY_STARTED',
  'RECOVERY_COMPLETED',
  'SUBGOAL_COMPLETED',
  'WAITING_FOR_USER',
  'USER_INPUT_RECEIVED',
  'TASK_COMPLETED',
  'TASK_FAILED',
  'TASK_CANCELLED',
];

const listeners = new Set();
/** @type {object[]} */
let history = [];
const MAX_HISTORY = 200;

/**
 * Subscribe to execution events.
 * @param {(event: object) => void} listener
 * @returns {() => void} unsubscribe
 */
function subscribe(listener) {
  if (typeof listener !== 'function') return () => {};
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Emit a typed execution event.
 * @param {string} type
 * @param {object} [payload]
 */
function emit(type, payload = {}) {
  const event = {
    type: EVENT_TYPES.includes(type) ? type : type,
    timestamp: Date.now(),
    step: payload.step ?? null,
    budget: payload.budget ?? null,
    action: payload.action ?? null,
    outcome: payload.outcome ?? null,
    message: payload.message ?? null,
    ...payload,
  };
  history.push(event);
  if (history.length > MAX_HISTORY) {
    history = history.slice(-MAX_HISTORY);
  }
  for (const listener of Array.from(listeners)) {
    try {
      listener(event);
    } catch {
      /* one bad subscriber must not break the agent */
    }
  }
  return event;
}

function getHistory() {
  return [...history];
}

function clear() {
  history = [];
}

function lastEvent() {
  return history.length ? history[history.length - 1] : null;
}

module.exports = {
  EVENT_TYPES,
  subscribe,
  emit,
  getHistory,
  clear,
  lastEvent,
};
