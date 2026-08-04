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
import { admitTask, admitUserValue, checkAction } from '@/services/calculations/agentGuards';
import { detectChallenge } from '@/services/calculations/challengeDetection';
import { bindFields } from '@/services/calculations/fieldBinding';
import {
  countsAsProgress,
  trackRepeat,
  REPEAT_ACTION_LIMIT,
} from '@/services/calculations/repeatDetection';
import { agentDebug } from '@/services/calculations/naviAgentDebug';
import {
  fingerprintShort,
  pageFingerprint,
} from '@/services/calculations/pageFingerprint';
import { waitForSnapshot } from '@/services/calculations/snapshotReadiness';
import { frenchTaskLabel } from '@/services/calculations/taskLabels';
import {
  ACTION_RESULT_CHANNEL,
  SNAPSHOT_CHANNEL,
  clearHighlightJs,
  highlightJs,
  performActionJs,
  requestSnapshotJs,
} from '@/components/webview/naviAgentScripts';

/** Hard ceiling for a session — `estimateStepBudget` picks a lower value per task. */
export const STEP_BUDGET = 16;
export const NO_PROGRESS_LIMIT = 3;
const SNAPSHOT_TIMEOUT_MS = 5000;
const ACTION_TIMEOUT_MS = 8000;
const SETTLE_MS = 700;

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
const ANALYSIS_WAIT_MS = 2500;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Snapshot failure copy that names the cause without sounding like the page is blank. */
function unreadPageMessage(snapshot, navigationError = null) {
  // NAME THE REAL CAUSE WHEN IT IS KNOWN.
  //
  // « le script n'a pas répondu » was shown for a page that had returned HTTP
  // 503 — technically true, actively misleading, and it points the user at Navi
  // when the site is down. The host sees the status; the agent just had no way
  // to hear about it.
  if (navigationError) {
    const { status, description } = navigationError;
    if (status && status >= 500) {
      return `Le site a répondu « erreur ${status} ». Ce n’est pas vous — réessayez dans un moment.`;
    }
    if (status === 404) {
      return 'Cette page n’existe pas (erreur 404). Voulez-vous que je revienne en arrière ?';
    }
    if (status && status >= 400) {
      return `Le site a refusé la page (erreur ${status}). Vous pouvez continuer à la main.`;
    }
    return `La page ne s’est pas chargée${description ? ` (${description})` : ''}. Vous pouvez réessayer.`;
  }

  if (!snapshot) {
    return (
      'Navi n’a pas pu se brancher sur cette page (le script n’a pas répondu). ' +
      'Vous pouvez continuer à la main.'
    );
  }
  if (snapshot.error) {
    return (
      'Navi a vu la page mais n’a pas pu en lire les boutons. ' +
      'Vous pouvez continuer à la main.'
    );
  }
  return 'Navi n’arrive pas à lire cette page. Vous pouvez continuer à la main.';
}

/** Accurate French for a failed /browser/plan call — not one catch-all. */
function planFailureMessage(error) {
  const msg = String(error?.message || '');
  const status = error?.status;
  if (msg.includes('Timeout') || msg === 'Timeout') {
    return (
      'La planification a pris trop de temps. ' +
      'La page est toujours là — vous pouvez continuer à la main ou réessayer.'
    );
  }
  if (status && status >= 500) {
    return (
      'Le serveur de planification est indisponible pour le moment. ' +
      'La page n’a pas été laissée à moitié — vous pouvez continuer à la main.'
    );
  }
  if (error?.retryable && !status) {
    return (
      'Le réseau a coupé. Navi s’arrête — la page n’a pas été laissée à moitié sans le dire.'
    );
  }
  return `Navi n’a pas pu planifier l’étape suivante : ${msg || 'erreur'}.`;
}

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
    onAskUser,
    // Called with the result of a run the USER restarted (`_resume`), which
    // `start`'s caller is no longer awaiting — it returned turns ago. Without
    // it, every follow-up instruction would finish silently.
    onFollowUp,
    // `() => ({status, description}) | null` — the last failed navigation, from
    // the host's own `onHttpError` / `onError`. The agent cannot see WebView
    // events; without this it waits out a 15s snapshot budget on a page that
    // returned 503 and then blames its own script.
    getNavigationError,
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
    this.onAskUser = onAskUser;
    this.onFollowUp = onFollowUp;
    this.getNavigationError = getNavigationError;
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
    this._paused = false;
    this._stopped = false;
    this._pauseWaiters = [];
    this._history = [];
    this._analysis = null;
    this._task = null;
    this._agent5Output = null;
    this._status = 'idle';
    this._lastMessage = null;
    this._steps = 0;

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
    // Asked at most once per session: a second round of "what goes in this box?"
    // means the first answer did not help, and repeating it will not either.
    this._askedForMissingFields = false;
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

  get state() {
    return {
      status: this._status,
      message: this._lastMessage,
      steps: this._steps,
      stepBudget: this.stepBudget,
      task: this._task,
      paused: this._paused,
      // The dock's agent-status header renders an answer field off these two
      // rather than off
      // `status === 'awaiting_user'`, which is also set by the pre-payment stop
      // — a state where there is nothing to answer.
      awaitingUser: this.isAwaitingUser,
      question: this._pendingQuestion,
      canContinue: this.canContinue,
    };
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
    const resultSample = (live?.elements || [])
      .filter(
        (element) =>
          element.tag === 'a' &&
          element.label &&
          element.label.trim().length >= 12 &&
          element.inViewport !== false
      )
      .map((element) => element.label.trim().slice(0, 120))
      .slice(0, 8);

    return {
      // Live URL and title first: they are cheap, exact, and the two fields most
      // obviously wrong when they are stale.
      url: live?.url || analysis?.url || '',
      title: live?.title || structure.headings?.[0] || '',
      site_type: analysis?.site_type || '',
      page_summary: analysis?.page_summary || '',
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
   * `_resume` sets `_steps = 0` on every follow-up instruction, which is exactly
   * the thing that made the original trace ambiguous.
   */
  _debug(event, fields = {}) {
    this._seq += 1;
    agentDebug(event, { sid: this._sessionId, seq: this._seq, ...fields });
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

    return false;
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
  _snapshotWhenReady(mode = 'elements', { quiet = false } = {}) {
    return waitForSnapshot({
      attempt: (timeoutMs) => this._requestSnapshot(mode, timeoutMs),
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
      // Same readiness problem as the loop's: this fires right after navigation,
      // when the page is least likely to be scriptable yet. Quiet, because the
      // loop owns the status line.
      const snapshot = await this._snapshotWhenReady('analysis', { quiet: true });
      if (!snapshot || snapshot.error || !snapshot.html) return null;

      const result = await analyzePage(snapshot, {
        userIntent: this._task?.taskDescription || null,
      });
      return result?.ok ? result.analysis : null;
    } catch {
      // Analysis is an enhancement. Losing it must never end the session.
      return null;
    }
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
      if (this._analysis == null) this._analysis = late;
    });

    await Promise.race([
      pending,
      new Promise((resolve) => setTimeout(resolve, ANALYSIS_WAIT_MS)),
    ]);
  }

  _performAction(action) {
    return new Promise((resolve) => {
      const requestId = `act-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      this._pendingAction = resolve;
      if (action.ref) this.inject?.(highlightJs(action.ref, this.highlightColor));
      this.inject?.(performActionJs(requestId, action));
      setTimeout(() => {
        if (this._pendingAction === resolve) {
          this._pendingAction = null;
          resolve({ ok: false, error: 'timeout' });
        }
      }, ACTION_TIMEOUT_MS);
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
  _recordStep(action, result, { blocked = null } = {}) {
    const typed = action?.type === 'type' ? action.text : action?.value;
    this._history.push({
      type: action?.type ?? null,
      ref: action?.ref ?? null,
      textLength: typeof typed === 'string' && typed.length ? typed.length : null,
      ok: !!result?.ok,
      error: result?.error ?? null,
      blocked,
    });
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

    // The decision itself lives in `agentGuards`, next to the bound it widens,
    // so a reviewer reading the typing rule sees its one exception rather than
    // having to find it in a control loop three files away.
    const admission = admitUserValue(text, {
      count: this._userValueCount,
      allowedValues: this._task.allowedValues,
    });
    if (!admission.admitted) return;

    this._userValueCount += 1;
    this._task.parameters[admission.key] = admission.value;
    this._task.allowedValues.add(admission.normalized);
    this._agent5Output = {
      ...this._agent5Output,
      parameters: {
        ...(this._agent5Output?.parameters || {}),
        [admission.key]: admission.value,
      },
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
    const trimmed = String(text || '').trim();
    if (!trimmed) return 'ignored';
    if (this._stopped) return 'unavailable';

    this._pendingUserInput = trimmed;
    this._authorizeUserValue(trimmed);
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
    // A fresh allowance per user turn. Carrying the old count over would mean
    // the second instruction in a conversation gets whatever the first left,
    // and the fifth gets none — the budget exists to bound one goal, not a
    // whole session.
    this._steps = 0;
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
    });
    if (!admission.admitted) {
      this._setStatus('refused', admission.message);
      return { status: 'refused', reason: admission.reason, message: admission.message };
    }

    this._task = admission.task;
    this._agent5Output = agent5Output;
    this._analysis = analysis;
    this._history = [];
    this._steps = 0;
    this._stopped = false;
    this._paused = false;
    // A reused instance must not inherit the previous task's conversation: its
    // questions, its pending answer, or the values that answering them
    // authorised. `parameters` is rebuilt from `admitTask` above; these are the
    // additions this session made to it.
    this._asksUsed = 0;
    this._userValueCount = 0;
    this._pendingUserInput = null;
    this._pendingQuestion = null;
    this._stuckOfferedRetry = false;
    this._planTransientRetried = false;
    // Asked at most once per session: a second round of "what goes in this box?"
    // means the first answer did not help, and repeating it will not either.
    this._askedForMissingFields = false;
    this._releaseBusy = claimBusy('browser-agent');

    // `direct_navigation` used to stop here, on the reasoning that Agent 5 had
    // decided there was nothing to do beyond arriving. It never actually ran:
    // `admitTask` requires a known task type, and a bare "va sur med.tn" carries
    // none, so the session was refused before reaching this line.
    //
    // Now that such a request is admitted (Agent 5 fills `search_general`), it
    // continues into the planner rather than stopping at the door — arriving on
    // a site the user asked for is the START of what they wanted, not the end of
    // it. `checkAction` still vets every step, and the stop-before-payment rule
    // is unchanged, so an open-ended goal cannot spend anything.
    this._setStatus(
      'running',
      `Je m’occupe de ${frenchTaskLabel(this._task.taskDescription)}…`
    );

    const startUrl = this._task.targetSite.startsWith('http')
      ? this._task.targetSite
      : `https://${this._task.targetSite}`;
    this.navigate?.(startUrl);
    await sleep(SETTLE_MS * 2);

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
      while (!this._stopped && this._steps < this.stepBudget) {
        await this._waitIfPaused();
        if (this._stopped) break;

        const snapshot = await this._snapshotWhenReady('elements');
        if (this._stopped) break;
        // Kept so `getPageContext` can describe the page as it is NOW. It used
        // to describe only Agent 6's analysis, which is fetched once at session
        // start — so after a search, the "page context" sent to Agent 5 was the
        // landing page, and « qu'est-ce que tu as trouvé ? » was unanswerable.
        if (snapshot && !snapshot.error) this._lastSnapshot = snapshot;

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
          });
          this._setStatus('error', unreadPageMessage(snapshot, navigationError));
          break;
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
        const wall = detectChallenge(snapshot);
        if (wall) {
          this._debug('challenge', { kind: wall.kind, elements: (snapshot.elements || []).length });
          this._setStatus('awaiting_user', wall.message);
          break;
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
          this._steps === 0 &&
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
            if (!this._stuckOfferedRetry && this._steps < this.stepBudget - 1) {
              this._stuckOfferedRetry = true;
              const answer = await this._askUser(
                'La recherche ne progresse pas. Voulez-vous que je réessaie, ou préférez-vous continuer à la main ?'
              );
              if (answer == null) break;
              const low = String(answer).toLowerCase();
              const wantsRetry = /reessai|réessai|reessayer|réessayer|oui|yes|encore|continue/.test(
                low
              );
              if (!wantsRetry) {
                this._setStatus(
                  'stuck',
                  'Navi n’avance plus. La page est à vous — vous pouvez continuer à la main.'
                );
                break;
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

        this._setStatus('running', this._lastMessage || 'Navi regarde la page…');

        // Give Agent 6 a bounded moment before the first plan. Returns
        // immediately once settled, so later steps pay nothing.
        await this._settleAnalysis();
        if (this._stopped) break;

        let plan;
        try {
          plan = await naviRequest('/api/v1/browser/plan', {
            method: 'POST',
            body: {
              task: this._agent5Output,
              page: {
                url: snapshot.url || '',
                title: snapshot.title || '',
                scrollY: snapshot.scrollY || 0,
                scrollHeight: snapshot.scrollHeight || 0,
                viewportHeight: snapshot.viewportHeight || 0,
                elements: snapshot.elements || [],
              },
              history: this._history,
              analysis: this._analysis,
              // Names and refs only — the values are already in `task`, and the
              // planner needs to know WHERE each goes, not to be told them twice.
              field_bindings: binding.bound.map(({ key, ref, label }) => ({
                key,
                ref,
                label,
              })),
              // What the user said since the last plan — an answer to a
              // question, or a new instruction on the same page. Consumed
              // below so it informs the next decision rather than every
              // decision for the rest of the session.
              user_input: this._pendingUserInput,
            },
            // One automatic retry on transient 5xx before we ask the user.
            maxRetries: 1,
            timeoutMs: naviConfig.planTimeoutMs || 45000,
          });
          this._pendingUserInput = null;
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
          });
          // One chance to retry a slow or briefly unavailable planner.
          if ((isTimeout || isTransientServer) && !this._planTransientRetried) {
            this._planTransientRetried = true;
            const prompt = isTimeout
              ? 'La planification a pris trop de temps. Voulez-vous que je réessaie ?'
              : 'Le serveur a eu un problème. Voulez-vous que je réessaie ?';
            const answer = await this._askUser(prompt);
            if (answer == null) break;
            const low = String(answer).toLowerCase();
            if (/oui|yes|reessai|réessai|reessayer|réessayer|encore/.test(low)) {
              unchangedStreak = 0;
              continue;
            }
          }
          this._setStatus('error', planFailureMessage(error));
          break;
        }

        if (this._stopped) break;

        if (plan?.refused) {
          this._debug('plan_refused', { reason: plan.reason || null });
          this._setStatus('refused', plan.message || 'Cette tâche ne peut pas continuer.');
          break;
        }

        const action = plan?.action;
        if (!action) {
          this._setStatus('error', 'Navi n’a reçu aucune action à faire.');
          break;
        }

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
          this._debug('plan_error_body', {
            reason: action.reason || null,
            retryable: !!action.retryable,
            why: action.why ? String(action.why).slice(0, 160) : null,
          });

          if (action.retryable && !this._planTransientRetried) {
            this._planTransientRetried = true;
            const answer = await this._askUser(
              action.message || 'Navi n’a pas pu préparer l’étape suivante. Réessayer ?'
            );
            if (answer == null) break;
            if (/oui|yes|reessai|réessai|reessayer|réessayer|encore/i.test(String(answer))) {
              unchangedStreak = 0;
              continue;
            }
          }
          this._setStatus(
            'error',
            action.message || 'Navi n’a pas pu préparer l’étape suivante.'
          );
          break;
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
          const answer = await this._askUser(
            'Je répète la même action sans que la page avance. Voulez-vous que j’essaie autrement, ou préférez-vous continuer à la main ?'
          );
          if (answer == null) break;
          repeatStreak = 0;
          lastActionKey = '';
          unchangedStreak = 0;
          continue;
        }

        const guard = checkAction(action, {
          elements: snapshot.elements || [],
          task: this._task,
          bindings: binding.bound,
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
          if (guard.reason === 'wrong_field') {
            this._recordStep(action, { ok: false }, { blocked: 'wrong_field' });
            this._setStatus('running', guard.message);
            continue;
          }

          if (guard.reason === 'stale_ref' || guard.reason === 'value_not_in_parameters') {
            // Recoverable: re-snapshot / ask rather than abort the whole run.
            this._recordStep(action, { ok: false }, { blocked: guard.reason });

            if (guard.reason === 'value_not_in_parameters') {
              // The planner wanted to type something nobody authorised. That is
              // the guard working — and it is also, almost always, a piece of
              // information the user simply has not been asked for yet. Asking
              // for it turns the block into the question it implies, instead of
              // ending the run with a message the user cannot act on.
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
          this.navigate?.(action.url);
          this._recordStep(action, { ok: true });
          this._steps += 1;
          // Navigation is progress even before the next snapshot proves it.
          unchangedStreak = 0;
          this._setStatus('running', action.why || `Navigation vers ${action.url}`);
          await sleep(SETTLE_MS * 2);
          continue;
        }

        this._setStatus('running', action.why || 'Navi agit…');
        const result = await this._performAction(action);
        this._recordStep(action, result);
        this._steps += 1;

        this._debug('act', {
          steps: this._steps,
          type: action.type || null,
          ref: action.ref || null,
          ok: !!result?.ok,
          error: result?.error || null,
          typedLength:
            typeof result?.typedLength === 'number' ? result.typedLength : null,
        });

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
        }

        if (!result?.ok && result?.error === 'ref_not_found') {
          // Page moved under us; loop will re-snapshot.
          await sleep(SETTLE_MS);
          continue;
        }

        await sleep(SETTLE_MS);
      }

      if (!this._stopped && this._steps >= this.stepBudget && this._status === 'running') {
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
      this._debug('loop_end', {
        status: this._status,
        steps: this._steps,
      });
    }

    return { status: this._status, message: this._lastMessage, steps: this._steps };
  }
}

export { pageFingerprint, fingerprintShort };

export default NaviBrowserAgent;
