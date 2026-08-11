/**
 * NAVI — the on-device half of Agent 8.
 *
 * The server plans one step. This loop asks the page what it looks like, asks
 * the server what to do next, asks `agentGuards` whether that is allowed, and
 * then performs it — or does not. Nothing reaches the WebView without crossing
 * the guards, and nothing the user typed reaches the network: the snapshot
 * reports lengths, not values.
 *
 * THE LOOP, SHORT.
 *
 *   snapshot → plan → guard → act → observe → (again, up to STEP_BUDGET)
 *
 * WHY IT STOPS ON ITS OWN. A stuck agent that keeps clicking the same three
 * things is worse than one that gives up: it looks busy, burns the user's
 * attention, and can thrash a form into an invalid state. Three snapshots with
 * the same URL and the same set of refs means progress has stopped, so stop.
 *
 * SEMI-AUTONOMOUS, NOT STEP-BY-STEP. The loop finishes a clear goal by itself —
 * navigate, search, filter, scroll to the results — and comes back to the user
 * when it needs something only they have: an answer, a decision, or the last
 * irreversible click. It does NOT ask permission between every click; a user who
 * has to say "maintenant clique" fourteen times has not been assisted.
 *
 * WHAT CHANGED TO MAKE THAT POSSIBLE. `ask` used to be a dead end. The planner
 * returned a question, `_setStatus('awaiting_user')` ran, the loop broke, and
 * nothing on the device could ever feed an answer back — the user read a
 * question they had no way to answer. Now the loop AWAITS the answer
 * (`_awaitUserInput`) and carries on with it, and a finished session can be
 * re-entered by the next thing the user says (`continueWithUserInput`).
 *
 * THE ONE BOUND THAT HAD TO MOVE, AND EXACTLY HOW FAR. `agentGuards` allows the
 * agent to type only values that came from Agent 5's `parameters`. That rule
 * exists to stop the PLANNER inventing a value or lifting one off the page —
 * both of which are things a hostile page can steer. A value the user just
 * spoke, in direct answer to a question the agent asked, is neither: it is the
 * same provenance as the original parameters, arriving one turn later. So user
 * answers are added to `parameters`, and nothing else is. See
 * `_authorizeUserValue` for the caps that keep that from becoming a hole.
 *
 * WHY `claimBusy('browser-agent')`. An adaptation prompt mid-task is exactly
 * the kind of interruption this agent exists to avoid: the user is watching
 * something happen and being asked about fonts. The busy claim holds until the
 * session ends, in any terminal state.
 */

import { naviRequest } from '@/lib/naviApi';
import { naviConfig } from '@/lib/naviConfig';
import { claimBusy } from '@/lib/naviBusy';
import { analyzePage } from '@/services/NaviPageAnalysis';
import { hasAnalysableContent } from '@/services/calculations/pageRedaction';
import BrowserWorldModel from '@/services/BrowserWorldModel';
import { TaskRunner } from '@/services/TaskRunner';
import { RecoveryManager } from '@/services/RecoveryManager';
import EventBus from '@/services/ExecutionEventBus';
import { getPlannerProfileSummary } from '@/services/agentProfileContext';
import {
  setAgentRunning,
  adaptationStateForPlan,
} from '@/services/adaptationAgentGate';
import { admitTask, admitUserValue, checkAction, isSameSite, normalizeText } from '@/services/calculations/agentGuards';
import { normalizeSearchQuery } from '@/services/calculations/searchQuery';
import { detectChallenge } from '@/services/calculations/challengeDetection';
import {
  findConsentButton,
  isSparseForConsent,
} from '@/services/calculations/consentBanner';
import {
  evaluateActionQuality,
  evaluateActionResult,
} from '@/services/calculations/actionEvaluation';
// Recovery decisions go through RecoveryManager (escalation by fingerprint).
import { narrateAction } from '@/services/calculations/actionNarration';
import {
  estimateStepBudgetFromInstruction,
  goalShape,
} from '@/services/calculations/estimateStepBudget';
import {
  canTakeAnotherStep,
  charge,
  chargeKind,
  hitBudget,
  RECOVERY_RESERVE,
} from '@/services/calculations/stepAccounting';
import {
  allComplete,
  looksLikeSearchUrl,
  updateSubGoals,
} from '@/services/calculations/subGoalProgress';
import { normalizeTask, DONE_BY } from '@/services/schemas/task';
import { rankResults, sampleLabels } from '@/services/calculations/resultSampling';
import {
  MIN_INTERVAL_MS as ANALYSIS_MIN_INTERVAL_MS,
  shouldAnalyse,
} from '@/services/calculations/analysisPolicy';
import { bindFields, boundRefForValue } from '@/services/calculations/fieldBinding';
import { detectImperativeCommand } from '@/services/calculations/imperativeCommand';
import {
  detectCheapestIntent,
  detectPriceSortIntent,
  detectBrandFilterIntent,
  isFilterPanelOpen,
  normalizeShoppingFollowUp,
  suggestShoppingAction,
  marksSearchSubmitted,
  looksLikeResultsUrl,
} from '@/services/calculations/shoppingHeuristics';
import {
  actionKey,
  countsAsProgress,
  trackRepeat,
  urlsMatch,
  REPEAT_ACTION_LIMIT,
} from '@/services/calculations/repeatDetection';
import { agentDebug } from '@/services/calculations/naviAgentDebug';
import {
  createSessionMetrics,
  emitSessionMetrics,
  noteFirstOk,
  track as telemetryTrack,
} from '@/services/calculations/agentTelemetry';
import { recordFailure as learningRecordFailure } from '@/services/calculations/agentLearning';
import {
  fingerprintShort,
  pageFingerprint,
} from '@/services/calculations/pageFingerprint';
import {
  actionStatusMessage,
  planFailureMessage,
  progressAttemptMessage,
  remainingStepsHint,
  stallAskMessage,
  unreadPageMessage,
} from '@/services/calculations/agentMessages';
import { capElementsForPlan } from '@/services/calculations/snapshotCap';
import { waitForSnapshot } from '@/services/calculations/snapshotReadiness';
import { frenchTaskLabel } from '@/services/calculations/taskLabels';
import {
  ACTION_RESULT_CHANNEL,
  DEBUG_EVENT_CHANNEL,
  DEBUG_TARGET_CHANNEL,
  SNAPSHOT_CHANNEL,
  SORT_DOM_DEBUG_CHANNEL,
  APPLY_BUTTON_DEBUG_CHANNEL,
  clearHighlightJs,
  highlightJs,
  performActionJs,
  requestSnapshotJs,
} from '@/components/webview/naviAgentScripts';

/** Hard ceiling for a session — `estimateStepBudget` picks a lower value per task. */
export const STEP_BUDGET = 16;
export const NO_PROGRESS_LIMIT = 3;
const SNAPSHOT_TIMEOUT_MS = 6000;
const ACTION_TIMEOUT_MS = 8000;

// How often to check whether the page navigated out from under an in-flight
// action. Cheap — it reads a ref the host already maintains — and it turns an
// eight-second dead wait into a quarter of a second with a true reason.
const ACTION_NAV_POLL_MS = 250;
const SETTLE_MS = 700;
/** After a search submit, wait for navigation before judging the click. */
const SEARCH_SETTLE_MS = 2200;
// A page that never truly goes quiet (YouTube mobile: thumbnails, ads,
// telemetry keep the DOM lightly mutating) can pass `_snapshotWhenReady`'s
// stability check a beat before the click's real effect — a navigation, a
// content swap — actually lands. Cheap insurance against paying for a
// `use_vision` recovery on a click that was, in fact, already working: one
// short extra look, only when the executor itself claimed no_effect.
const SECOND_LOOK_DELAY_MS = 1800;
/** Auto page-down when a ref is missing / not yet rendered (infinite scroll). */
const MAX_SCROLL_RECOVERIES = 3;

/**
 * How many questions one session may ask before it stops asking.
 *
 * An answered `ask` deliberately costs no step budget — the user is driving, and
 * charging them a step for answering would end the conversation mid-flow. But a
 * planner stuck in a loop can produce the SAME question forever, and "Navi keeps
 * asking me the same thing" is a worse failure than "Navi gave up", because only
 * one of them ends.
 */
export const ASK_BUDGET = 6;

// The repeat detector — "am I doing the same thing again?", as distinct from the
// page fingerprint's "did anything change?" — lives in
// `calculations/repeatDetection`, where `npm run check` can exercise it without a
// WebView. See that file for why the two questions are not the same one.

// The caps on user-supplied values live in `agentGuards.admitUserValue`, with
// the rule they widen.

// The waiting policy itself lives in `calculations/snapshotReadiness`, where a
// check script can load it — see that file for why a page's silence is
// ambiguous and why many short attempts beat one long one.

// How long the FIRST plan will wait for Agent 6. Deliberately short: the user is
// watching the page, and a still screen reads as a hang. Missing the deadline
// costs the first step its page analysis, nothing more.
const ANALYSIS_WAIT_MS = 5000;

/**
 * How long the analysis may spend waiting for the page to have content.
 *
 * Deliberately a fraction of `ANALYSIS_WAIT_MS`, not a value of its own: the
 * snapshot, the network call and the settle race are one budget, and the first
 * leg cannot be allowed to eat it. At the default 15 s the race above was
 * unwinnable by construction.
 */
const ANALYSIS_SNAPSHOT_BUDGET_MS = Math.round(ANALYSIS_WAIT_MS * 0.6);
/** Consecutive planner `wait` actions before asking the user clearly. */
const MAX_CONSECUTIVE_WAITS = 3;

// At or below this many addressable elements, the text snapshot has almost
// certainly missed the page — an app rendering its own controls, or content
// inside an iframe, which the DOM walk cannot see. That is when a picture is
// worth its cost.
const VISION_SPARSE_ELEMENTS = 4;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// The two user-facing failure sentences live in ./calculations/agentMessages
// so `npm run check` can assert them under bare node. They are the last line
// between an internal diagnostic and a person — a FastAPI detail string in
// English once reached a French user through here — so they were the code
// that most needed a test and was the least testable.



/**
 * The human name of the element an action targets, for a question about it.
 *
 * "Que faut-il mettre dans « Ville de départ » ?" is answerable. "Il manque une
 * valeur" is not — and the label is already in the snapshot the guard just
 * rejected the action against, so there is nothing to fetch.
 */
function labelForAction(action, snapshot) {
  if (!action?.ref || !snapshot) return '';
  const element = (snapshot.elements || []).find(
    (candidate) => String(candidate.ref) === String(action.ref)
  );
  return (element?.label || element?.name || '').trim();
}

/**
 * Drive a browser-agent session against a WebView.
 *
 * The host (BrowserScreen) supplies `inject`, `onSnapshot`, `onActionResult`
 * wiring, and `navigate`. This class owns the control flow and nothing else.
 */
export class NaviBrowserAgent {
  constructor({
    inject,
    navigate,
    onStateChange,
    // Called with the planner's question when the agent needs the user. The
    // host puts it in the conversation; the answer comes back through
    // `continueWithUserInput`. Without this the question was set as a status
    // string on a floating sheet and there was nowhere to reply to it.
    // `async () => base64 JPEG | null`. Supplied by the host, which owns the
    // WebView ref that `react-native-view-shot` captures. Absent (Expo Go, or a
    // build without the native module) means the planner works from text alone,
    // exactly as it did before vision existed.
    captureScreenshot,
    onAskUser,
    // Called with the result of a run the USER restarted (`_resume`), which
    // `start`'s caller is no longer awaiting — it returned turns ago. Without
    // it, every follow-up instruction would finish silently.
    onFollowUp,
    // `() => ({status, description, botBlocked}) | null` — the last failed
    // navigation, from the host's own `onHttpError` / `onError`. The agent
    // cannot see WebView events; without this it waits out a 15s snapshot
    // budget on a page that returned 503 and then blames its own script.
    getNavigationError,
    // Clears a soft HTTP failure so the loop can retry after the user unblocks
    // the page (403 / captcha). Without this, `isPageDead` keeps returning true.
    clearNavigationError,
    // `() => string | null` — URL currently shown in the WebView. Used to skip a
    // forced reload when the page is already on the authorised site.
    getCurrentUrl,
    stepBudget = STEP_BUDGET,
    // The outline drawn around the element the agent is about to touch. Passed
    // in because the injected script runs inside the page and cannot reach
    // `useNaviTheme()`; the host screen reads the token and hands it down, so
    // the highlight honours high contrast like everything else.
    highlightColor = null,
  } = {}) {
    this.inject = inject;
    this.navigate = navigate;
    this.onStateChange = onStateChange;
    this.captureScreenshot = captureScreenshot;
    this.onAskUser = onAskUser;
    this.onFollowUp = onFollowUp;
    this.getNavigationError = getNavigationError;
    this.clearNavigationError = clearNavigationError;
    this.getCurrentUrl = getCurrentUrl;
    this.stepBudget = Math.min(STEP_BUDGET, Math.max(1, Number(stepBudget) || STEP_BUDGET));
    this.highlightColor = highlightColor;

    this._releaseBusy = null;
    // Keyed by requestId, not a single slot.
    //
    // WHY. There is now more than one snapshot in flight: the loop asks for
    // `elements` every step, and Agent 6's analysis asks for `analysis` once, in
    // parallel. With one shared resolver the second request overwrote the first
    // and whichever reply arrived first resolved the wrong promise — the loop
    // would receive the analysis snapshot's payload (no `elements`) and read it
    // as a page it could not act on.
    this._pendingSnapshots = new Map();
    this._pendingAction = null;
    this._analysisPromise = null;
    this._analysisUrl = null;
    this._paused = false;
    this._stopped = false;
    this._pauseWaiters = [];
    this._history = [];
    this._analysis = null;
    this._task = null;
    this._consecutiveWaits = 0;
    this._agent5Output = null;
    this._status = 'idle';
    this._lastMessage = null;
    // The world model: element identity, form groups, page hierarchy, and
    // navigation history across snapshots. Rebuilt on every snapshot.
    this._worldModel = new BrowserWorldModel();
    // Explicit phase machine + typed events (Phase 5). The while-loop still
    // drives I/O; TaskRunner owns phase transitions the UI can trust.
    this._runner = new TaskRunner({ eventBus: EventBus });
    this._recoveryManager = new RecoveryManager();

    // TWO COUNTERS, ONE CEILING EACH — see `_chargeStep`.
    //
    // There used to be one `_steps`, incremented before the action was
    // evaluated, and the loop gated on it. So a recovery decided on the last
    // step (`use_vision`, `retry_with_wait`) set its flag, `continue`d, and the
    // `while` condition immediately threw it away: the run ended on `budget`
    // having decided how to fix itself and never doing it.
    //
    // `_goalSteps` is work in service of the user's goal and is what `stepBudget`
    // bounds. `_recoverySteps` is re-planning caused by an action that achieved
    // nothing, and has its own small reserve.
    this._goalSteps = 0;
    this._recoverySteps = 0;
    // Set when a recovery strategy is chosen, cleared by the next action that
    // genuinely moved the page. Only while it is true may the reserve be spent.
    this._recoveryPending = false;

    // --- the conversational half ---
    // Set only while the loop is parked inside `_awaitUserInput`. Its presence
    // is what makes "is the agent waiting on me?" answerable without inferring
    // it from a status string that several other paths also set.
    // Identity for the trace. Short and random rather than incrementing: two
    // instances created in the same tick must not collide, and the id only has
    // to be distinguishable within one log, not unique in the world.
    this._sessionId = Math.random().toString(36).slice(2, 8);
    this._seq = 0;

    this._userInputResolver = null;
    this._pendingQuestion = null;
    // Carried into the NEXT plan request and then cleared, so an answer informs
    // one decision rather than every decision for the rest of the session.
    this._pendingUserInput = null;
    this._asksUsed = 0;
    this._userValueCount = 0;
    // One retry question after a false "stuck" — not a loop of the same ask.
    this._stuckOfferedRetry = false;
    this._planTransientRetried = false;
    this._shoppingQueryTyped = false;
    this._shoppingSearchSubmitted = false;
    this._shoppingHeuristicDisabled = false;
    this._activeBrandFilter = null;
    this._wrongFieldRedirected = false;
    this._metrics = createSessionMetrics();
    this._metricsEmitted = false;
    this._forceCrawlHints = false;
    this._conversationTurns = [];
    this._attempt = null;
    this._attemptMax = null;
    this._progressHint = null;
    // Asked at most once per session: a second round of "what goes in this box?"
    // means the first answer did not help, and repeating it will not either.
    this._askedForMissingFields = false;
    // Which page's consent banner has already been dealt with. Per URL, so a
    // second site in the same session gets its own single attempt.
    this._consentTriedFor = null;
    // How many times each distinct action has been attempted this run, keyed
    // by `actionKey`. Cleared whenever the page genuinely moves.
    this._actionAttempts = new Map();
    // Set by a recovery; read once by the next plan's screenshot decision.
    this._forceVisionNextPlan = false;
    // Last planner tier (gemini/groq/ollama/nvidia/mistral) — used to force a
    // vision retry after a blind text-only plan fails to move the page.
    this._lastPlanProvider = null;
    this._forceScreenshotPlan = false;
    this._forceVisionRetryCount = 0;
    this._scrollRecoveryCount = 0;
    // Empty stamp retries (CMP / SPA) — reset on URL change or non-empty snapshot.
    this._emptyRetryUrl = null;
    this._emptyRetries = 0;
    this._emptyVisionPlanned = false;
    this._emptyAskedUser = false;
    // Refs that failed with `covered` this URL — never re-execute until navigate.
    this._coveredRefs = new Set();
    this._coveredRefsUrl = null;
    this._coveredNavigateTried = false;
    this._clutterOnlyTriedUrl = null;
    this._currentAction = null;
    this._currentActionType = null;
    // True while `_runLoop` is executing, whether or not it is parked on a
    // question. Distinguishes "busy" from "finished but resumable".
    this._looping = false;
  }

  get status() {
    return this._status;
  }

  /** Is the loop parked on a question only the user can answer? */
  get isAwaitingUser() {
    return !!this._userInputResolver;
  }

  /**
   * Can the next thing the user says be handled by THIS session?
   *
   * True while parked on a question, and true again once a run has ended in a
   * state the user could reasonably follow up on — which is what makes "trouve
   * des dentistes" → "filtre à Tunis" one conversation instead of two sessions
   * that each start by re-navigating to the home page.
   */
  get canContinue() {
    if (this._stopped) return false;
    if (this._userInputResolver) return true;
    return ['done', 'awaiting_user', 'stuck', 'budget', 'blocked'].includes(this._status);
  }

  /**
   * Every step taken, for telemetry and for anything the user reads.
   *
   * DERIVED, NEVER A GATE. Callers that decide whether to keep going must
   * compare `_goalSteps` against `stepBudget` — mixing recovery into that
   * comparison is the bug this split exists to remove. This getter is here so
   * the dozen log lines and status strings that only want "how much has
   * happened" keep reading one number.
   */
  get _steps() {
    return this._goalSteps + this._recoverySteps;
  }

  /**
   * Charge one step to exactly one counter.
   *
   * THE INVARIANT: called once per action, and only AFTER the action's result
   * has been evaluated. Charging before evaluation is what made recovery
   * unaffordable — an action cannot be classified as goal work or recovery work
   * until we know whether it moved the page.
   *
   * @param {'goal'|'recovery'} kind
   */
  _chargeStep(kind) {
    const next = charge(
      {
        goalSteps: this._goalSteps,
        recoverySteps: this._recoverySteps,
        recoveryPending: this._recoveryPending,
      },
      kind
    );
    this._goalSteps = next.goalSteps;
    this._recoverySteps = next.recoverySteps;
    this._recoveryPending = next.recoveryPending;
  }

  /**
   * Re-read the step list from what the page just did.
   *
   * DECIDED HERE, NOT BY THE PLANNER. `action.sub_goal` is the planner saying
   * which step it believes it is on, and "have I finished?" is the question a
   * model that has lost the plot answers wrongly — self-reinforcingly, since a
   * step wrongly marked done is skipped forever. `subGoalProgress` uses only
   * things that can be observed: where the page went, what Agent 6 says it is,
   * and what the history records.
   *
   * Never fatal: progress tracking is an enhancement over a run that already
   * worked without it.
   */
  _updateGoalProgress(beforeSnapshot, afterSnapshot, resultCountChanged = false) {
    const goals = this._task?.subGoals;
    if (!Array.isArray(goals) || goals.length === 0) return;

    try {
      const { subGoals, changed, current } = updateSubGoals(goals, {
        beforeUrl: beforeSnapshot?.url || '',
        afterUrl: afterSnapshot?.url || this.getCurrentUrl?.() || '',
        targetSite: this._task?.targetSite || '',
        analysis: this._analysis,
        history: this._history,
        snapshot: afterSnapshot || beforeSnapshot,
        beforeElementCount: (beforeSnapshot?.elements || []).length,
        afterElementCount: (afterSnapshot?.elements || []).length,
        // Already computed by `evaluateActionResult` a moment ago (see the
        // caller) — a facet click (brand checkbox, sort radio) that filters
        // the page in place moves this counter and nothing else this context
        // could otherwise see.
        resultCountChanged: !!resultCountChanged,
      });

      // Mark any newly completed goals with the device-observation evidence trail.
      for (const goal of subGoals) {
        const wasDone = goals.find((g) => g.order === goal.order)?.done;
        if (goal.done && !wasDone) {
          goal.done_by = DONE_BY.DEVICE;
          goal.evidence = goal.evidence || `page moved to ${(afterSnapshot?.url || '').slice(0, 80)}`;
        }
      }

      this._task.subGoals = subGoals;
      this._currentSubGoal = current || null;

      if (changed) {
        this._debug('sub_goal', {
          done: subGoals.filter((goal) => goal.done).length,
          total: subGoals.length,
          current: current ? `${current.order}:${current.action}` : null,
        });
      }
    } catch (error) {
      this._debug('sub_goal_failed', {
        error: String(error?.message || error).slice(0, 120),
      });
    }
  }

  /** Counter state in the shape `stepAccounting` expects. */
  get _accounting() {
    return {
      goalSteps: this._goalSteps,
      recoverySteps: this._recoverySteps,
      recoveryPending: this._recoveryPending,
      stepBudget: this.stepBudget,
    };
  }

  /** At least one recorded step succeeded — chat must not claim total failure. */
  get hadProgress() {
    return (this._history || []).some(
      (h) =>
        h &&
        h.ok === true &&
        h.type &&
        h.type !== 'user_answer' &&
        countsAsProgress({ ok: true, changed: h.changed }, 0)
    );
  }

  get state() {
    // Goal steps only: the hint answers "how much further", and recovery
    // re-plans are not progress toward the goal.
    const eta = remainingStepsHint(this._goalSteps, this.stepBudget);
    return {
      status: this._status,
      message: this._lastMessage,
      steps: this._steps,
      hadProgress: this.hadProgress,
      // WHAT THE RUN LEFT BEHIND, for the sentence the user actually reads.
      // `reportAgentOutcome` turns these into « J'ai trouvé "History of Rome".
      // Il restait à ouvrir le premier lien » instead of « Navi a fait le
      // maximum d'étapes prévues », which describes a counter rather than the
      // page in front of them.
      subGoals: this._task?.subGoals || null,
      // Agent 6's reading when there is one, otherwise the device's own ranked
      // links. In the boulanger run `/web/analyze` 502'd and then timed out, so
      // `goal_progress` was null for the whole session — reporting nothing
      // found is a property of the analyser being down, not of the page.
      goalProgress:
        this._analysis?.goal_progress ||
        (this._lastSnapshot
          ? {
              page_state: null,
              result_items: rankResults(this._lastSnapshot.elements || [], {
                query:
                  this._task?.parameters?.query ||
                  this._task?.parameters?.produit ||
                  this._task?.userGoal ||
                  '',
                limit: 5,
              }),
            }
          : null),
      stepBudget: this.stepBudget,
      task: this._task,
      paused: this._paused,
      // The dock's agent-status header renders an answer field off these two
      // rather than off
      // `status === 'awaiting_user'`, which is also set by the pre-payment stop
      // — a state where there is nothing to answer.
      awaitingUser: this.isAwaitingUser,
      // What the agent is doing, in words. The dock header renders this beside
      // the counter — a number alone cannot distinguish working from stuck.
      currentAction: this._currentAction,
      currentActionType: this._currentActionType,
      question: this._pendingQuestion,
      canContinue: this.canContinue,
      attempt: this._attempt,
      attemptMax: this._attemptMax,
      progressHint: this._progressHint || eta,
      metrics: this._metrics
        ? {
            timeToFirstOkActionMs: this._metrics.timeToFirstOkActionMs,
            heuristicAttempts: this._metrics.heuristicAttempts,
            heuristicSuccesses: this._metrics.heuristicSuccesses,
            heuristicWrongField: this._metrics.heuristicWrongField,
            loopAutoResolved: this._metrics.loopAutoResolved,
            loopManualResolved: this._metrics.loopManualResolved,
            userRetries: this._metrics.userRetries,
            userStops: this._metrics.userStops,
            sessionSuccess: this._metrics.sessionSuccess,
          }
        : null,
    };
  }

  _setProgress(attempt, attemptMax, hint) {
    this._attempt = attempt;
    this._attemptMax = attemptMax;
    this._progressHint = hint || null;
  }

  _clearProgress() {
    this._attempt = null;
    this._attemptMax = null;
    this._progressHint = null;
  }

  _telemetry(event, fields = {}) {
    telemetryTrack(event, {
      sid: this._sessionId,
      site: this._task?.targetSite || null,
      task_type: this._task?.taskDescription || null,
      at_step: this._steps,
      ...fields,
    });
  }

  _disableShoppingHeuristic(reason) {
    if (this._shoppingHeuristicDisabled) return;
    this._shoppingHeuristicDisabled = true;
    this._telemetry('heuristic_disabled', { reason: String(reason || 'unknown') });
  }

  _finishSessionMetrics(sessionSuccess) {
    if (!this._metrics || this._metricsEmitted) return;
    // Only terminal outcomes — not mid-loop awaiting_user questions.
    this._metricsEmitted = true;
    this._metrics.sessionSuccess = !!sessionSuccess;
    emitSessionMetrics(this._metrics, {
      sid: this._sessionId,
      site: this._task?.targetSite || null,
      task_type: this._task?.taskDescription || null,
    });
  }

  /**
   * What Agent 5 needs to know about the page the user is looking at.
   *
   * WHY IT IS BUILT FROM THE CACHED ANALYSIS. Every field here already crossed
   * the network on the `/api/v1/web/analyze` call, through the redaction that
   * `analyzePage` enforces. Re-deriving it from a fresh snapshot would mean a
   * second extraction, a second redaction pass, and a second chance to get that
   * wrong — for information we are already holding.
   *
   * WHAT IS DELIBERATELY LEFT OUT. `main_content_text` — up to 2000 characters
   * of page prose. It is the field most likely to contain something personal
   * (a name in a greeting, an order number) and it would dominate Agent 5's
   * prompt for a question that is about what the page IS, not what it says.
   *
   * NO VALUES, STRUCTURALLY. `FormField` carries name/type/label/required and
   * nothing else, so there is no field here that could hold what a user typed.
   */
  getPageContext() {
    const analysis = this._analysis;
    const live = this._lastSnapshot;
    if (!analysis && !live) return null;

    const structure = analysis?.structure || {};
    const forms = structure.forms || [];

    // Flattened across forms: Agent 5 is answering "can I filter by price on
    // this page?", which does not depend on which <form> the field belongs to.
    const formFields = [];
    for (const form of forms) {
      for (const field of form.fields || []) {
        if (!field?.name || formFields.length >= 20) continue;
        formFields.push({
          name: field.name,
          type: field.type || 'text',
          label: field.label || '',
          required: !!field.required,
        });
      }
    }

    // WHAT IS ON THE PAGE RIGHT NOW, not what was on it when the session began.
    //
    // The list the agent just produced is the thing the user asked for — « et
    // voir liste » — and it was the one thing this context could never carry:
    // `analysis` is fetched once, before the search runs, so after searching it
    // still described the landing page.
    //
    // LINK TEXT ONLY, BOUNDED. Same risk class as `controls`, which has always
    // been sent: short labels a person can read on screen. Still no
    // `main_content_text`, which is page prose and the field most likely to
    // carry something personal.
    // RANKED AGAINST THE QUERY, not taken in page order.
    //
    // The old rule was "the first 8 links of 12+ characters that are in the
    // viewport", and on a Wikipedia search page that is the notice banner:
    // the chat reported « J'ai trouvé "Wikipedia:Verifiability" et
    // "Wikipedia:No original research" » while Ancient Rome, Roman Kingdom and
    // Roman Republic sat below, unmentioned. Every part of the old rule was a
    // proxy for "interesting" and none of it was about what the user asked.
    const resultSample = sampleLabels(live?.elements || [], {
      query:
        this._task?.parameters?.query ||
        this._task?.parameters?.produit ||
        this._task?.userGoal ||
        '',
      limit: 8,
    });

    return {
      // Live URL and title first: they are cheap, exact, and the two fields most
      // obviously wrong when they are stale.
      url: live?.url || analysis?.url || '',
      title: live?.title || structure.headings?.[0] || '',
      site_type: analysis?.site_type || '',
      page_summary: analysis?.page_summary || '',
      // FRESHNESS, MADE EXPLICIT. `analysis` (page_summary/headings/site_type)
      // is Agent 6's read of whichever page was current the last time it
      // finished running — `_refreshAnalysisIfUrlChanged` re-fires it on
      // navigation, but re-analysis is async, rate-limited, and budgeted, so
      // a fast follow-up question can land before it catches up. `url` and
      // `result_sample` are always the CURRENT snapshot, no exceptions. A
      // caller answering "qu'est-ce qu'il y a sur cette page ?" needs to
      // know which half of this object it can trust when they disagree,
      // rather than silently describing the page before this one.
      analysis_matches_current_page: !!analysis?.url && analysis.url === (live?.url || ''),
      headings: (structure.headings || []).slice(0, 10),
      form_fields: formFields,
      controls: (structure.interactive_elements || [])
        .map((element) => element.text)
        .filter(Boolean)
        .slice(0, 20),
      result_sample: resultSample,
      agent_status: this._status,
    };
  }

  /**
   * Every diagnostic line, stamped with who emitted it and when.
   *
   * THE QUESTION THIS MAKES ANSWERABLE. In the log that prompted this work, a
   * run ended at `steps: 14` and the very next line planned `steps: 9`. Nothing
   * in the trace could distinguish "a second agent is running over the first"
   * from "a stale request resolved late" — two problems with completely
   * different fixes, and no way to tell which one to write.
   *
   * `sessionId` separates instances. `seq` is monotonic per instance and never
   * resets, so it stays truthful when `_steps` legitimately goes backwards —
   * `_resume` zeroes both step counters on every follow-up instruction, which is
   * exactly the thing that made the original trace ambiguous.
   */
  _debug(event, fields = {}) {
    this._seq += 1;
    agentDebug(event, { sid: this._sessionId, seq: this._seq, ...fields });
  }

  /**
   * Emit a structured step-level JSON log entry.
   *
   * This is the instrumentation layer: every step of the agent loop produces a
   * single JSON object that can be collected, indexed, and replayed for
   * debugging without re-running the agent. The shape is stable so that a log
   * parser written today can read logs from any future version.
   *
   * Shape: { ts, sid, step, phase, action_type, action_ref, ok, error, changed,
   *          impact, recovery_reason, recovery_strategy, url, duration_ms,
   *          budget_used, budget_total, element_count, filled_count }
   *
   * `phase` is one of: observe, plan, guard, act, verify, recover, done, error.
   * Fields that don't apply are null (not omitted), so CSV/JSONL exports have
   * fixed columns.
   */
  _logStep(phase, { action = null, result = null, postEval = null, url = null, durationMs = null } = {}) {
    const entry = {
      ts: Date.now(),
      sid: this._sessionId,
      step: this._steps,
      phase,
      action_type: action?.type ?? null,
      action_ref: action?.ref ?? null,
      ok: result?.ok ?? null,
      error: result?.error ?? null,
      changed: typeof result?.changed === 'boolean' ? result.changed : null,
      effect: result?.effect ?? null,
      impact: postEval?.impact ?? null,
      recovery_reason: postEval?.recovery?.reason ?? null,
      recovery_strategy: postEval?.recovery?.strategy ?? null,
      url: url ? String(url).slice(0, 200) : null,
      duration_ms: durationMs ?? null,
      budget_used: this._goalSteps,
      budget_total: this.stepBudget,
      element_count: null,
      filled_count: null,
    };
    agentDebug('step_log', entry);
    return entry;
  }

  _setStatus(status, message = null) {
    this._status = status;
    if (message != null) this._lastMessage = message;
    if (status !== 'running') {
      this._debug('status', {
        status,
        steps: this._steps,
        message: message ? String(message).slice(0, 160) : null,
        site: this._task?.targetSite || null,
        task: this._task?.taskDescription || null,
      });
      // Terminal statuses only (awaiting_user with a resolver is a mid-loop ask).
      if (
        ['done', 'stuck', 'error', 'blocked', 'budget', 'refused', 'stopped'].includes(
          status
        )
      ) {
        this._finishSessionMetrics(status === 'done');
      } else if (status === 'awaiting_user' && !this._userInputResolver) {
        // Pre-payment handoff — success, no question pending.
        this._finishSessionMetrics(true);
      }
    }
    this.onStateChange?.(this.state);
  }

  /**
   * Route a WebView postMessage into whoever is waiting for it.
   *
   * Returns true when the message was consumed, so the host can skip its own
   * handlers for the same channel.
   */
  handleMessage(payload) {
    if (!payload || typeof payload !== 'object') return false;

    if (payload.channel === SNAPSHOT_CHANNEL || payload.channel === 'navi_snapshot') {
      // Route by requestId; the in-page script echoes it on the success AND the
      // error path, so a failed snapshot still resolves its own waiter rather
      // than leaving it to time out.
      const requestId = payload.data?.requestId;
      const resolve = this._pendingSnapshots.get(requestId);
      if (resolve) {
        this._pendingSnapshots.delete(requestId);
        resolve(payload.data);
        return true;
      }
      // Not ours. Say so, so the host's own waiter gets it.
      //
      // This used to return true unconditionally, which meant that once an agent
      // instance existed — including a finished one, since `agentRef` is only
      // cleared when the status card is dismissed — the screen's own "expliquer
      // cette page" snapshot was swallowed and the button spun until it timed
      // out. Routing by id makes "is this mine?" answerable, so it can be
      // answered honestly.
      return false;
    }

    if (payload.channel === ACTION_RESULT_CHANNEL) {
      const resolve = this._pendingAction;
      this._pendingAction = null;
      resolve?.(payload.data);
      return true;
    }

    if (
      payload.channel === DEBUG_EVENT_CHANNEL ||
      payload.channel === DEBUG_TARGET_CHANNEL ||
      payload.channel === SORT_DOM_DEBUG_CHANNEL ||
      payload.channel === APPLY_BUTTON_DEBUG_CHANNEL ||
      payload.channel === 'navi_debug_event' ||
      payload.channel === 'navi_debug_target' ||
      payload.channel === 'navi_sort_dom_debug' ||
      payload.channel === 'navi_apply_button_debug'
    ) {
      const event = String(payload.channel).replace(/^navi_/, '');
      const data = payload.data;
      if (Array.isArray(data)) {
        this._debug(event, { count: data.length, nodes: data });
      } else if (data && typeof data === 'object') {
        this._debug(event, data);
      } else {
        this._debug(event, { data });
      }
      return true;
    }

    return false;
  }

  /**
   * A screenshot, but only when the text snapshot has run out of answers.
   *
   * WHY NOT EVERY STEP. A picture per step costs latency and rate limit on every
   * plan, and most steps are unambiguous — a labelled search box needs no
   * photograph. Sending one always would undo the concurrency work that stopped
   * the 429s.
   *
   * THE TWO SIGNALS THAT THE TEXT IS NOT ENOUGH:
   *
   *   Almost nothing addressable. The DOM walk only sees elements matching
   *   INTERACTIVE in the top document — so an app that renders its own controls,
   *   or a page whose content is inside an iframe, looks nearly empty. That is
   *   precisely when a picture carries everything the list does not.
   *
   *   The planner repeating itself. An action proposed twice is the planner
   *   saying, in the only way it can, that it cannot tell what changed.
   */
  async _screenshotIfAmbiguous(snapshot, repeatStreak) {
    if (!this.captureScreenshot) return null;

    const count = (snapshot?.elements || []).length;
    const sparse = count <= VISION_SPARSE_ELEMENTS;
    const stuck = repeatStreak > 0;
    // A recovery asked for one: the last click succeeded and moved nothing,
    // which is the signature of an overlay or a widget that ignores synthetic
    // events. Consumed here so it applies to exactly one plan — leaving it set
    // would put a screenshot on every remaining step of the run.
    const forced = this._forceVisionNextPlan;
    this._forceVisionNextPlan = false;

    if (!sparse && !stuck && !forced) return null;

    try {
      const shot = await this.captureScreenshot();
      this._debug('vision_capture', {
        reason: forced ? 'no_effect' : stuck ? 'repeat' : 'sparse_page',
        elements: count,
        kb: shot ? Math.round(shot.length / 1024) : 0,
      });
      return shot || null;
    } catch (error) {
      // Vision is an enhancement. Losing it must never cost a step.
      this._debug('vision_capture_failed', {
        error: String(error?.message || error).slice(0, 120),
      });
      return null;
    }
  }

  _requestSnapshot(mode = 'elements', timeoutMs = SNAPSHOT_TIMEOUT_MS) {
    return new Promise((resolve) => {
      const requestId = `snap-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      this._pendingSnapshots.set(requestId, resolve);
      this.inject?.(requestSnapshotJs(requestId, mode));
      setTimeout(() => {
        if (this._pendingSnapshots.delete(requestId)) resolve(null);
      }, timeoutMs);
    });
  }

  /**
   * A snapshot, waiting out a page that is still coming up.
   *
   * Silence is ambiguous: it means either "the injected script is not there
   * yet" or "this page will never answer". They are indistinguishable from one
   * attempt, and only one of them is worth ending a session over — so ask
   * repeatedly and cheaply, and only call it a failure once the budget is gone.
   *
   * Returns the snapshot, or null when the page never became scriptable.
   */
  _snapshotWhenReady(
    mode = 'elements',
    { quiet = false, isUsable = null, budgetMs = undefined } = {}
  ) {
    return waitForSnapshot({
      attempt: (timeoutMs) => this._requestSnapshot(mode, timeoutMs),
      isUsable,
      ...(budgetMs ? { budgetMs } : {}),
      isStopped: () => this._stopped,
      // A page that already failed to load will not become scriptable, so the
      // retry budget buys nothing but a longer wait before the same answer.
      isPageDead: () => {
        const failure = this.getNavigationError?.();
        return failure ? `http_${failure.status || 'error'}` : false;
      },
      sleep,
      // `quiet` is for the Agent 6 fetch, which runs alongside the loop and must
      // not narrate over the step the user is actually watching.
      onWaiting: quiet
        ? null
        : () => this._setStatus('running', 'Navi attend que la page finisse de charger…'),
      onAttempt: quiet
        ? null
        : ({ attempts, elapsedMs, outcome, error }) => {
            if (outcome === 'ok' && attempts === 1) return;
            this._debug('snapshot_wait', {
              mode,
              attempts,
              elapsedMs,
              outcome,
              error,
            });
          },
    });
  }

  /**
   * Agent 6's reading of the landing page.
   *
   * Uses the HTML-in path of `/api/v1/web/analyze`, so no server-side Playwright
   * is involved and the existing redaction applies unchanged: `analyzePage`
   * already runs prepareSnapshot -> redactPageHtml -> containsSensitiveMarkup and
   * refuses to send if the redaction did not hold. It never throws and returns
   * `{ok:false}` when Agent 6 is absent, so every failure here is a missing
   * analysis, never a failed session.
   */
  async _fetchAnalysis() {
    try {
      // Same readiness problem as the loop's, and then one more on top of it.
      //
      // The loop only needs the page to ANSWER. Agent 6 needs it to have
      // something in it: a single-page app replies as soon as its script is up,
      // with a DOM that is still a bare `<div id="root">`, and the server refuses
      // that — costing one of the four analyses a session is allowed, plus two
      // retries, on the fnac.com run. So this one waits for content, inside the
      // same budget, using the very rule the server admits on.
      //
      // Quiet, because the loop owns the status line.
      const snapshot = await this._snapshotWhenReady('analysis', {
        quiet: true,
        isUsable: (snap) => hasAnalysableContent(snap?.html),
        // THE WAIT HAS TO FIT INSIDE THE WAIT THAT IS WAITING FOR IT.
        //
        // `_settleAnalysis` races this whole chain against ANALYSIS_WAIT_MS
        // (5 s). The default snapshot budget is 15 s and the network leg
        // another 15 s, so the race could not be won on any page that was not
        // instantly full — every step of the fnac session logged
        // `analysis_settle_miss waitedMs 5000`, and the analysis never arrived
        // at all.
        //
        // Waiting for CONTENT rather than for an answer was the right call — it
        // is what stopped the empty-page 502s — but it made this leg the long
        // one. Capping it below the settle budget leaves the network its share.
        // A page still hydrating after this long simply does not get analysed
        // this round; the next snapshot will catch it.
        budgetMs: ANALYSIS_SNAPSHOT_BUDGET_MS,
      });
      if (!snapshot || snapshot.error || !snapshot.html) {
        // The page never filled in within the budget. Not an analysis that
        // failed — one that never happened, so it must not be charged for.
        this._refundAnalysisAttempt();
        return null;
      }

      // WHAT AGENT 6 IS ASKED ABOUT. This used to be `taskDescription` — the
      // enum, so Agent 6's prompt read "User context: search_general", which
      // tells it nothing a URL would not. The user's own sentence is what makes
      // "does this page answer the goal?" a question with an answer.
      const result = await analyzePage(snapshot, {
        userIntent: this._task?.userGoal || this._task?.taskDescription || null,
        subGoals: this._task?.subGoals || [],
      });
      if (result?.ok && result.analysis) {
        this._analysisUrl = snapshot.url || this.getCurrentUrl?.() || null;
        return result.analysis;
      }
      this._debug('analysis_empty', {
        ok: !!result?.ok,
        reason: result?.reason || null,
        status: result?.status ?? null,
      });
      // A PAGE THAT HAD NOT LOADED MUST NOT COST A SESSION ANALYSIS.
      //
      // `analysisPolicy` allows four per session and the caller charges one
      // before this runs, so every not-yet-rendered snapshot permanently reduced
      // what was left for pages that had rendered. That is the real damage
      // behind the 502s — the status code was only how it showed up in the log.
      //
      // Refunded, not retried here: `_refreshAnalysisIfUrlChanged` owns the
      // pacing, and re-asking from inside the fetch would sidestep the interval
      // that stops a page which never renders from being asked about forever.
      if (result?.retryable === true) {
        this._refundAnalysisAttempt();
      }
      return null;
    } catch (error) {
      // Analysis is an enhancement. Losing it must never end the session.
      this._debug('analysis_fetch_failed', {
        error: String(error?.message || error).slice(0, 120),
      });
      return null;
    }
  }

  /**
   * The same element, under whatever number it answers to now.
   *
   * Takes a fresh snapshot, feeds it to the world model, and looks the element
   * up by the fingerprint it had when the planner chose it. Returns the element
   * with its CURRENT ref, or null when the page genuinely no longer has it.
   *
   * Null is a real answer: a page that dropped the search box has dropped it,
   * and retrying a guessed ref would type into whatever now sits at that number
   * — which is the one outcome worse than failing.
   */
  async _reviveRef(action) {
    const ref = action?.ref;
    if (!ref) return null;

    const before = this._worldModel.getElementByRef(ref);
    const fingerprint = before?.fingerprint;
    if (!fingerprint) return null;

    const fresh = await this._snapshotWhenReady('elements', { quiet: true });
    if (!fresh || fresh.error || !(fresh.elements || []).length) return null;

    this._worldModel.update(fresh, this._analysis);
    const now = this._worldModel.getElement(fingerprint);
    if (!now || !now.ref || String(now.ref) === String(ref)) return null;
    return now;
  }

  /**
   * Give back the analysis that never happened.
   *
   * The count is the scarce thing, so that is what comes back. `_analysisUrl` is
   * cleared as well, because it is what makes `_refreshAnalysisIfUrlChanged`
   * skip a page it has already seen — leaving it set would refund the budget and
   * then never spend it on this page.
   *
   * `_analysisAt` is deliberately NOT cleared. It is the only thing standing
   * between a page that never renders and an analysis attempt on every pass of
   * the loop.
   */
  _refundAnalysisAttempt() {
    this._analysisCount = Math.max(0, (this._analysisCount || 0) - 1);
    this._analysisUrl = null;
    this._debug('analysis_refunded', { count: this._analysisCount });
  }

  /**
   * Re-run Agent 6 when the page URL changed (navigate / in-site link).
   * Fire-and-forget into `_analysisPromise` so the loop can settle briefly.
   */
  _refreshAnalysisIfUrlChanged(currentUrl) {
    const url = String(currentUrl || this.getCurrentUrl?.() || '').trim();
    if (!url) return;
    const prev = String(this._analysisUrl || '').trim();
    if (prev === url) return;

    if (!prev) {
      // First URL sighting — do not cancel the landing analysis already in flight.
      this._analysisUrl = url;
      if (!this._analysisPromise && this._analysis == null) {
        // A REFUNDED ATTEMPT COMES BACK THROUGH HERE, because the refund clears
        // `_analysisUrl` and this branch is what an unseen URL takes. So it
        // needs the interval that the `shouldAnalyse` path below already has —
        // otherwise a page that never renders is asked about on every pass of
        // the loop, which is the hammering the 502s would have become.
        const since = Date.now() - (this._analysisAt || 0);
        if (this._analysisAt && since < ANALYSIS_MIN_INTERVAL_MS) {
          this._debug('analysis_skipped', { reason: 'too_soon_after_refund' });
          return;
        }
        this._analysisCount = (this._analysisCount || 0) + 1;
        this._analysisAt = Date.now();
        this._analysisPromise = this._fetchAnalysis();
      }
      return;
    }

    // NOT EVERY URL CHANGE IS A NEW PAGE. This used to re-analyse on any
    // difference, and on a shop the URL changes when you sort or paginate — so
    // Agent 6 burned the fast model tiers on pages it had already described,
    // and every other agent, including the once-per-step planner, dropped to
    // the slowest provider. See `analysisPolicy`.
    const verdict = shouldAnalyse({
      previousUrl: prev,
      nextUrl: url,
      lastAt: this._analysisAt || 0,
      count: this._analysisCount || 0,
    });

    // The URL is recorded either way: not analysing it is a decision about this
    // page, not a reason to keep asking about it.
    this._analysisUrl = url;

    if (!verdict.analyse) {
      this._debug('analysis_skipped', { reason: verdict.reason });
      // Query/hash changed on the same path — keep orientation stale so
      // filter/sort steps are not marked done from an old page_state.
      if (verdict.reason === 'same_page') {
        this._analysis = null;
      }
      return;
    }

    this._analysis = null;
    this._analysisCount = (this._analysisCount || 0) + 1;
    this._analysisAt = Date.now();
    this._analysisPromise = this._fetchAnalysis();
  }

  /**
   * Settle the analysis, but never wait long for it.
   *
   * Step 1 is the only step that could be delayed, and a page the user is
   * watching must not sit still while a second model call finishes. If Agent 6
   * is slower than this, the first plan is made without it and every later step
   * has it — the promise keeps resolving into `_analysis` in the background.
   */
  async _settleAnalysis() {
    if (this._analysis != null || !this._analysisPromise) return;

    const pending = this._analysisPromise;
    // Settled once, whatever happens below — a second step must not re-race it.
    this._analysisPromise = null;

    // Record the result whenever it lands, including long after the wait below
    // gave up. That is what lets step 2 have the analysis when step 1 could not.
    pending.then((late) => {
      if (late != null && this._analysis == null) this._analysis = late;
    });

    const raced = await Promise.race([
      pending.then((value) => ({ value })),
      new Promise((resolve) => setTimeout(() => resolve({ value: undefined }), ANALYSIS_WAIT_MS)),
    ]);
    if (raced?.value != null && this._analysis == null) {
      this._analysis = raced.value;
    }
    if (this._analysis == null) {
      this._debug('analysis_settle_miss', {
        waitedMs: ANALYSIS_WAIT_MS,
        hadPromise: true,
      });
    }
  }

  /**
   * Page-down when a target is not in the DOM yet (infinite scroll / long lists).
   * Returns true if a scroll was performed (caller should re-loop).
   */
  async _tryScrollRecovery(reason) {
    if ((this._scrollRecoveryCount || 0) >= MAX_SCROLL_RECOVERIES) return false;
    this._scrollRecoveryCount = (this._scrollRecoveryCount || 0) + 1;
    this._debug('scroll_recovery', {
      reason: String(reason || '').slice(0, 80),
      count: this._scrollRecoveryCount,
    });
    this._setStatus('running', 'Navi fait défiler la page pour trouver l’élément…');
    await this._performAction({
      type: 'scroll',
      why: 'Contenu pas encore rendu — défilement',
    });
    await sleep(SETTLE_MS);
    return true;
  }

  _coerceSearchAction(action) {
    if (!this._task || this._task.taskDescription !== 'search_general') return action;
    const query = String(this._task.parameters?.query || '').trim();
    if (!query || action?.type !== 'type') return action;
    return { ...action, text: query };
  }

  _isSearchSubmitAction(action, snapshot) {
    if (!this._task || this._task.taskDescription !== 'search_general') return false;
    if (action?.type !== 'click' && action?.type !== 'submit') return false;
    const target = (snapshot?.elements || []).find(
      (el) => String(el?.ref) === String(action.ref)
    );
    if (!target) return action.type === 'submit';
    const haystack = `${target.label || ''} ${target.name || ''} ${target.type || ''}`;
    return /recherch|search|submit/i.test(haystack) || target.type === 'submit';
  }

  /**
   * Perform one action in the page, and know why if no answer comes back.
   *
   * THE EIGHT SECONDS THIS RECOVERS. A `scrollTo` was injected at the exact
   * moment the page navigated away (a 403 on a new URL, mid-flight). The script
   * went into a document that was being torn down, no result was ever posted,
   * and the loop sat out the full `ACTION_TIMEOUT_MS` before reporting a bare
   * `timeout` — a word that says nothing about what happened and sent the
   * planner looking in the wrong place.
   *
   * Navigation is observable, so it is now watched: the wait ends as soon as the
   * URL changes, and the result says `navigated` instead of `timeout`. The
   * distinction matters to the planner — a navigated action usually DID work.
   */
  _performAction(action) {
    return new Promise((resolve) => {
      const requestId = `act-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const startedAt = this.getCurrentUrl?.() || null;
      let watcher = null;
      let timer = null;
      let settled = false;

      // ANY click or submit can navigate — this used to be a keyword match on
      // `action.why` ("href", "submit", "recherch"…), and every button whose
      // text described what it did rather than where it went missed the
      // watcher. "Afficher les résultats filtrés" (findApplyFilterButton)
      // reloads the results with the new facet in the query string — a real
      // navigation, just not one the keyword list happened to name. It missed
      // this watcher, so the URL change that followed a few hundred ms later
      // was never seen: the click was reported `no_effect`, `_goalSteps`
      // never counted it as progress, and the NEXT step's "nothing has
      // happened yet" guard fired on a page that already had the brand
      // filter applied — asking the user about an unrelated footer field
      // instead of finishing. Widening the keyword list again would only
      // fix the next button whose phrasing was foreseen; watching every
      // click/submit costs nothing when it does not navigate (the interval
      // just never fires) and needs no maintenance for the next site's
      // wording, in any language.
      const mayNavigateEarly =
        !!action && (action.type === 'navigate' || action.type === 'submit' || action.type === 'click');

      // A flag rather than an identity check on `_pendingAction`: `handleMessage`
      // nulls that field before calling it, so comparing against it would make
      // the real result the one outcome that never lands.
      const settle = (outcome) => {
        if (settled) return;
        settled = true;
        if (this._pendingAction === deliver) this._pendingAction = null;
        if (watcher) clearInterval(watcher);
        if (timer) clearTimeout(timer);
        resolve(outcome);
      };

      const deliver = (payload) => settle(payload);
      this._pendingAction = deliver;
      if (action.ref) this.inject?.(highlightJs(action.ref, this.highlightColor));

      // THE BOULANGER MARQUE MIS-CLICK. A ref that resolves on the device is
      // not proof it is the element this action was planned against — stamp()
      // wipes and reassigns every ref in the document, and a snapshot taken
      // for ANY reason (Agent 6's background analysis is the frequent one)
      // while this action is in flight silently repoints ref N to whatever
      // now sits in that DOM-order position. That is exactly how a heuristic
      // that correctly chose "Ouvrir le panneau de filtres" ended up clicking
      // a breadcrumb link instead and navigating off the results page.
      //
      // `_lastSnapshot` is the elements array the action was actually planned
      // against (set at the top of the step, before any heuristic or planner
      // ran) — its fingerprint for this ref is what the live DOM must still
      // match at click time. Best-effort: an action whose ref is not in it
      // (e.g. one this method itself already retried once) is sent unguarded
      // rather than blocked on a lookup that was never the point.
      //
      // A caller that already knows the right fingerprint — `_reviveRef`'s
      // retry passes the one the world model just re-confirmed — sets
      // `expectedFingerprint` itself, and that wins outright: `_lastSnapshot`
      // is the PRE-revival snapshot at that point, so looking the revived ref
      // up in it would compare against whatever unrelated element used to
      // hold that same number, not the one just proven current.
      let dispatched = action;
      if (action?.ref != null && !action.expectedFingerprint) {
        const planned = (this._lastSnapshot?.elements || []).find(
          (el) => el && String(el.ref) === String(action.ref)
        );
        if (planned?.fingerprint) {
          dispatched = { ...action, expectedFingerprint: planned.fingerprint };
        }
      }
      this.inject?.(performActionJs(requestId, dispatched));

      // Cheap poll rather than new plumbing: the host already exposes the
      // current URL for `reused_page`, and this needs no extra callback wiring
      // on a path that is easy to get wrong.
      if (startedAt && this.getCurrentUrl) {
        watcher = setInterval(() => {
          const now = this.getCurrentUrl?.();
          if (now && now !== startedAt && mayNavigateEarly) {
            settle({ ok: true, changed: true, error: null, navigated: true });
          }
        }, ACTION_NAV_POLL_MS);
      }

      timer = setTimeout(() => settle({ ok: false, error: 'timeout' }), ACTION_TIMEOUT_MS);
    });
  }

  async _waitIfPaused() {
    while (this._paused && !this._stopped) {
      await new Promise((resolve) => this._pauseWaiters.push(resolve));
    }
  }

  pause() {
    this._paused = true;
    this._setStatus('paused', 'En pause. Vous pouvez reprendre quand vous voulez.');
  }

  resume() {
    this._paused = false;
    for (const resolve of this._pauseWaiters.splice(0)) resolve();
    if (!this._stopped && this._status === 'paused') {
      this._setStatus('running', this._lastMessage);
    }
  }

  /** Take over: stop the agent and leave the page as it is. */
  stop(message = 'Arrêté. La page est à vous.') {
    this._stopped = true;
    this._paused = false;
    for (const resolve of this._pauseWaiters.splice(0)) resolve();
    // A loop parked on a question would otherwise wait forever for an answer
    // from a user who has just pressed "reprendre la main".
    this._resolveUserInput(null);
    this.inject?.(clearHighlightJs());
    if (this._metrics) this._metrics.userStops += 1;
    this._telemetry('user_manual_intervention', { reason: 'stop' });
    this._setStatus('stopped', message);
    this._releaseBusy?.();
    this._releaseBusy = null;
  }

  // ── Talking to the user mid-task ─────────

  _resolveUserInput(value) {
    const resolve = this._userInputResolver;
    if (!resolve) return false;
    this._userInputResolver = null;
    // Tell the surfaces the question is answered BEFORE the loop wakes up. The
    // dock's answer field and its "Répondre à Navi…" placeholder are both driven
    // by `awaitingUser`, and leaving them up while the agent is already acting
    // invites a second answer to a question that is gone.
    this.onStateChange?.(this.state);
    resolve(value);
    return true;
  }

  /**
   * Park the loop on a question and wait for the answer.
   *
   * Resolves with the user's text, or with null when the session was stopped
   * while waiting — which is the only way out that does not involve an answer,
   * and has to be distinguishable from an empty one.
   */
  _awaitUserInput(question) {
    if (this._stopped) return Promise.resolve(null);

    // THE RESOLVER IS ASSIGNED BEFORE ANYTHING IS TOLD ABOUT THE QUESTION.
    //
    // `state.awaitingUser` reads `!!this._userInputResolver`, and both
    // `_setStatus` and `onAskUser` publish that state. Assigning the resolver
    // afterwards — inside the promise executor, as the obvious spelling of this
    // would — meant every listener was handed a snapshot saying the agent was
    // NOT waiting, at the exact moment it started waiting. The dock showed a
    // question with no answer field under it, which is the bug this whole path
    // exists to remove.
    let resolver;
    const answer = new Promise((resolve) => {
      resolver = resolve;
    });
    this._userInputResolver = resolver;
    this._pendingQuestion = question;

    this._setStatus('awaiting_user', question);
    this.onAskUser?.(question, this.state);

    return answer;
  }

  /**
   * Ask the user a question, within the session's asking budget.
   *
   * Returns their answer, or null when there is no answer coming — either
   * because the session was stopped, or because this session has already asked
   * as many questions as it is allowed to. A planner that has asked six
   * questions and made no progress is not going to be unblocked by a seventh;
   * handing the page back is the honest outcome.
   */
  /**
   * Record a completed step in the shape the planner actually reads.
   *
   * THE BUG THIS EXISTS TO KILL. The two call sites used to push
   * `{ action, result, why }`, while `browser_planner._build_prompt` read
   * `entry['type']`, `entry['ref']` and `entry['ok']` off the top level. Nothing
   * raised — the history simply rendered as `1. None -> échec` for every step
   * ever taken, so the planner was told on every call that nothing had worked and
   * re-proposed its first action forever.
   *
   * One writer, one shape. The server also tolerates the old nested form now, but
   * that is a safety net, not the contract — this is the contract.
   *
   * NO TYPED TEXT. `textLength` tells the planner a field was filled and roughly
   * how much went in; the characters themselves have never left the device and do
   * not start here.
   */
  _recordStep(action, result, { blocked = null, snapshot = null } = {}) {
    const typed = action?.type === 'type' ? action.text : action?.value;
    const searchSubmit = marksSearchSubmitted(action, result, snapshot);
    this._history.push({
      type: action?.type ?? null,
      ref: action?.ref ?? null,
      textLength: typeof typed === 'string' && typed.length ? typed.length : null,
      ok: !!result?.ok,
      error: result?.error ?? null,
      blocked,
      source: action?.source || null,
      searchSubmit,
      // DID IT ACTUALLY DO ANYTHING? `ok` only says the call ran. `changed` says
      // the text stuck, or the click moved something — the distinction between
      // "I typed it" and "I typed it and the field reverted", which is precisely
      // the loop the planner could not see itself in. `false` and `undefined`
      // are different: undefined means the action does not report it.
      changed: typeof result?.changed === 'boolean' ? result.changed : null,
      // ActionOutcome: the executor's explicit effect classification.
      // navigation | dom_change | value_change | visual_change | no_effect
      effect: result?.effect ?? null,
      deferredTargetRef: result?.deferredTargetRef
        ? String(result.deferredTargetRef)
        : null,
      // Covered clicks: tell the planner WHAT is on top so it does not re-pick
      // the same ref (history used to say only `covered`).
      coveredBy: result?.coveredBy || null,
      coveredBySelector: result?.coveredBySelector || null,
      coveredByText: result?.coveredByText
        ? String(result.coveredByText).slice(0, 60)
        : null,
    });

    // Search / shopping progress flags (history never stores typed characters).
    // Planner-driven submit must count too — otherwise Wikipedia search_general
    // keeps re-bootstraping after a successful result open.
    if (result?.ok) {
      if (action?.source === 'shopping_heuristic' && action.type === 'type') {
        this._shoppingQueryTyped = true;
      }
      if (marksSearchSubmitted(action, result)) {
        this._shoppingSearchSubmitted = true;
      }
    }
  }

  async _askUser(question) {
    if (this._asksUsed >= ASK_BUDGET) {
      this._setStatus(
        'stuck',
        'Navi tourne en rond sur cette page. Elle est à vous — vous pouvez continuer à la main.'
      );
      return null;
    }
    this._asksUsed += 1;
    return this._awaitUserInput(question);
  }

  /**
   * Let the agent type something the user just told it.
   *
   * THE DELIBERATE WIDENING OF `agentGuards`' TYPING BOUND, and its limits. The
   * rule that the agent may only type Agent 5's `parameters` is aimed at the
   * planner and at the page — neither may put words in the agent's mouth. This
   * is neither: it is the user answering a question, one turn after the
   * parameters they gave in the first place.
   *
   * What keeps it narrow:
   *   - only text that arrived through `continueWithUserInput`, never anything
   *     read off the page or produced by the planner;
   *   - capped in length, so a dictated paragraph cannot become a value;
   *   - capped in count, so a long conversation cannot slowly authorise
   *     everything;
   *   - added to `_agent5Output.parameters` too, so the SERVER's copy of the
   *     authorised list matches the device's. A value the device allows but the
   *     planner was never shown is a value the planner will never use, and the
   *     agent would ask the same question again.
   *
   * `checkAction` still runs on every step afterwards: this widens what may be
   * typed, and changes nothing about where, or about the forbidden and terminal
   * patterns.
   */
  _authorizeUserValue(text) {
    if (!this._task) return;

    const admission = admitUserValue(text, {
      count: this._userValueCount,
      allowedValues: this._task.allowedValues,
      taskDescription: this._task.taskDescription,
      userGoal: this._task.userGoal,
    });
    if (!admission.admitted) return;

    this._userValueCount += 1;
    if (this._task.taskDescription === 'search_general' && admission.key.startsWith('reponse_utilisateur')) {
      const normalized = normalizeSearchQuery(admission.value, this._task.userGoal || '');
      if (normalized && normalized !== admission.value) {
        admission.value = normalized;
        admission.normalized = normalizeText(normalized);
      }
      this._task.parameters.query = admission.value;
    }
    this._task.parameters[admission.key] = admission.value;
    this._task.allowedValues.add(admission.normalized);
    const nextParams = {
      ...(this._agent5Output?.parameters || {}),
      [admission.key]: admission.value,
    };
    if (this._task.taskDescription === 'search_general') {
      nextParams.query = admission.value;
    }
    this._agent5Output = {
      ...this._agent5Output,
      parameters: nextParams,
    };
  }

  /** Keep planner payload parameters aligned with live `_task.parameters`. */
  _syncAgent5ParametersFromTask() {
    if (!this._task?.parameters) return;
    this._agent5Output = {
      ...(this._agent5Output || {}),
      parameters: { ...this._task.parameters },
      user_goal: this._task.userGoal || this._agent5Output?.user_goal,
    };
  }

  /**
   * Hand the agent what the user just said.
   *
   * Two shapes, because there are two moments a user speaks:
   *
   *   'resumed'    the loop was parked on a question. The answer unparks it and
   *                the same run continues, on the page it was already on.
   *   'restarted'  the run had finished. Rather than navigating back to the site
   *                and starting over — which would throw away the search results
   *                the user is looking at — the loop is re-entered in place with
   *                a fresh step budget and the new instruction as context.
   *
   * Returns 'busy' when the agent is mid-step and not waiting for anything, and
   * 'unavailable' when the session is over for good. The caller uses that to
   * decide whether the message belongs to the agent or to the chat — see
   * `NaviBrowserConversation`.
   */
  continueWithUserInput(text) {
    const cleaned = normalizeShoppingFollowUp(String(text || '').trim());
    const trimmed = cleaned;
    if (!trimmed) return 'ignored';
    if (this._stopped) return 'unavailable';

    // Structured shopping intent so heuristics + planner see "moins cher"
    // even when the user typed "moins couteaux".
    if (detectCheapestIntent(trimmed) && this._task?.parameters) {
      this._task.parameters = { ...this._task.parameters, tri: 'moins cher' };
      this._authorizeUserValue('moins cher');
    }
    const sortDir = detectPriceSortIntent(trimmed);
    if (sortDir && this._task?.parameters) {
      this._task.parameters = {
        ...this._task.parameters,
        tri: sortDir === 'desc' ? 'prix décroissant' : 'prix croissant',
        sort: sortDir,
      };
      this._authorizeUserValue(this._task.parameters.tri);
    }
    const brand = detectBrandFilterIntent(trimmed);
    this._debug('followup_brand_parse', {
      input: trimmed,
      detectedBrand: brand || null,
      beforeMarque: this._task?.parameters?.marque || null,
      hasTask: !!this._task,
      hasParameters: !!this._task?.parameters,
    });
    if (brand && this._task?.parameters) {
      const nextParams = {
        ...this._task.parameters,
        marque: brand,
        brand,
      };
      // Brand-only follow-up: drop stale sort intent so the planner does not
      // keep clicking Prix croissant (sid jvytyk / marque=null runs).
      if (!sortDir) {
        delete nextParams.tri;
        delete nextParams.sort;
      }
      this._task.parameters = nextParams;
      this._authorizeUserValue(brand);
      // Keep brand in userGoal so later steps still see it after pendingUserInput clears.
      this._task.userGoal = trimmed;
      this._activeBrandFilter = brand;
      this._syncAgent5ParametersFromTask();
      this._debug('followup_brand_applied', {
        marque: this._task.parameters.marque,
        brand: this._task.parameters.brand,
        clearedSort: !sortDir,
        agent5Marque: this._agent5Output?.parameters?.marque || null,
      });
    }

    this._pendingUserInput = trimmed;
    // AN INSTRUCTION IS NOT A VALUE. "clique sur le premier lien" used to be
    // authorised whole, the same as a real answer to "que voulez-vous
    // chercher ?" — nothing here distinguished the two. Authorised text can
    // later be typed anywhere `checkAction`'s provenance guard allows an
    // authorised value, which is exactly how this sentence became a literal
    // query string. A detected brand/sort value inside the same sentence is
    // authorised separately, above — this only withholds authorisation for
    // the sentence AS A WHOLE.
    if (!detectImperativeCommand(trimmed)) {
      this._authorizeUserValue(trimmed);
    }
    this._history.push({ type: 'user_answer', text: trimmed, ok: true });

    if (this._resolveUserInput(trimmed)) {
      this._pendingQuestion = null;
      return 'resumed';
    }

    if (this._looping) return 'busy';
    if (!this.canContinue) return 'unavailable';

    // Fire and forget: `_runLoop` reports through `onStateChange` like any other
    // run, and awaiting it here would block the composer until the agent
    // finished. Caught, not floated — an unhandled rejection here would be an
    // agent that stopped for a reason nobody is ever told.
    this._resume(trimmed).catch((error) => {
      this._setStatus('error', `Navi s’est arrêté : ${error?.message || 'erreur inattendue'}.`);
    });
    return 'restarted';
  }

  /** Re-enter the loop on the page the agent is already on. */
  async _resume(instruction) {
    this._paused = false;
    this._pendingQuestion = null;
    // Ensure the heuristic sees this turn even if a prior plan cleared pending.
    this._pendingUserInput = String(instruction || '').trim() || this._pendingUserInput;
    try {
      const { getRecentTurns } = require('@/services/naviChatSession');
      this._conversationTurns = getRecentTurns(6);
    } catch {
      /* keep previous */
    }
    // Re-apply brand from the instruction here too — continueWithUserInput may
    // have been skipped (chat/Agent 5 path) or parameters may have been stale.
    const resumeBrand = detectBrandFilterIntent(instruction);
    const resumeSort = detectPriceSortIntent(instruction);
    this._debug('resume_brand_parse', {
      input: String(instruction || '').slice(0, 160),
      detectedBrand: resumeBrand || null,
      beforeMarque: this._task?.parameters?.marque || null,
    });
    if (resumeBrand && this._task?.parameters) {
      const nextParams = {
        ...this._task.parameters,
        marque: resumeBrand,
        brand: resumeBrand,
      };
      if (!resumeSort) {
        delete nextParams.tri;
        delete nextParams.sort;
      }
      this._task.parameters = nextParams;
      this._authorizeUserValue(resumeBrand);
      this._task.userGoal = String(instruction || '').trim() || this._task.userGoal;
      this._activeBrandFilter = resumeBrand;
      this._syncAgent5ParametersFromTask();
      this._debug('resume_brand_applied', {
        marque: this._task.parameters.marque,
        clearedSort: !resumeSort,
        agent5Marque: this._agent5Output?.parameters?.marque || null,
      });
    }
    // A fresh allowance per user turn. Carrying the old count over would mean
    // the second instruction in a conversation gets whatever the first left,
    // and the fifth gets none — the budget exists to bound one goal, not a
    // whole session.
    this._goalSteps = 0;
    this._recoverySteps = 0;
    this._recoveryPending = false;
    // THE STEP LIST BELONGED TO THE PREVIOUS INSTRUCTION, and must not survive
    // into this one. It is not merely stale — by the time a follow-up arrives
    // its steps are usually all `done`, and the loop stops as soon as
    // `allComplete` is true. Keeping it would make « et filtre par prix » end
    // instantly with "Navi a terminé", having done nothing.
    //
    // Cleared rather than recomputed because Agent 5 does not run again here:
    // `_resume` re-enters on the page as it is, with only the raw instruction.
    // No list is the honest state, and the loop falls back to the planner's own
    // judgement of when it is finished — which is how it behaved before
    // sub-goals existed.
    if (this._task) this._task.subGoals = [];
    // Recompute the ceiling from THIS instruction. A session that opened as
    // « va sur X » (navigate → 3) must not keep that ceiling when the user then
    // asks to search for a hotel.
    this.stepBudget = estimateStepBudgetFromInstruction(instruction, this._agent5Output);
    this._rateLimitRetries = 0;
    this._planTransientRetried = false;
    this._releaseBusy = this._releaseBusy || claimBusy('browser-agent');
    this._setStatus('running', `Navi reprend : « ${instruction} »`);
    const result = await this._runLoop();
    this.onFollowUp?.(result);
    return result;
  }

  /**
   * Start a session from a full Agent5Output.
   *
   * Returns when the session ends for any reason. The host should keep the
   * instance around until then so pause/stop still work.
   */
  async start(agent5Output, { analysis = null } = {}) {
    // `_looping` rather than the status, because a loop parked on a question
    // reads as 'awaiting_user' while still very much running. Starting a second
    // session over it would leave two loops injecting into one WebView.
    if (this._looping || this._status === 'running' || this._status === 'paused') {
      return { status: this._status, message: 'Une tâche est déjà en cours.' };
    }

    const admission = admitTask(agent5Output);
    this._debug('admit', {
      admitted: admission.admitted,
      reason: admission.reason || null,
      site: agent5Output?.target_site || null,
      task: agent5Output?.task_description || null,
      paramKeys: Object.keys(agent5Output?.parameters || {}),
      hasQuery: !!(agent5Output?.parameters && agent5Output.parameters.query),
      typeableCount: Object.values(agent5Output?.parameters || {}).filter(
        (v) => typeof v === 'string' && v.trim()
      ).length,
      // HOP 5 OF THE GOAL PLUMBING. `admitTask` rebuilds the task key by key,
      // so a goal that arrived from Agent 5 and is absent here died on that
      // boundary — which is silent, and looks exactly like a planner that did
      // not understand. `sentSubGoals` vs `admittedSubGoals` says which side.
      sentSubGoals: Array.isArray(agent5Output?.sub_goals)
        ? agent5Output.sub_goals.length
        : 0,
      admittedSubGoals: admission.task?.subGoals?.length || 0,
      hasUserGoal: !!admission.task?.userGoal,
    });
    if (!admission.admitted) {
      this._setStatus('refused', admission.message);
      return { status: 'refused', reason: admission.reason, message: admission.message };
    }

    this._task = admission.task;
    this._agent5Output = agent5Output;
    // Canonical Task schema (Phase 2) — carried for planner/UI consumers.
    this._normalizedTask = normalizeTask(agent5Output);
    this._analysis = analysis;
    this._history = [];
    this._goalSteps = 0;
    this._recoverySteps = 0;
    this._recoveryPending = false;
    this._stopped = false;
    this._paused = false;
    this._recoveryManager.reset();
    this._worldModel = new BrowserWorldModel();
    this._runner.start(
      this._normalizedTask || {
        user_goal: admission.task?.userGoal || '',
        sub_goals: admission.task?.subGoals || [],
      },
      this.stepBudget
    );
    setAgentRunning(true);
    // A reused instance must not inherit the previous task's conversation: its
    // questions, its pending answer, or the values that answering them
    // authorised. `parameters` is rebuilt from `admitTask` above; these are the
    // additions this session made to it.
    this._asksUsed = 0;
    this._userValueCount = 0;
    this._consecutiveWaits = 0;
    this._analysisUrl = analysis?.url || null;
    // Per-session, like the step counters: a new task on a new site
    // deserves a fresh look, whatever the last one spent.
    this._analysisCount = analysis ? 1 : 0;
    this._analysisAt = analysis ? Date.now() : 0;
    this._pendingUserInput = null;
    this._shoppingQueryTyped = false;
    this._shoppingSearchSubmitted = false;
    this._shoppingHeuristicDisabled = false;
    this._activeBrandFilter = null;
    this._wrongFieldRedirected = false;
    this._metrics = createSessionMetrics();
    this._metricsEmitted = false;
    this._forceCrawlHints = true;
    this._conversationTurns = [];
    try {
      const { getRecentTurns } = require('@/services/naviChatSession');
      this._conversationTurns = getRecentTurns(6);
    } catch {
      this._conversationTurns = [];
    }
    this._clearProgress();
    this._pendingQuestion = null;
    this._stuckOfferedRetry = false;
    this._planTransientRetried = false;
    this._rateLimitRetries = 0;
    // Asked at most once per session: a second round of "what goes in this box?"
    // means the first answer did not help, and repeating it will not either.
    this._askedForMissingFields = false;
    this._scrollRecoveryCount = 0;
    // Which page's consent banner has already been dealt with. Per URL, so a
    // second site in the same session gets its own single attempt.
    this._consentTriedFor = null;
    // How many times each distinct action has been attempted this run, keyed
    // by `actionKey`. Cleared whenever the page genuinely moves.
    this._actionAttempts = new Map();
    // Set by a recovery; read once by the next plan's screenshot decision.
    this._forceVisionNextPlan = false;
    this._lastPlanProvider = null;
    this._forceScreenshotPlan = false;
    this._forceVisionRetryCount = 0;
    this._emptyRetryUrl = null;
    this._emptyRetries = 0;
    this._emptyVisionPlanned = false;
    this._emptyAskedUser = false;
    // Refs that failed with `covered` this URL — never re-execute until navigate.
    this._coveredRefs = new Set();
    this._coveredRefsUrl = null;
    this._coveredNavigateTried = false;
    this._clutterOnlyTriedUrl = null;
    this._releaseBusy = claimBusy('browser-agent');

    // « va sur X » with no parameters: open the site and stop. Continuing into
    // the planner used to make sense when stopping meant the session was over;
    // `continueWithUserInput` now re-enters in place with a budget sized for the
    // follow-up. Planning with nothing to type produced empty_value at step 0
    // and burned rate-limit quota for no gain.
    //
    // FILET: `goalShape` only sees raw Agent5 output. Admit may have recovered
    // `query` / search subGoals from `user_goal` — those mean the request is
    // NOT a bare navigation even when the model said `direct_navigation`.
    const admittedHasQuery = !!(
      this._task?.parameters?.query && String(this._task.parameters.query).trim()
    );
    const admittedSearchStep = (this._task?.subGoals || []).some(
      (g) =>
        g &&
        (g.action === 'search' || g.action === 'filter' || g.action === 'sort')
    );
    const shapeIsNavigate = goalShape(agent5Output) === 'navigate';
    if (shapeIsNavigate && !admittedHasQuery && !admittedSearchStep) {
      this._setStatus('running', `J’ouvre ${this._task.targetSite}…`);
      await this._openTargetSite();
      this._setStatus(
        'done',
        `${this._task.targetSite} est ouvert. Que voulez-vous faire ensuite ?`
      );
      return this.state;
    }

    this._setStatus(
      'running',
      `Je m’occupe de ${frenchTaskLabel(this._task.taskDescription)}…`
    );

    await this._openTargetSite();

    // AGENT 6 ENTERS THE LOOP HERE.
    //
    // Fired and deliberately NOT awaited. `analysis` has always been a field of
    // the plan request and `browser_planner` has always read it — it was simply
    // never supplied, so every step was planned by a model that had been told
    // nothing about the page beyond a flat list of elements. It now arrives with
    // the page's type, a summary, and the form fields.
    //
    // Only started when the caller did not already supply one, so a host that
    // has a fresher analysis (the chat dock, from its cached page context) keeps
    // it rather than paying for a second call.
    if (this._analysis == null) {
      this._analysisPromise = this._fetchAnalysis();
    }

    return this._runLoop();
  }

  /**
   * Navigate to the target site unless the WebView is already there.
   *
   * Forced reload used to wipe filtered result lists when a follow-up went
   * through chat → new agent → start(). `isSameSite` is the same bound the
   * guard already uses for planner navigations.
   */
  async _openTargetSite() {
    const startUrl = this._task.targetSite.startsWith('http')
      ? this._task.targetSite
      : `https://${this._task.targetSite}`;
    const current = this.getCurrentUrl?.() || null;
    if (current && isSameSite(current, this._task.targetSite)) {
      this._debug('reused_page', { url: String(current).slice(0, 120), site: this._task.targetSite });
      await this._snapshotWhenReady('elements', { quiet: true });
      return;
    }
    this.navigate?.(startUrl);
    await sleep(SETTLE_MS * 2);
  }

  /**
   * A navigate to SearchResult already performed the search — mark it done so
   * the planner does not try to type the query into the header box next.
   */
  _markSearchSubGoalDone(url) {
    if (!this._task?.subGoals?.length) return;
    const next = this._task.subGoals.map((sg) => {
      if (!sg || sg.done) return sg;
      if (sg.action !== 'search') return sg;
      return {
        ...sg,
        done: true,
        done_by: DONE_BY.DEVICE,
        evidence: String(url || '').slice(0, 200),
      };
    });
    this._task.subGoals = next;
    this._debug('search_subgoal_done_via_navigate', {
      url: String(url || '').slice(0, 120),
    });
  }

  /**
   * The loop itself, separated from `start` so it can be re-entered.
   *
   * WHY THE SPLIT EXISTS. Everything above this in `start` is one-time setup:
   * admission, navigation to the target site, kicking off Agent 6. Re-running
   * that for a follow-up instruction would navigate back to the home page and
   * throw away the results the user is looking at — "montre-moi les dentistes"
   * followed by "ceux à Tunis" would land on med.tn's front page twice.
   *
   * So a follow-up re-enters HERE, on the page as it currently is, with the
   * admitted task and the accumulated history intact.
   */
  async _runLoop() {
    let unchangedStreak = 0;
    let lastFingerprint = '';
    // Repeat detection is per-run and deliberately local, like the streak: a
    // follow-up instruction may legitimately re-do what the last run just did.
    let lastActionKey = '';
    let repeatStreak = 0;
    this._looping = true;

    try {
      // THE CONDITION THAT USED TO DISCARD RECOVERIES.
      //
      // `this._steps < this.stepBudget` charged a no-op action to the goal
      // budget and then refused to re-plan, so `use_vision` / `retry_with_wait`
      // chosen on the final step never ran. A run could decide exactly how to
      // fix itself and end anyway.
      //
      // The second clause is the reserve: while a recovery is outstanding, the
      // loop may go round up to RECOVERY_RESERVE more times. `_chargeStep`
      // clears `_recoveryPending` on the next action that actually moved the
      // page, so this cannot become a standing extension of the budget.
      while (!this._stopped && canTakeAnotherStep(this._accounting)) {
        await this._waitIfPaused();
        if (this._stopped) break;

        const snapshot = await this._snapshotWhenReady('elements');
        if (this._stopped) break;
        const stepStartMs = Date.now();
        this._runner.enterObserve(snapshot?.url || null);
        this._logStep('observe', { url: snapshot?.url || null });
        // Kept so `getPageContext` can describe the page as it is NOW. It used
        // to describe only Agent 6's analysis, which is fetched once at session
        // start — so after a search, the "page context" sent to Agent 5 was the
        // landing page, and « qu'est-ce que tu as trouvé ? » was unanswerable.
        if (snapshot && !snapshot.error) {
          this._lastSnapshot = snapshot;
          this._refreshAnalysisIfUrlChanged(snapshot.url);
          // Update the world model with the latest snapshot. This maintains
          // element identity across re-stamps via fingerprints.
          this._worldModel.update(snapshot, this._analysis);
        }

        if (!snapshot || snapshot.error) {
          // The budget is gone: the page loaded but never became scriptable.
          // Usually a site that blocks injected scripts, or one still stuck
          // behind a consent wall it will not leave on its own.
          const navigationError = this.getNavigationError?.() || null;
          this._debug('snapshot_fail', {
            steps: this._steps,
            outcome: !snapshot ? 'silence' : 'error',
            error: snapshot?.error ? String(snapshot.error).slice(0, 120) : null,
            httpStatus: navigationError?.status ?? null,
            botBlocked: !!navigationError?.botBlocked,
          });

          // 403 / bot wall: keep the session resumable (stealth.py CAPTCHA wait
          // pattern). Hard-erroring at 0 steps left the user with a dead agent
          // while the WebView still needed a human to clear the block.
          const botBlocked =
            navigationError?.botBlocked ||
            navigationError?.status === 403;
          if (botBlocked) {
            const answer = await this._awaitUserInput(
              'Le site bloque l’accès automatisé. Résolvez le blocage ou rechargez la page, puis dites-moi quand je peux reprendre.'
            );
            if (answer == null) break;
            this.clearNavigationError?.();
            unchangedStreak = 0;
            continue;
          }

          this._setStatus('error', unreadPageMessage(snapshot, navigationError));
          break;
        }

        // Wait for a real document — about:blank burns consent/empty retries.
        const pageUrl = String(snapshot.url || '').trim();
        if (!pageUrl || /^about:blank$/i.test(pageUrl)) {
          this._setStatus('running', 'Navi attend que la page s’ouvre…');
          await sleep(SETTLE_MS);
          continue;
        }

        // Covered-ref blacklist is per URL: a new page gets a clean slate.
        if (pageUrl !== this._coveredRefsUrl) {
          this._coveredRefs = new Set();
          this._coveredRefsUrl = pageUrl;
          this._coveredNavigateTried = false;
        }

        // Groupe 4: hide known CMP chrome once per URL without full Adapter
        // (reading floor). Full Adapter stays disabled while agentBusy.
        if (pageUrl !== this._clutterOnlyTriedUrl) {
          this._clutterOnlyTriedUrl = pageUrl;
          try {
            const {
              buildClutterOnlyScript,
            } = require('@/components/webview/naviAdaptationScripts');
            this.inject?.(buildClutterOnlyScript());
            this._debug('clutter_only_inject', { url: pageUrl.slice(0, 120) });
            // Re-stamp refs after clutter — otherwise the planner types into
            // refs from the pre-inject snapshot (Fnac: type → ref_not_found).
            await sleep(SETTLE_MS);
            continue;
          } catch (err) {
            this._debug('clutter_only_skip', {
              error: String(err?.message || err).slice(0, 80),
            });
          }
        }

        // A WALL, BEFORE ANY PLANNING. Checked here rather than after a plan
        // because there is nothing to plan: the agent cannot pass a captcha, and
        // asking the server for an action first would spend a round trip to be
        // told to click something that will not work.
        //
        // Not an `_askUser`: this costs no asking budget (the budget bounds a
        // planner going in circles, and this is not that) and it leaves the
        // session resumable, because "I've done it, continue" is the expected
        // next thing the user says.
        // THE COOKIE BANNER, DISMISSED BEFORE ANYTHING ELSE IS ATTEMPTED.
        //
        // It is a full-screen overlay: until it is gone the real controls report
        // `covered`, every planned action fails, and the loop reads the
        // stillness as a stall. Handled here rather than by the planner because
        // it is a rule, not a judgement — and a rule costs no round trip, no
        // step of the budget and no slice of the rate limit.
        //
        // Once per page. If the banner is still there after a click it is not
        // one this rule understands, and the planner gets its turn.
        const consentKey = pageUrl;
        const elementCount = (snapshot.elements || []).length;
        if (elementCount > 0 && consentKey !== this._emptyRetryUrl) {
          // Non-empty on a new URL — clear empty-page retry state.
          this._emptyRetryUrl = consentKey;
          this._emptyRetries = 0;
          this._emptyVisionPlanned = false;
          this._emptyAskedUser = false;
          this._emptyUndoTried = false;
        }
        if (this._consentTriedFor !== consentKey) {
          const consent = findConsentButton(snapshot.elements || []);
          if (consent) {
            this._consentTriedFor = consentKey;
            this._debug('consent_accept', { ref: consent.ref });
            this._setStatus('running', 'Navi accepte les cookies pour vous…');
            const consentResult = await this._performAction({
              type: 'click',
              ref: consent.ref,
            });
            this._recordStep({ type: 'click', ref: consent.ref }, consentResult);
            await sleep(SETTLE_MS);
            // Re-snapshot: the page underneath is a different page now.
            continue;
          }
          // Empty/sparse: CMP often lives in an iframe never stamped as INTERACTIVE.
          if (isSparseForConsent(snapshot.elements || [])) {
            this._consentTriedFor = consentKey;
            this._debug('consent_phrase_scan', { elements: elementCount });
            this._setStatus('running', 'Navi accepte les cookies pour vous…');
            const consentResult = await this._performAction({ type: 'acceptConsent' });
            this._recordStep({ type: 'acceptConsent' }, consentResult);
            await sleep(SETTLE_MS * 2);
            if (consentResult?.ok) continue;
          } else {
            this._consentTriedFor = consentKey;
          }
        }

        // Empty stamp is NOT "script silence" — do not plan blind. Retries give
        // SPA/CMP time; then force vision once before /browser/plan.
        if (elementCount === 0 && !snapshot.challenge) {
          if (consentKey !== this._emptyRetryUrl) {
            this._emptyRetryUrl = consentKey;
            this._emptyRetries = 0;
            this._emptyVisionPlanned = false;
            this._emptyAskedUser = false;
            this._emptyUndoTried = false;
          }
          if (this._emptyRetries < 4) {
            this._emptyRetries += 1;
            this._debug('empty_snapshot_retry', {
              attempt: this._emptyRetries,
              url: String(consentKey).slice(0, 120),
            });
            this._setProgress(
              this._emptyRetries,
              4,
              'Navi attend que la page affiche ses boutons…'
            );
            this._setStatus(
              'running',
              progressAttemptMessage(
                this._emptyRetries,
                4,
                'Navi attend que la page affiche ses boutons…'
              )
            );
            await sleep(SETTLE_MS * 2);
            continue;
          }
          // OUR OWN DECLUTTER IS A SUSPECT BEFORE THE SITE IS.
          //
          // `buildClutterOnlyScript` runs on arrival and hides the built-in
          // clutter list. When that list matches a container holding the page,
          // the WebView goes white — and every snapshot after it is empty, which
          // is indistinguishable from a site that never rendered. On the
          // fnac.com run the log reads `page_ack {"hidden":4}` and then four
          // empty snapshots. Undoing it costs one injection and rules out the
          // one cause we are responsible for.
          if (!this._emptyUndoTried) {
            this._emptyUndoTried = true;
            try {
              const {
                clearAdaptationJs,
              } = require('@/components/webview/naviAdaptationScripts');
              this.inject?.(clearAdaptationJs());
              this._debug('empty_snapshot_undo_clutter', { url: pageUrl.slice(0, 120) });
              await sleep(SETTLE_MS);
              continue;
            } catch (err) {
              this._debug('empty_snapshot_undo_failed', {
                error: String(err?.message || err).slice(0, 80),
              });
            }
          }

          if (!this._emptyVisionPlanned) {
            this._emptyVisionPlanned = true;
            this._forceVisionNextPlan = true;
            this._debug('empty_snapshot_force_vision', {
              retries: this._emptyRetries,
            });
          } else {
            // RETRIED, UNDONE, LOOKED AT — AND STILL NOTHING.
            //
            // Planning against a page with no elements produces a ref the device
            // cannot find, which is the `ref_not_found` in that same log. The
            // loop then waited in silence until the user pressed Stop, and an
            // agent waiting silently is indistinguishable from one that crashed.
            this._debug('empty_snapshot_dead_end', {
              retries: this._emptyRetries,
              url: pageUrl.slice(0, 120),
            });
            this._setStatus(
              'stuck',
              'Cette page ne s’affiche pas — voulez-vous que je réessaie ?'
            );
            break;
          }
        }

        const wall = detectChallenge(snapshot);
        if (wall) {
          this._debug('challenge', { kind: wall.kind, elements: (snapshot.elements || []).length });
          // Park with a real await so the dock opens an answer field and voice
          // auto-listen can fire — `_setStatus('awaiting_user')` alone leaves
          // `awaitingUser` false because no resolver is set.
          const answer = await this._awaitUserInput(wall.message);
          if (answer == null) break;
          unchangedStreak = 0;
          continue;
        }

        // WHICH VALUE GOES IN WHICH BOX, worked out once per snapshot and used
        // three times: as guidance to the planner, as the `wrong_field` check on
        // whatever it proposes, and as the list of questions worth asking.
        const binding = bindFields({
          elements: snapshot.elements || [],
          parameters: this._task?.parameters || {},
        });

        // THE QUESTIONS WORTH ASKING, ASKED ONCE AND UP FRONT.
        //
        // In the failing run the agent asked three questions, all of them late
        // and none of them answerable. Required fields nobody supplied a value
        // for are knowable from the first snapshot, and asking for them together
        // beats discovering them one blocked action at a time.
        //
        // DELIBERATELY CONSERVATIVE. Only when something ALSO bound — that is
        // the evidence we are looking at the task's own form rather than a
        // newsletter box on a results page — and only on the first step. A
        // spurious question here is worse than the blocked action it replaces,
        // because the user cannot tell it is spurious.
        if (
          !this._askedForMissingFields &&
          // "Before anything has been done to the page" — a recovery re-plan
          // has not touched the form, so it must not close this window.
          this._goalSteps === 0 &&
          binding.missing.length > 0 &&
          binding.bound.length > 0
        ) {
          this._askedForMissingFields = true;
          const names = binding.missing
            .map((field) => field.label)
            .filter(Boolean)
            .slice(0, 4);
          if (names.length > 0) {
            this._debug('missing_fields', { count: names.length });
            const answer = await this._askUser(
              names.length === 1
                ? `Il me manque « ${names[0]} ». Que faut-il mettre ?`
                : `Il me manque ${names.length} informations : ${names
                    .map((name) => `« ${name} »`)
                    .join(', ')}. Pouvez-vous me les donner ?`
            );
            if (answer == null) break;
            unchangedStreak = 0;
            continue;
          }
        }

        const fingerprint = pageFingerprint(snapshot);
        if (fingerprint && fingerprint === lastFingerprint) {
          unchangedStreak += 1;
          if (unchangedStreak >= NO_PROGRESS_LIMIT) {
            this._debug('stuck', {
              steps: this._steps,
              streak: unchangedStreak,
              fp: fingerprintShort(fingerprint),
              offeredRetry: this._stuckOfferedRetry,
            });
            // Offer one retry instead of a dead-end handoff when budget remains.
            if (!this._stuckOfferedRetry && this._goalSteps < this.stepBudget - 1) {
              this._stuckOfferedRetry = true;
              this._telemetry('user_manual_intervention', { reason: 'stuck' });
              const answer = await this._askUser(
                stallAskMessage({ reason: 'stuck' })
              );
              if (answer == null) break;
              const low = String(answer).toLowerCase();
              const wantsRetry = /reessai|réessai|reessayer|réessayer|oui|yes|encore|continue/.test(
                low
              );
              if (!wantsRetry) {
                this._setStatus(
                  'stuck',
                  'Navi n’avance plus. La page est à vous — Continuer moi-même ou dites réessayer.'
                );
                break;
              }
              if (this._metrics) {
                this._metrics.loopManualResolved += 1;
                this._metrics.userRetries += 1;
              }
              unchangedStreak = 0;
              lastFingerprint = '';
              continue;
            }
            this._setStatus(
              'stuck',
              'Navi n’avance plus. La page est à vous — vous pouvez continuer à la main.'
            );
            break;
          }
        } else {
          unchangedStreak = 0;
          lastFingerprint = fingerprint;
        }

        this._setStatus(
          'running',
          this._lastMessage ||
            (this._task?.parameters?.query
              ? `Navi cherche « ${this._task.parameters.query} »…`
              : 'Navi regarde la page…')
        );

        // Local shopping steps (search query / tri moins cher) before a slow
        // planner round-trip — fixes Boulanger "où cliquer ?" and filter stalls.
        const heuristic = suggestShoppingAction({
          elements: snapshot.elements || [],
          parameters: {
            ...(this._task?.parameters || {}),
            ...(this._activeBrandFilter
              ? {
                  marque: this._task?.parameters?.marque || this._activeBrandFilter,
                  brand: this._task?.parameters?.brand || this._activeBrandFilter,
                }
              : {}),
          },
          userInput: this._pendingUserInput || this._task?.userGoal || null,
          history: this._history,
          steps: this._steps,
          queryTyped: !!this._shoppingQueryTyped,
          searchSubmitted: !!this._shoppingSearchSubmitted,
          bindings: binding.bound || [],
          taskDescription: this._task?.taskDescription || null,
          disabled: !!this._shoppingHeuristicDisabled,
          pageUrl: snapshot?.url || '',
          targetSite: this._task?.targetSite || null,
          // Covered refs already failed hit-testing on this URL — do not
          // re-propose them from the heuristic (that caused Boulanger sort stalls).
          avoidRefs: [...(this._coveredRefs || [])],
        });
        if (
          !heuristic &&
          (this._task?.parameters?.marque ||
            this._task?.parameters?.brand ||
            this._activeBrandFilter ||
            detectBrandFilterIntent(
              this._pendingUserInput || this._task?.userGoal || ''
            ))
        ) {
          const els = snapshot.elements || [];
          this._debug('shopping_heuristic_brand_miss', {
            marque:
              this._task?.parameters?.marque || this._activeBrandFilter || null,
            panelOpen: isFilterPanelOpen(els),
            hasFiltrer: !!els.find(
              (el) =>
                el &&
                el.ref != null &&
                /\bfiltr(er|e)?\b/i.test(
                  `${el.label || ''} ${el.id || ''} ${el.className || ''}`
                )
            ),
            filtrerRef:
              els.find(
                (el) =>
                  el &&
                  (String(el.id || '').toLowerCase() === 'filterbtn' ||
                    /^\s*filtr(er|e)?\s*$/i.test(String(el.label || '')))
              )?.ref || null,
            hasMarqueSummary: !!els.find(
              (el) =>
                el &&
                String(el.tag || '').toLowerCase() === 'summary' &&
                /^\s*marque\s*$/i.test(String(el.label || ''))
            ),
            bekoLikeRef:
              els.find((el) => {
                if (!el || el.ref == null) return false;
                const t = normalizeText(
                  `${el.label || ''} ${el.name || ''}`
                );
                const want = normalizeText(
                  this._activeBrandFilter ||
                    this._task?.parameters?.marque ||
                    ''
                );
                return want && t.includes(want);
              })?.ref || null,
            elementCount: els.length,
            disabled: !!this._shoppingHeuristicDisabled,
          });
        }
        let plan;
        if (heuristic) {
          if (this._metrics) this._metrics.heuristicAttempts += 1;
          this._debug('shopping_heuristic', {
            type: heuristic.type,
            ref: heuristic.ref || null,
            why: heuristic.why || null,
          });
          this._pendingUserInput = null;
          plan = { refused: false, action: heuristic };
        } else {
          // Give Agent 6 a bounded moment before the first plan. Returns
          // immediately once settled, so later steps pay nothing.
          await this._settleAnalysis();
          if (this._stopped) break;

          // Blind text-only plan failed to progress: one vision retry.
          const textOnlyProviders = new Set(['groq', 'ollama', 'nvidia']);
          if (
            repeatStreak > 0 &&
            textOnlyProviders.has(this._lastPlanProvider) &&
            this._forceVisionRetryCount < 1
          ) {
            this._forceVisionNextPlan = true;
            this._forceScreenshotPlan = true;
            this._forceVisionRetryCount += 1;
            telemetryTrack('force_vision_retry', {
              previousProvider: this._lastPlanProvider,
              reason: 'repeat_after_text_plan',
            });
          }

          try {
            this._runner.enterPlan();
            this._logStep('plan', { url: snapshot?.url || null });
            const userProfile = await getPlannerProfileSummary();
            const worldModel = this._worldModel.serialize();
            // Cap world-model elements for the wire; planner already has page.elements.
            const wmForWire = {
              ...worldModel,
              elements: (worldModel.elements || []).slice(0, 40).map((el) => ({
                ref: el.ref,
                fingerprint: el.fingerprint,
                tag: el.tag,
                label: el.label,
                filled: el.filled,
                form_group: el.form_group,
                inViewport: el.inViewport,
              })),
            };
            const adaptState = adaptationStateForPlan();
            plan = await naviRequest('/api/v1/browser/plan', {
              method: 'POST',
              body: {
                // `_agent5Output` is the classification as it arrived and never
                // changes. `subGoals` DOES — the device marks steps done from
                // what actually happened on the page — so the live list is
                // spread over the top. Sending the raw object alone would tell
                // the planner, on every call, that nothing had been achieved
                // yet, and it would re-plan step 1 forever. That is the same
                // class of bug as the history shape that caused the fourteen
                // -step mytek run.
                //
                // ALWAYS the device's list, including when it is EMPTY. A
                // follow-up instruction clears it (`_resume`), and falling back
                // to `_agent5Output.sub_goals` there would hand the planner the
                // previous instruction's steps with every `done` flag reset —
                // telling it to redo work the user already watched happen.
                // Live device parameters (marque follow-ups, cleared sort, etc.)
                // must win over the frozen Agent 5 snapshot — otherwise the
                // planner keeps the old `sort` and never sees `marque`.
                task: {
                  ...this._agent5Output,
                  parameters:
                    this._task?.parameters || this._agent5Output?.parameters || {},
                  user_goal:
                    this._task?.userGoal || this._agent5Output?.user_goal || '',
                  sub_goals: this._task?.subGoals || [],
                },
                page: {
                  url: snapshot.url || '',
                  title: snapshot.title || '',
                  scrollY: snapshot.scrollY || 0,
                  scrollHeight: snapshot.scrollHeight || 0,
                  viewportHeight: snapshot.viewportHeight || 0,
                  elements: capElementsForPlan(snapshot.elements || []),
                },
                history: this._history,
                analysis: this._analysis,
                field_bindings: binding.bound.map(({ key, ref, label }) => ({
                  key: String(key || '').slice(0, 80),
                  ref: String(ref || '').slice(0, 80),
                  label: String(label || '').slice(0, 200),
                })),
                user_input: this._pendingUserInput,
                screenshot: await this._screenshotIfAmbiguous(snapshot, repeatStreak),
                conversation: this._conversationTurns || [],
                force_crawl_hints: !!this._forceCrawlHints,
                force_screenshot: !!this._forceScreenshotPlan,
                avoid_refs: [...(this._coveredRefs || [])].slice(0, 40),
                world_model: wmForWire,
                user_profile: userProfile,
                adaptation_active: adaptState.adaptation_active,
                hidden_selectors: adaptState.hidden_selectors,
              },
              maxRetries: 1,
              timeoutMs: naviConfig.planTimeoutMs || 45000,
            });
            const forceShot = this._forceScreenshotPlan;
            this._forceScreenshotPlan = false;
            this._pendingUserInput = null;
            this._forceCrawlHints = false;
            const actionProvider = plan?.action?.provider || null;
            if (actionProvider) this._lastPlanProvider = actionProvider;
            if (this._metrics && actionProvider) {
              this._metrics.lastPlanProvider = actionProvider;
              if (forceShot) {
                this._metrics.forceVisionRetries =
                  (this._metrics.forceVisionRetries || 0) + 1;
              }
            }
            telemetryTrack('plan_provider', {
              provider: actionProvider,
              force_screenshot: !!forceShot,
              force_vision_retry: !!forceShot,
            });
          } catch (error) {
            const isTimeout =
              error?.message?.includes('Timeout') || error?.message === 'Timeout';
            const status = error?.status || null;
            const isTransientServer =
              status === 502 || status === 503 || status === 504;
            this._debug('plan_error', {
              timeout: isTimeout,
              retryable: !!error?.retryable,
              status,
              alreadyRetried: this._planTransientRetried,
              message: String(error?.message || '').slice(0, 280),
            });
            // Silent retry once — asking "Réessayer ?" mid-shop is unfriendly
            // when the user already stated the goal.
            if ((isTimeout || isTransientServer) && !this._planTransientRetried) {
              this._planTransientRetried = true;
              this._setStatus(
                'running',
                isTimeout
                  ? 'Navi réessaie (la planification a été lente)…'
                  : 'Navi réessaie (le serveur a eu un souci)…'
              );
              await sleep(isTimeout ? 800 : 1500);
              unchangedStreak = 0;
              continue;
            }
            this._setStatus('error', planFailureMessage(error));
            break;
          }
        }

        if (this._stopped) break;

        if (plan?.refused) {
          this._debug('plan_refused', { reason: plan.reason || null });
          this._setStatus('refused', plan.message || 'Cette tâche ne peut pas continuer.');
          break;
        }

        let action = plan?.action;
        if (!action) {
          this._setStatus('error', 'Navi n’a reçu aucune action à faire.');
          break;
        }

        // Planner often confuses « Filtrer par Prix croissant » with sort.
        // When the current sub-goal is sort, reject that mis-click and re-plan.
        if (
          action.type === 'click' &&
          action.ref &&
          /sort/i.test(String(this._currentSubGoal || ''))
        ) {
          const target = (snapshot.elements || []).find(
            (el) => String(el?.ref) === String(action.ref)
          );
          const label = [target?.label, target?.name, target?.ariaLabel, action.why]
            .filter(Boolean)
            .join(' ');
          if (/\bfiltr/i.test(label) && /\bprix/i.test(label)) {
            this._debug('reject_filtrer_as_sort', {
              ref: action.ref,
              why: String(action.why || '').slice(0, 80),
            });
            this._recordStep(action, { ok: false, error: 'wrong_control' }, {
              blocked: 'filtrer_not_sort',
            });
            this._coveredRefs = this._coveredRefs || new Set();
            this._coveredRefs.add(String(action.ref));
            this._chargeStep('recovery');
            this._forceVisionNextPlan = true;
            unchangedStreak = 0;
            continue;
          }
        }

        this._runner.actionPlanned(action);
        this._debug('plan', {
          steps: this._steps,
          streak: unchangedStreak,
          fp: fingerprintShort(fingerprint),
          type: action.type || null,
          ref: action.ref || null,
          why: action.why ? String(action.why).slice(0, 120) : null,
          hasText: action.text != null && String(action.text).length > 0,
          hasValue: action.value != null && String(action.value).length > 0,
          elements: (snapshot.elements || []).length,
        });

        // An outage wearing a plan's clothes. `browser_planner` used to return
        // `{"type":"ask","why":"SDKError"}` on any exception, so a model failure
        // arrived as a 200 the transport retry could not recognise — and became
        // a question the user had no way to answer. Handled before the guard,
        // which has no verdict for a non-action.
        if (action.type === 'error') {
          this._logStep('error', { action, url: snapshot?.url || null });
          this._debug('plan_error_body', {
            reason: action.reason || null,
            retryable: !!action.retryable,
            why: action.why ? String(action.why).slice(0, 160) : null,
          });

          // Rate limit: wait and retry silently — never spend ask budget on a throttle.
          if (action.reason === 'planner_rate_limited') {
            const attempt = this._rateLimitRetries || 0;
            if (attempt < 2) {
              this._rateLimitRetries = attempt + 1;
              const waitMs = attempt === 0 ? 2000 : 5000;
              this._debug('rate_limit_backoff', { attempt: attempt + 1, waitMs });
              this._setStatus(
                'running',
                'Navi attend un instant (le service est occupé)…'
              );
              await sleep(waitMs);
              unchangedStreak = 0;
              continue;
            }
            this._setStatus(
              'error',
              action.message ||
                'Le planificateur est trop sollicité pour le moment. Réessayez dans un instant.'
            );
            break;
          }

          if (action.retryable && !this._planTransientRetried) {
            this._planTransientRetried = true;
            this._setStatus(
              'running',
              action.message || 'Navi réessaie de préparer l’étape suivante…'
            );
            await sleep(1500);
            unchangedStreak = 0;
            continue;
          }
          this._setStatus(
            'error',
            action.message ||
              'Navi n’a pas pu préparer l’étape suivante. Vous pouvez continuer à la main.'
          );
          break;
        }

        // Stale "où cliquer ?" plans: never park the user — wait and re-snapshot.
        if (
          action.type === 'ask' &&
          /page a changé|où cliquer|ou cliquer/i.test(String(action.question || ''))
        ) {
          this._debug('ask_suppressed_stale_ref', {
            question: String(action.question || '').slice(0, 80),
          });
          this._setStatus('running', 'Navi regarde à nouveau la page…');
          await sleep(SETTLE_MS);
          unchangedStreak = 0;
          continue;
        }

        // Covered refs BEFORE repeat detection. Otherwise the planner re-proposes
        // a blacklisted ref, trackRepeat fires repeat_stall, and we never reach
        // the avoid_covered skip that would have re-planned cleanly.
        if (
          action.ref &&
          this._coveredRefs?.has(String(action.ref)) &&
          (action.type === 'click' ||
            action.type === 'type' ||
            action.type === 'submit' ||
            action.type === 'select' ||
            action.type === 'openAndPick' ||
            action.type === 'scrollTo')
        ) {
          this._debug('avoid_covered_ref', { ref: action.ref, type: action.type, phase: 'pre_repeat' });
          this._recordStep(action, { ok: false, error: 'stale_ref' }, {
            blocked: 'covered_ref',
          });
          this._chargeStep('recovery');
          this._forceVisionNextPlan = true;
          // Do not count toward repeat streak — the action was never executed.
          continue;
        }

        // REPEATING YOURSELF IS A STALL, even when every call succeeds.
        //
        // Checked before the guard so a loop is caught whatever the verdict would
        // have been, and before the action is performed so the fourteenth
        // identical keystroke is never sent.
        const repeat = trackRepeat(action, {
          lastKey: lastActionKey,
          repeats: repeatStreak,
          limit: REPEAT_ACTION_LIMIT,
        });
        lastActionKey = repeat.key;
        repeatStreak = repeat.repeats;

        if (repeatStreak > 0) {
          this._debug('repeat', {
            steps: this._steps,
            repeats: repeatStreak,
            type: action.type || null,
            ref: action.ref || null,
            fp: fingerprintShort(fingerprint),
          });
        }

        if (repeat.isStall) {
          // Recorded so the planner is TOLD it is repeating. Without this a
          // resumed run reads a history of successes and proposes it again.
          this._recordStep(action, { ok: false }, { blocked: 'repeated_action' });
          this._telemetry('loop_detected', {
            action: actionKey(action),
            repeat_count: repeatStreak,
          });
          this._telemetry('user_manual_intervention', { reason: 'repeat_stall' });
          const fieldLabel =
            (binding.bound || []).find((b) => b.key === 'query' || b.key === 'produit')
              ?.label || null;
          const lastHist = this._history[this._history.length - 1];
          const stallReason =
            lastHist?.error === 'covered' || lastHist?.blocked === 'covered_ref'
              ? 'covered'
              : 'repeat';
          const answer = await this._askUser(
            stallAskMessage({
              reason: stallReason,
              fieldLabel,
              lastActionType: lastHist?.type || action?.type || null,
            })
          );
          if (answer == null) break;
          if (this._metrics) {
            this._metrics.loopManualResolved += 1;
            this._metrics.userRetries += 1;
          }
          repeatStreak = 0;
          lastActionKey = '';
          unchangedStreak = 0;
          continue;
        }

        action = this._coerceSearchAction(action);

        let guardElements = snapshot.elements || [];
        if (action.type === 'type' || action.type === 'click' || action.type === 'select') {
          const fresh = await this._snapshotWhenReady('elements', { quiet: true });
          if (fresh?.elements?.length) guardElements = fresh.elements;
        }

        const guard = checkAction(action, {
          elements: guardElements,
          task: this._task,
          bindings: binding.bound,
          currentSubGoal: this._currentSubGoal,
        });
        this._logStep('guard', {
          action,
          result: { ok: guard.verdict === 'allow', error: guard.reason || null },
          url: snapshot?.url || null,
        });

        this._debug('guard', {
          verdict: guard.verdict,
          reason: guard.reason || null,
          type: action.type || null,
          ref: action.ref || null,
        });

        if (guard.verdict === 'stop') {
          // Success: arrived at the irreversible step. Hand over.
          if (action.ref) this.inject?.(highlightJs(action.ref, this.highlightColor));
          this._setStatus('awaiting_user', guard.message);
          break;
        }

        if (guard.verdict === 'block') {
          // The value was right and the box was wrong. Recoverable without
          // troubling the user: record it so the planner is told, and re-plan
          // with the binding in front of it. Only after that fails twice does
          // the repeat detector escalate.
          if (guard.reason === 'wrong_field' || guard.reason === 'empty_value') {
            this._recordStep(action, { ok: false }, { blocked: guard.reason });

            if (guard.reason === 'wrong_field') {
              const text =
                action.type === 'type'
                  ? action.text
                  : action.type === 'select' || action.type === 'openAndPick'
                    ? action.value
                    : null;
              const boundRef = boundRefForValue(binding.bound || [], text);
              const fromHeuristic = action.source === 'shopping_heuristic';

              if (fromHeuristic) {
                this._telemetry('heuristic_wrong_field', {
                  field_ref: action.ref || null,
                  bound_ref: boundRef,
                });
                if (this._metrics) this._metrics.heuristicWrongField += 1;
                learningRecordFailure(this._task?.targetSite, this._task?.taskDescription, {
                  field_ref: action.ref,
                  bound_ref: boundRef,
                });
              }

              // One redirect to the bound field — then disable heuristic.
              if (
                fromHeuristic &&
                boundRef &&
                String(boundRef) !== String(action.ref) &&
                !this._wrongFieldRedirected
              ) {
                this._wrongFieldRedirected = true;
                this._disableShoppingHeuristic('wrong_field');
                action = { ...action, ref: String(boundRef) };
                this._setProgress(1, 2, 'Navi corrige le champ…');
                this._setStatus(
                  'running',
                  progressAttemptMessage(1, 2, 'Navi corrige le champ…')
                );
                if (action.ref) this.inject?.(highlightJs(action.ref, this.highlightColor));
                // Re-check guard with the corrected ref.
                const again = checkAction(action, {
                  elements: snapshot.elements || [],
                  task: this._task,
                  bindings: binding.bound,
                  currentSubGoal: this._currentSubGoal,
                });
                if (again.verdict === 'allow') {
                  if (this._metrics) this._metrics.loopAutoResolved += 1;
                  // Fall through: skip the block continue by jumping to perform.
                  // Re-assign guard path — use a labeled continue pattern via
                  // performing inline then continue loop.
                  this._currentActionType = action.type || null;
                  this._currentAction = narrateAction(
                    action,
                    snapshot.elements || [],
                    this._currentSubGoal
                  );
                  const result = await this._performAction(action);
                  this._recordStep(action, result);
                  // The corrected field is the action the user asked for, on the
                  // ref the bindings say is right — goal work either way.
                  this._chargeStep('goal');
                  if (result?.ok) {
                    noteFirstOk(this._metrics);
                    if (action.source === 'shopping_heuristic' && this._metrics) {
                      this._metrics.heuristicSuccesses += 1;
                    }
                  }
                  unchangedStreak = 0;
                  this._clearProgress();
                  continue;
                }
                this._telemetry('heuristic_disabled', { reason: 'redirect_failed' });
              } else if (fromHeuristic) {
                this._disableShoppingHeuristic('wrong_field');
                if (this._metrics) this._metrics.loopAutoResolved += 1;
              }

              this._setStatus(
                'running',
                'Navi choisit le bon champ…'
              );
              continue;
            }

            this._setStatus('running', guard.message);
            continue;
          }

          if (guard.reason === 'stale_ref' || guard.reason === 'value_not_in_parameters') {
            // Recoverable: re-snapshot / ask rather than abort the whole run.
            this._recordStep(action, { ok: false }, { blocked: guard.reason });

            if (guard.reason === 'value_not_in_parameters') {
              const query = String(this._task?.parameters?.query || '').trim();
              if (query && action.type === 'type') {
                this._task.allowedValues.add(normalizeText(query));
                unchangedStreak = 0;
                continue;
              }
              const field = labelForAction(action, snapshot);
              const answer = await this._askUser(
                field
                  ? `Il me manque une information : que faut-il mettre dans « ${field} » ?`
                  : 'Il me manque une information pour remplir ce champ. Que faut-il y mettre ?'
              );
              if (answer == null) break;
              unchangedStreak = 0;
              continue;
            }

            this._setStatus('running', guard.message);
            continue;
          }
          this._setStatus('blocked', guard.message);
          break;
        }

        if (action.type === 'done') {
          this._setStatus('done', action.why || 'Navi a terminé sa part.');
          break;
        }

        if (action.type === 'ask') {
          // THE DEAD END THAT USED TO BE HERE. The planner's question was set as
          // a status string and the loop broke — the user read a question with
          // no way to answer it, and the only button was "continuer moi-même".
          const answer = await this._askUser(
            action.question || action.why || 'Que voulez-vous que je fasse ?'
          );
          if (answer == null) break;

          // THE NO-PROGRESS DETECTOR MUST NOT COUNT A CONVERSATION.
          //
          // It fingerprints the page and calls three identical snapshots a
          // stall. A question does not change the page, so three answered
          // questions in a row — a user cooperating perfectly — would trip
          // "Navi n'avance plus" and hand back a page they were in the middle
          // of using. The user speaking IS progress; the streak starts again.
          unchangedStreak = 0;
          continue;
        }

        if (action.type === 'navigate') {
          const current = this.getCurrentUrl?.() || '';
          // Already on this host+path: reloading loops Wikipedia / search
          // result pages forever and always looked like "progress".
          if (urlsMatch(current, action.url)) {
            this._debug('navigate_same_url', {
              url: String(action.url || '').slice(0, 120),
            });
            this._recordStep(action, {
              ok: true,
              changed: false,
              detail: 'same_url',
            });
            // `changed: false` — the planner asked to navigate somewhere we
            // already are. Nothing moved, so this is recovery, not goal work;
            // charging it to the goal budget spent the user's allowance on a
            // no-op. Same reasoning as `silent_action` below.
            this._chargeStep('recovery');
            this._consecutiveWaits = 0;
            // Not progress — leave unchangedStreak so fingerprint stall can fire.
            this._setStatus(
              'running',
              action.why || 'Déjà sur cette page — Navi continue autrement…'
            );
            continue;
          }

          this.navigate?.(action.url);
          this._recordStep(action, { ok: true, changed: true });
          this._chargeStep('goal');
          this._consecutiveWaits = 0;
          this._scrollRecoveryCount = 0;
          // Navigation is progress even before the next snapshot proves it.
          unchangedStreak = 0;
          // SAY IT BEFORE THE PAGE JUMPS.
          //
          // Searching by URL skips the part the user could follow — Navi typing
          // into the box — and lands them on results with no visible cause. For
          // someone who needs this app, an unexplained jump is disorienting in
          // exactly the way the product exists to avoid. The term is named
          // because it is the one thing they can check we got right.
          const query = this._task?.parameters?.query;
          const jumpedToResults =
            looksLikeSearchUrl(action.url) || looksLikeResultsUrl(action.url);
          if (jumpedToResults) {
            this._shoppingSearchSubmitted = true;
            this._markSearchSubGoalDone(action.url);
          }
          this._setStatus(
            'running',
            jumpedToResults && query
              ? `Je vais directement aux résultats pour « ${query} ».`
              : action.why || `Navigation vers ${action.url}`
          );
          await sleep(SETTLE_MS * 2);
          // Force Agent 6 refresh on the next snapshot for the new URL.
          this._analysis = null;
          this._analysisUrl = null;
          this._analysisPromise = this._fetchAnalysis();

          // A SEARCH TEMPLATE CAN GO STALE, AND A SITE WILL NOT WARN US.
          //
          // These URLs are a table checked by hand plus a Firecrawl-derived
          // guess. A site that changes its search route leaves us navigating to
          // a 404 — and the agent would then plan against an error page as
          // though it were results. One look at what actually loaded costs a
          // snapshot we were about to take anyway.
          if (jumpedToResults) {
            const landed = await this._snapshotWhenReady('elements', { quiet: true });
            const emptyish = !landed || landed.error || !(landed.elements || []).length;
            if (emptyish) {
              this._debug('search_url_dead_end', {
                url: String(action.url || '').slice(0, 120),
              });
              // Back to the site itself, and let the planner use the search box
              // the way it always has. Better a slower path that works than a
              // fast one that lands nowhere.
              //
              // Nothing needs to remember this: the planner stops offering the
              // shortcut on its own once a successful `navigate` is in the
              // history (`_search_already_ran`), so the retry takes the box.
              this.navigate?.(
                this._task?.targetSite?.startsWith('http')
                  ? this._task.targetSite
                  : `https://${this._task?.targetSite || ''}`
              );
              this._setStatus(
                'running',
                'Cette page de résultats ne s’ouvre pas — je passe par la recherche du site.'
              );
              await sleep(SETTLE_MS * 2);
            }
          }
          continue;
        }

        if (action.type === 'wait') {
          const detail = String(action.detail || action.why || '');
          const unknownRef = /ref inconnu|ref_not_found|inconnu/i.test(detail);
          if (unknownRef && (await this._tryScrollRecovery('wait_unknown_ref'))) {
            this._recordStep(action, { ok: true, changed: false });
            this._setStatus(
              'running',
              actionStatusMessage(action.why || 'Navi cherche plus bas sur la page…')
            );
            unchangedStreak = 0;
            continue;
          }
          // After empty retries + forced vision, a wait means the page is still
          // unreadable — ask clearly about cookies/retry, not "script silence".
          if (
            elementCount === 0 &&
            this._emptyVisionPlanned &&
            !this._emptyAskedUser
          ) {
            this._emptyAskedUser = true;
            this._recordStep(action, { ok: true, changed: false });
            this._telemetry('user_manual_intervention', { reason: 'empty_page_ask' });
            const answer = await this._askUser(
              stallAskMessage({ reason: 'empty_page' })
            );
            if (answer == null) break;
            if (this._metrics) this._metrics.userRetries += 1;
            this._emptyRetries = 0;
            this._emptyVisionPlanned = false;
            unchangedStreak = 0;
            continue;
          }
          this._consecutiveWaits += 1;
          if (this._consecutiveWaits >= MAX_CONSECUTIVE_WAITS) {
            this._consecutiveWaits = 0;
            const answer = await this._askUser(
              'Je ne trouve pas le bon champ. Que dois-je remplir ?'
            );
            if (answer == null) break;
            this._authorizeUserValue(answer);
            unchangedStreak = 0;
            continue;
          }
          // Used when the planner's ref was stale — re-snapshot next loop.
          this._recordStep(action, { ok: true, changed: false });
          this._setStatus(
            'running',
            actionStatusMessage(action.why || 'Navi attend que la page se stabilise…')
          );
          await sleep(SETTLE_MS * 2);
          unchangedStreak = 0;
          continue;
        }

        this._consecutiveWaits = 0;

        // Never re-execute a ref that already failed with `covered` on this URL.
        // The planner may still propose it; skip without clicking and re-plan.
        if (
          action.ref &&
          this._coveredRefs?.has(String(action.ref)) &&
          (action.type === 'click' ||
            action.type === 'type' ||
            action.type === 'submit' ||
            action.type === 'select' ||
            action.type === 'openAndPick' ||
            action.type === 'scrollTo')
        ) {
          this._debug('avoid_covered_ref', { ref: action.ref, type: action.type });
          this._recordStep(action, { ok: false, error: 'stale_ref' }, {
            blocked: 'covered_ref',
          });
          this._chargeStep('recovery');
          this._forceVisionNextPlan = true;
          continue;
        }

        this._currentActionType = action.type || null;
        this._currentAction = narrateAction(
          action,
          snapshot.elements || [],
          this._currentSubGoal
        );
        this._setStatus('running', this._currentAction);
        // How likely is this to work? Logged, and used to decide a recovery —
        // NEVER to stop and ask permission. The semi-autonomous contract is that
        // the user is not consulted between every click; a low score makes the
        // agent try something else, not interrogate them.
        const preEval = evaluateActionQuality(action, {
          snapshot,
          history: this._history,
        });
        if (preEval.quality !== 'high') {
          this._debug('action_quality', {
            score: Number(preEval.score.toFixed(2)),
            quality: preEval.quality,
            warnings: preEval.warnings,
            confidence: typeof action.confidence === 'number' ? action.confidence : null,
          });
        }

        const attemptKey = actionKey(action);
        const attemptCount = (this._actionAttempts.get(attemptKey) || 0) + 1;
        this._actionAttempts.set(attemptKey, attemptCount);

        // PMR narrator: describe the action before / as it runs (voice sessions only).
        try {
          const { default: naviNarrator } = require('./NaviNarrator');
          await naviNarrator.narrateAction(action);
        } catch {
          // Narrator must never block the agent loop.
        }

        this._runner.enterExecute(action);
        const result = await this._performAction(action);
        if (result?.ok) {
          this._runner.actionCompleted(action, {
            effect: result.effect || null,
            ok: true,
          });
        } else {
          this._runner.actionFailed(action, {
            effect: result?.effect || null,
            ok: false,
            error: result?.error || null,
          });
        }
        this._logStep('act', {
          action,
          result,
          url: snapshot?.url || null,
          durationMs: Date.now() - stepStartMs,
        });
        if (result?.ok && this._isSearchSubmitAction(action, snapshot)) {
          await sleep(SEARCH_SETTLE_MS);
        }
        if (result?.error === 'covered' && action.ref) {
          this._coveredRefs = this._coveredRefs || new Set();
          this._coveredRefs.add(String(action.ref));
        }
        this._recordStep(action, result, { snapshot });
        // NOT CHARGED HERE. Which counter this belongs to depends on whether
        // the page moved, and that is not known until `evaluateActionResult`
        // below. Charging up front is precisely the bug: a no-op was billed to
        // the goal budget and the recovery it triggered could not be afforded.
        this._clearProgress();

        if (result?.ok) {
          noteFirstOk(this._metrics);
          if (action.source === 'shopping_heuristic' && this._metrics) {
            this._metrics.heuristicSuccesses += 1;
          }
          if (
            this._shoppingHeuristicDisabled &&
            this._metrics &&
            !this._metrics.plannerTakeoverLogged &&
            action.source !== 'shopping_heuristic'
          ) {
            this._metrics.plannerTakeoverLogged = true;
            this._telemetry('planner_takeover_success', {
              after_heuristic_fail: true,
            });
          }
        }

        this._debug('act', {
          steps: this._steps,
          type: action.type || null,
          ref: action.ref || null,
          ok: !!result?.ok,
          error: result?.error || null,
          coveredBy: result?.coveredBy || null,
          coveredBySelector: result?.coveredBySelector || null,
          coveredByRef: result?.coveredByRef || null,
          coveredByText: result?.coveredByText
            ? String(result.coveredByText).slice(0, 60)
            : null,
          typedLength:
            typeof result?.typedLength === 'number' ? result.typedLength : null,
          domValueLength:
            typeof result?.domValueLength === 'number' ? result.domValueLength : null,
        });

        // DID IT ACHIEVE ANYTHING? `ok` only says the call ran. The answer needs
        // a fresh look at the page, which the next pass would take anyway — but
        // the comparison has to happen while the BEFORE snapshot is still in
        // hand, so it is taken here.
        let afterSnapshot = await this._snapshotWhenReady('elements', { quiet: true });
        let postEval = evaluateActionResult(action, result, snapshot, afterSnapshot);

        // ONE MORE LOOK, CHEAP INSURANCE AGAINST A SLOW PAGE. Real session:
        // three clicks in a row on youtube.com — a search submit, a result
        // link, a search submit again — each genuinely worked, each reported
        // `effect: "no_effect"` from the in-page executor because the site's
        // own response had not landed yet, and each paid for a `use_vision`
        // recovery that the very next step's routine observe would have
        // shown was unnecessary. `SECOND_LOOK_DELAY_MS` costs a couple of
        // seconds; the vision call it can skip costs a screenshot, an LLM
        // round trip, and a step off the recovery budget. Scoped narrowly —
        // only when the executor's OWN verdict was "nothing happened", never
        // for an actual failure (`covered`, `stale_ref`, …), where a second
        // look changes nothing and only delays a recovery that is genuinely
        // needed.
        if (postEval.recovery?.needsStrategy && result?.effect === 'no_effect') {
          await sleep(SECOND_LOOK_DELAY_MS);
          const secondLook = await this._snapshotWhenReady('elements', { quiet: true });
          const secondEval = evaluateActionResult(action, result, snapshot, secondLook);
          this._debug('second_look', {
            recovered: !secondEval.recovery?.needsStrategy,
            impact: secondEval.impact,
            url: secondLook?.url || null,
          });
          if (!secondEval.recovery?.needsStrategy) {
            afterSnapshot = secondLook;
            postEval = secondEval;
          }
        }

        if (postEval.recovery?.needsStrategy) {
          this._runner.verificationFailed(action, {
            impact: postEval.impact,
            effect: result?.effect || null,
          });
        } else {
          this._runner.verificationPassed(action, {
            impact: postEval.impact,
            effect: result?.effect || null,
          });
        }
        this._logStep('verify', {
          action,
          result,
          postEval,
          url: snapshot?.url || null,
          durationMs: Date.now() - stepStartMs,
        });

        // History is recorded before the after-snapshot exists. Patch `changed`
        // when the page clearly moved so the planner does not see "SANS EFFET"
        // on a successful YouTube-style SPA search.
        if (
          this._history.length &&
          postEval.impact !== 'none' &&
          postEval.impact !== 'minor'
        ) {
          const last = this._history[this._history.length - 1];
          if (last && last.type === action?.type && last.ref === action?.ref) {
            last.changed = true;
          }
        }

        if (postEval.impact === 'major' || postEval.impact === 'significant') {
          // Real movement. Forget the attempt history — a page that changed is a
          // new problem, and carrying counts across it would make the next
          // action look like a repeat of something that already worked.
          this._actionAttempts.clear();
        }

        // THE CHARGE, now that the outcome is known. An action needing a
        // recovery strategy achieved nothing for the goal by definition, so it
        // is billed to the reserve; anything else is goal work and retires any
        // outstanding recovery claim.
        const kind = chargeKind(postEval);
        this._chargeStep(kind);

        this._debug('charge', {
          kind,
          goalSteps: this._goalSteps,
          budget: this.stepBudget,
          recoverySteps: this._recoverySteps,
          reserve: RECOVERY_RESERVE,
        });

        this._updateGoalProgress(snapshot, afterSnapshot, postEval.changes?.resultCountChanged);

        // EVERY STEP THE USER ASKED FOR IS DONE.
        //
        // Checked here rather than left to the planner's `done`. The planner
        // gets one more round trip to notice, and on the run that prompted this
        // it did not notice at all — it saw a search box on a results page and
        // proposed a search. Stopping on the observation costs nothing and
        // cannot loop.
        if (allComplete(this._task?.subGoals)) {
          this._debug('goal_complete', {
            steps: this._goalSteps,
            subGoals: this._task.subGoals.length,
          });
          this._setStatus('done', 'Navi a terminé ce que vous avez demandé.');
          break;
        }

        if (postEval.recovery?.needsStrategy) {
          const targetEl = (snapshot.elements || []).find(
            (el) => String(el?.ref) === String(action?.ref)
          );
          const fingerprint =
            targetEl?.fingerprint ||
            this._worldModel.getElementByRef(action?.ref)?.fingerprint ||
            null;
          const recovery = this._recoveryManager.suggest(
            action,
            result,
            afterSnapshot || snapshot,
            {
              history: this._history,
              attemptCount,
              guardReason: guard.reason || null,
              targetHref: targetEl?.href || null,
              pageUrl: snapshot.url || pageUrl,
              fingerprint,
              coveredNavigateTried: !!this._coveredNavigateTried,
            }
          );

          if (recovery?.strategy) {
            this._runner.recoveryStarted(recovery.strategy);
          }
          this._logStep('recover', {
            action,
            result,
            postEval,
            url: snapshot?.url || null,
            durationMs: Date.now() - stepStartMs,
          });

          this._debug('recovery', {
            impact: postEval.impact,
            reason: postEval.recovery.reason,
            strategy: recovery?.strategy || null,
            attempt: attemptCount,
            escalated: !!recovery?.escalated,
          });

          // EVERY BRANCH HERE `continue`s. `_runLoop` is a while loop, so a
          // `return` would not re-plan — it would end the session, silently, on
          // what is supposed to be a recovery.
          if (recovery?.strategy === 'use_vision') {
            // The click worked and the page did not move: an overlay, or a
            // widget that ignores synthetic events. A picture can show that; a
            // longer element list cannot.
            this._forceVisionNextPlan = true;
            // If the last plan came from a text-only tier, also skip those
            // tiers on the retry so we do not get another blind plan.
            const textOnly = ['groq', 'ollama', 'nvidia'].includes(
              this._lastPlanProvider
            );
            if (textOnly && this._forceVisionRetryCount < 1) {
              this._forceScreenshotPlan = true;
              this._forceVisionRetryCount += 1;
              telemetryTrack('force_vision_retry', {
                previousProvider: this._lastPlanProvider,
                reason: 'use_vision_after_text_plan',
              });
            }
            unchangedStreak = 0;
            continue;
          }

          if (recovery?.strategy === 'clear_coverer' && recovery.ref) {
            // Accordion / details sitting on the real control — click the coverer
            // to collapse it, then re-plan (do not re-click the covered target yet).
            this._debug('recovery_clear_coverer', { ref: recovery.ref });
            const clearResult = await this._performAction({
              type: 'click',
              ref: String(recovery.ref),
              why: 'Fermer le panneau qui masque le contrôle',
              source: 'covered_recovery',
            });
            this._recordStep(
              {
                type: 'click',
                ref: String(recovery.ref),
                source: 'covered_recovery',
                why: 'Fermer le panneau qui masque le contrôle',
              },
              clearResult
            );
            // Coverer handled — allow retrying the target that was underneath.
            if (action?.ref) this._coveredRefs?.delete(String(action.ref));
            this._chargeStep('recovery');
            // Fresh attempt: do not inherit the pre-recovery repeat streak.
            repeatStreak = 0;
            lastActionKey = '';
            unchangedStreak = 0;
            await sleep(SETTLE_MS);
            continue;
          }

          if (recovery?.strategy === 'scroll_to_target' && recovery.ref) {
            this._debug('recovery_scroll_to_target', { ref: recovery.ref });
            const scrollResult = await this._performAction({
              type: 'scrollTo',
              ref: String(recovery.ref),
              source: 'covered_recovery',
            });
            this._recordStep(
              { type: 'scrollTo', ref: String(recovery.ref), source: 'covered_recovery' },
              scrollResult
            );
            if (action?.ref) this._coveredRefs?.delete(String(action.ref));
            this._chargeStep('recovery');
            // Scroll changed geometry — next click of the same ref is not a stall.
            repeatStreak = 0;
            lastActionKey = '';
            unchangedStreak = 0;
            await sleep(SETTLE_MS);
            continue;
          }

          if (recovery?.strategy === 'dismiss_overlay') {
            this._debug('recovery_dismiss_overlay', {
              coveredBy: result?.coveredBySelector || result?.coveredBy || null,
            });
            const consentResult = await this._performAction({ type: 'acceptConsent' });
            this._recordStep({ type: 'acceptConsent', source: 'covered_recovery' }, consentResult);
            this._chargeStep('recovery');
            unchangedStreak = 0;
            continue;
          }

          if (recovery?.strategy === 'navigate_href' && recovery.url) {
            this._coveredNavigateTried = true;
            this._debug('recovery_navigate_href', {
              url: String(recovery.url).slice(0, 120),
            });
            this.navigate?.(recovery.url);
            this._recordStep(
              { type: 'navigate', url: recovery.url, source: 'covered_recovery' },
              { ok: true, changed: true }
            );
            this._chargeStep('recovery');
            unchangedStreak = 0;
            this._analysis = null;
            this._analysisUrl = null;
            await sleep(SETTLE_MS * 2);
            continue;
          }

          if (recovery?.strategy === 'retry_with_wait') {
            await sleep(recovery.waitMs || SETTLE_MS);
            continue;
          }

          if (
            recovery?.strategy === 'ask_user_wrong_field' ||
            recovery?.strategy === 'ask_user_repeat' ||
            recovery?.strategy === 'ask_user_covered'
          ) {
            const answer = await this._askUser(
              recovery.question ||
                stallAskMessage({
                  reason: recovery.strategy === 'ask_user_covered' ? 'covered' : 'repeat',
                  lastActionType: action?.type || null,
                })
            );
            if (answer == null) break;
            this._actionAttempts.clear();
            unchangedStreak = 0;
            continue;
          }

          // 'stale_ref' and null both mean the same thing here: go round again.
          // Prefer a scroll recovery when the element was not found at all —
          // infinite-scroll lists often need one page-down before the next plan.
          if (
            recovery?.strategy === 'stale_ref' &&
            result?.error === 'ref_not_found' &&
            (await this._tryScrollRecovery('recovery_stale_ref'))
          ) {
            unchangedStreak = 0;
            continue;
          }
          // stale_ref / null: top of the loop re-snapshots.
          continue;
        }

        // "PROGRESS" USED TO MEAN "THE CALL RETURNED OK", WHICH A NO-OP SATISFIES.
        //
        // This was `if (result?.ok) { this._asksUsed = 0; unchangedStreak = 0; }`,
        // and it is why the mytek.tn run went fourteen steps. Re-typing the same
        // text into the same field returns ok every time, so both detectors were
        // reset on every step and neither could ever fire.
        //
        // The reset now requires the action to have been genuinely new. The
        // fingerprint is NOT part of that test: a successful type on a form
        // legitimately leaves URL and refs untouched, and demanding a page change
        // would call a working multi-field flow a stall. `repeatStreak` is what
        // distinguishes "filling in a form" from "filling in the same box again",
        // and it is the honest signal here.
        if (countsAsProgress(result, repeatStreak)) {
          this._asksUsed = 0;
          unchangedStreak = 0;
          this._scrollRecoveryCount = 0;
        }

        if (!result?.ok && result?.error === 'ref_not_found') {
          // THE REF DIED WHILE THE PLANNER WAS THINKING.
          //
          // `step_log` puts thirteen to thirty-four seconds between the plan
          // request and the action on fnac.com — that is the LLM round trip.
          // The site re-renders in that window, every `data-navi-ref` stamp goes
          // with it, and the element the planner chose from a list it was
          // correctly given no longer answers to that number.
          //
          // Scrolling was the only response, and it cannot help: the element is
          // not off-screen, its NAME changed. The world model keeps a
          // fingerprint per element for exactly this — tag, role, label, rough
          // position — and it was being computed and used only for logging.
          const revived = await this._reviveRef(action);
          if (revived) {
            this._debug('ref_revived', {
              from: action.ref,
              to: revived.ref,
              type: action.type,
            });
            const retry = await this._performAction({
              ...action,
              ref: revived.ref,
              expectedFingerprint: revived.fingerprint,
            });
            this._recordStep({ ...action, ref: revived.ref, source: 'ref_revived' }, retry);
            this._chargeStep('recovery');
            if (retry?.ok) {
              unchangedStreak = 0;
              await sleep(SETTLE_MS);
              continue;
            }
          }
          await this._tryScrollRecovery('act_ref_not_found');
          await sleep(SETTLE_MS);
          continue;
        }

        await sleep(SETTLE_MS);
      }

      // Goal steps only: a run that spent its reserve getting unstuck and then
      // finished has not hit the budget, and must not be reported as if it had.
      if (!this._stopped && hitBudget(this._accounting) && this._status === 'running') {
        this._setStatus(
          'budget',
          'Navi a fait le maximum d’étapes prévues. La suite vous revient.'
        );
      }
    } finally {
      this._looping = false;
      // A loop leaving through an exception must not strand a waiter — nothing
      // else would ever resolve it, and `continueWithUserInput` would keep
      // reporting 'resumed' into a promise with no loop behind it.
      this._resolveUserInput(null);
      this._pendingQuestion = null;
      this.inject?.(clearHighlightJs());
      this._releaseBusy?.();
      this._releaseBusy = null;
      if (this._status === 'running') {
        this._setStatus(this._stopped ? 'stopped' : 'done', this._lastMessage);
      }
      if (this._stopped) {
        this._runner.cancel(this._lastMessage);
      } else if (['done'].includes(this._status)) {
        this._runner.complete(this._lastMessage);
        this._logStep('done', { url: this._lastSnapshot?.url || null });
      } else if (['error', 'stuck', 'blocked', 'budget', 'refused'].includes(this._status)) {
        this._runner.fail(this._lastMessage);
        this._logStep('error', { url: this._lastSnapshot?.url || null });
      }
      setAgentRunning(false);
      this._debug('loop_end', {
        status: this._status,
        steps: this._steps,
        goalSteps: this._goalSteps,
        recoverySteps: this._recoverySteps,
        budget: this.stepBudget,
        runnerPhase: this._runner.phase,
      });
    }

    return {
      status: this._status,
      message: this._lastMessage,
      steps: this._steps,
      hadProgress: this.hadProgress,
      // WHAT THE RUN LEFT BEHIND, for the sentence the user actually reads.
      // `reportAgentOutcome` turns these into « J'ai trouvé "History of Rome".
      // Il restait à ouvrir le premier lien » instead of « Navi a fait le
      // maximum d'étapes prévues », which describes a counter rather than the
      // page in front of them.
      subGoals: this._task?.subGoals || null,
      // Agent 6's reading when there is one, otherwise the device's own ranked
      // links. In the boulanger run `/web/analyze` 502'd and then timed out, so
      // `goal_progress` was null for the whole session — reporting nothing
      // found is a property of the analyser being down, not of the page.
      goalProgress:
        this._analysis?.goal_progress ||
        (this._lastSnapshot
          ? {
              page_state: null,
              result_items: rankResults(this._lastSnapshot.elements || [], {
                query:
                  this._task?.parameters?.query ||
                  this._task?.parameters?.produit ||
                  this._task?.userGoal ||
                  '',
                limit: 5,
              }),
            }
          : null),
    };
  }
}

export { pageFingerprint, fingerprintShort };

export default NaviBrowserAgent;
