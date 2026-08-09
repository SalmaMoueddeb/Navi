/**
 * NAVI — TaskRunner state machine for browser agent execution.
 *
 * Explicit phases replace an implicit while-loop with 40+ break/continue paths.
 * NaviBrowserAgent still owns WebView I/O; this module owns phase transitions
 * and ExecutionEventBus emissions so the UI never infers agent state.
 *
 * Phases:
 *   IDLE → OBSERVE → PLAN → GUARD → EXECUTE → VERIFY → RECOVER → …
 *   Any phase may transition to WAITING_FOR_USER, COMPLETED, FAILED, CANCELLED.
 */

const EventBus = require('./ExecutionEventBus');

const PHASES = {
  IDLE: 'IDLE',
  OBSERVE: 'OBSERVE',
  PLAN: 'PLAN',
  GUARD: 'GUARD',
  EXECUTE: 'EXECUTE',
  VERIFY: 'VERIFY',
  RECOVER: 'RECOVER',
  WAITING_FOR_USER: 'WAITING_FOR_USER',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
  CANCELLED: 'CANCELLED',
};

const TERMINAL = new Set([
  PHASES.COMPLETED,
  PHASES.FAILED,
  PHASES.CANCELLED,
]);

class TaskRunner {
  constructor({ eventBus = EventBus } = {}) {
    this._phase = PHASES.IDLE;
    this._eventBus = eventBus;
    this._step = 0;
    this._budget = 0;
    this._task = null;
  }

  get phase() {
    return this._phase;
  }

  get isTerminal() {
    return TERMINAL.has(this._phase);
  }

  /**
   * Begin a task session.
   * @param {object} task — normalized Task schema
   * @param {number} budget
   */
  start(task, budget = 14) {
    this._task = task;
    this._budget = budget;
    this._step = 0;
    this._phase = PHASES.OBSERVE;
    this._eventBus.clear();
    this._eventBus.emit('TASK_CREATED', {
      step: 0,
      budget,
      message: task?.user_goal || task?.userGoal || null,
      task,
    });
    this._eventBus.emit('TASK_UNDERSTOOD', {
      step: 0,
      budget,
      task,
    });
    return this._phase;
  }

  enterObserve(url = null) {
    if (this.isTerminal) return this._phase;
    this._phase = PHASES.OBSERVE;
    this._step += 1;
    return this._phase;
  }

  enterPlan() {
    if (this.isTerminal) return this._phase;
    this._phase = PHASES.PLAN;
    this._eventBus.emit('PLAN_REQUESTED', {
      step: this._step,
      budget: this._budget,
    });
    return this._phase;
  }

  actionPlanned(action) {
    if (this.isTerminal) return this._phase;
    this._phase = PHASES.GUARD;
    this._eventBus.emit('ACTION_PLANNED', {
      step: this._step,
      budget: this._budget,
      action,
    });
    return this._phase;
  }

  enterExecute(action) {
    if (this.isTerminal) return this._phase;
    this._phase = PHASES.EXECUTE;
    this._eventBus.emit('ACTION_STARTED', {
      step: this._step,
      budget: this._budget,
      action,
    });
    return this._phase;
  }

  actionCompleted(action, outcome) {
    this._phase = PHASES.VERIFY;
    this._eventBus.emit('ACTION_COMPLETED', {
      step: this._step,
      budget: this._budget,
      action,
      outcome,
    });
    return this._phase;
  }

  actionFailed(action, outcome) {
    this._phase = PHASES.VERIFY;
    this._eventBus.emit('ACTION_FAILED', {
      step: this._step,
      budget: this._budget,
      action,
      outcome,
    });
    return this._phase;
  }

  verificationPassed(action, outcome) {
    this._eventBus.emit('VERIFICATION_PASSED', {
      step: this._step,
      budget: this._budget,
      action,
      outcome,
    });
    this._phase = PHASES.OBSERVE;
    return this._phase;
  }

  verificationFailed(action, outcome) {
    this._eventBus.emit('VERIFICATION_FAILED', {
      step: this._step,
      budget: this._budget,
      action,
      outcome,
    });
    this._phase = PHASES.RECOVER;
    return this._phase;
  }

  recoveryStarted(strategy) {
    this._eventBus.emit('RECOVERY_STARTED', {
      step: this._step,
      budget: this._budget,
      message: strategy,
    });
    return this._phase;
  }

  recoveryCompleted(strategy) {
    this._eventBus.emit('RECOVERY_COMPLETED', {
      step: this._step,
      budget: this._budget,
      message: strategy,
    });
    this._phase = PHASES.OBSERVE;
    return this._phase;
  }

  waitForUser(question) {
    this._phase = PHASES.WAITING_FOR_USER;
    this._eventBus.emit('WAITING_FOR_USER', {
      step: this._step,
      budget: this._budget,
      message: question,
    });
    return this._phase;
  }

  userInputReceived(text) {
    this._eventBus.emit('USER_INPUT_RECEIVED', {
      step: this._step,
      budget: this._budget,
      message: text,
    });
    this._phase = PHASES.OBSERVE;
    return this._phase;
  }

  subGoalCompleted(order) {
    this._eventBus.emit('SUBGOAL_COMPLETED', {
      step: this._step,
      budget: this._budget,
      message: String(order),
    });
  }

  complete(message = null) {
    this._phase = PHASES.COMPLETED;
    this._eventBus.emit('TASK_COMPLETED', {
      step: this._step,
      budget: this._budget,
      message,
    });
    return this._phase;
  }

  fail(message = null) {
    this._phase = PHASES.FAILED;
    this._eventBus.emit('TASK_FAILED', {
      step: this._step,
      budget: this._budget,
      message,
    });
    return this._phase;
  }

  cancel(message = null) {
    this._phase = PHASES.CANCELLED;
    this._eventBus.emit('TASK_CANCELLED', {
      step: this._step,
      budget: this._budget,
      message,
    });
    return this._phase;
  }

  /** Map TaskRunner phase → legacy NaviBrowserAgent status string. */
  toAgentStatus() {
    switch (this._phase) {
      case PHASES.WAITING_FOR_USER:
        return 'awaiting_user';
      case PHASES.COMPLETED:
        return 'done';
      case PHASES.FAILED:
        return 'error';
      case PHASES.CANCELLED:
        return 'stopped';
      case PHASES.IDLE:
        return 'idle';
      default:
        return 'running';
    }
  }
}

module.exports = {
  TaskRunner,
  PHASES,
};
