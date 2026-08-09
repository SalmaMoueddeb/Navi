/**
 * NAVI — Task and SubGoal schemas, shared between device and backend.
 *
 * These are the canonical shapes. Agent 5 produces them; the device agent
 * consumes them; the planner reads sub-goal state from them.
 *
 * THE PRINCIPLE: The planner should not have to reinterpret the original
 * natural-language request at every step. A structured Task is produced once
 * by Agent 5, carried through the session, and updated by the device as steps
 * complete. The planner reads `sub_goals` to know where it is.
 *
 * WHY `done_by` EXISTS: The device observes the page and marks sub-goals as
 * done based on heuristics (URL changed, form filled). The planner can confirm
 * or override. `done_by` records who made the call, so a planner override is
 * visible and auditable.
 */

// --- SubGoal action types -------------------------------------------------

const SUB_GOAL_ACTIONS = [
  'search',
  'fill_form',
  'click_filter',
  'select_option',
  'navigate',
  'scroll',
  'confirm',
];

// --- SubGoal status transitions --------------------------------------------

const DONE_BY = {
  DEVICE: 'device_observation',
  PLANNER: 'planner_signal',
  USER: 'user_confirmation',
};

// --- Schema validators (lightweight, no dependencies) -----------------------

function isValidSubGoal(raw) {
  if (!raw || typeof raw !== 'object') return false;
  if (typeof raw.order !== 'number' || raw.order < 1) return false;
  if (typeof raw.action !== 'string' || !raw.action) return false;
  if (typeof raw.what !== 'string' && typeof raw.description !== 'string') return false;
  return true;
}

function isValidTask(raw) {
  if (!raw || typeof raw !== 'object') return false;
  if (typeof raw.user_goal !== 'string' && typeof raw.task_description !== 'string') return false;
  return true;
}

// --- Normalization ----------------------------------------------------------

/**
 * Normalize a raw sub-goal from Agent 5 (or heuristics) into the canonical
 * shape. Never throws; returns null for unrecognisable input.
 */
function normalizeSubGoal(raw, order) {
  if (!raw || typeof raw !== 'object') return null;
  return {
    order: typeof raw.order === 'number' ? raw.order : order,
    action: String(raw.action || '').toLowerCase().trim(),
    description: String(raw.what || raw.description || '').trim(),
    done: raw.done === true,
    done_by: raw.done === true ? (raw.done_by || null) : null,
    evidence: raw.evidence || null,
  };
}

/**
 * Normalize a raw task from Agent 5 into the canonical shape.
 */
function normalizeTask(raw) {
  if (!raw || typeof raw !== 'object') return null;

  const subGoals = Array.isArray(raw.sub_goals)
    ? raw.sub_goals
        .map((sg, i) => normalizeSubGoal(sg, i + 1))
        .filter(Boolean)
        .sort((a, b) => a.order - b.order)
    : [];

  return {
    id: raw.id || null,
    user_goal: String(raw.user_goal || raw.task_description || '').trim(),
    intent_type: raw.intent_type || raw.task_type || null,
    target_site: raw.target_site || raw.site || null,
    parameters: raw.parameters || {},
    sub_goals: subGoals,
    success_criteria: raw.success_criteria || null,
    constraints: raw.constraints || [],
    confidence: typeof raw.confidence === 'number' ? raw.confidence : null,
    status: raw.status || 'created',
  };
}

/**
 * Mark a sub-goal as done with an evidence trail.
 */
function markSubGoalDone(subGoals, order, doneBy, evidence) {
  if (!Array.isArray(subGoals)) return subGoals;
  return subGoals.map((sg) =>
    sg.order === order
      ? { ...sg, done: true, done_by: doneBy, evidence: evidence || null }
      : sg
  );
}

/**
 * Check whether all sub-goals are complete.
 */
function allSubGoalsComplete(subGoals) {
  if (!Array.isArray(subGoals) || subGoals.length === 0) return false;
  return subGoals.every((sg) => sg.done === true);
}

/**
 * Get the current (first incomplete) sub-goal.
 */
function currentSubGoal(subGoals) {
  if (!Array.isArray(subGoals)) return null;
  return subGoals.find((sg) => !sg.done) || null;
}

module.exports = {
  SUB_GOAL_ACTIONS,
  DONE_BY,
  isValidSubGoal,
  isValidTask,
  normalizeSubGoal,
  normalizeTask,
  markSubGoalDone,
  allSubGoalsComplete,
  currentSubGoal,
};
