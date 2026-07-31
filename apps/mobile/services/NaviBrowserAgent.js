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
 * WHY `claimBusy('browser-agent')`. An adaptation prompt mid-task is exactly
 * the kind of interruption this agent exists to avoid: the user is watching
 * something happen and being asked about fonts. The busy claim holds until the
 * session ends, in any terminal state.
 */

import { naviRequest } from '@/lib/naviApi';
import { claimBusy } from '@/lib/naviBusy';
import { admitTask, checkAction } from '@/services/calculations/agentGuards';
import {
  ACTION_RESULT_CHANNEL,
  SNAPSHOT_CHANNEL,
  clearHighlightJs,
  highlightJs,
  performActionJs,
  requestSnapshotJs,
} from '@/components/webview/naviAgentScripts';

export const STEP_BUDGET = 12;
export const NO_PROGRESS_LIMIT = 3;
const SNAPSHOT_TIMEOUT_MS = 5000;
const ACTION_TIMEOUT_MS = 8000;
const SETTLE_MS = 700;

/**
 * Fingerprint of a page for the no-progress detector.
 *
 * URL plus the ordered refs: enough to tell "the page moved" from "the same
 * controls are still here". Text content is deliberately ignored — a ticker or
 * a clock would otherwise look like progress forever.
 */
function pageFingerprint(snapshot) {
  if (!snapshot) return '';
  const refs = (snapshot.elements || []).map((el) => el.ref).join(',');
  return `${snapshot.url || ''}|${refs}`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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
    stepBudget = STEP_BUDGET,
  } = {}) {
    this.inject = inject;
    this.navigate = navigate;
    this.onStateChange = onStateChange;
    this.stepBudget = stepBudget;

    this._releaseBusy = null;
    this._pendingSnapshot = null;
    this._pendingAction = null;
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
  }

  get status() {
    return this._status;
  }

  get state() {
    return {
      status: this._status,
      message: this._lastMessage,
      steps: this._steps,
      stepBudget: this.stepBudget,
      task: this._task,
      paused: this._paused,
    };
  }

  _setStatus(status, message = null) {
    this._status = status;
    if (message != null) this._lastMessage = message;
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
      const resolve = this._pendingSnapshot;
      this._pendingSnapshot = null;
      resolve?.(payload.data);
      return true;
    }

    if (payload.channel === ACTION_RESULT_CHANNEL) {
      const resolve = this._pendingAction;
      this._pendingAction = null;
      resolve?.(payload.data);
      return true;
    }

    return false;
  }

  _requestSnapshot(mode = 'elements') {
    return new Promise((resolve) => {
      const requestId = `snap-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      this._pendingSnapshot = resolve;
      this.inject?.(requestSnapshotJs(requestId, mode));
      setTimeout(() => {
        if (this._pendingSnapshot === resolve) {
          this._pendingSnapshot = null;
          resolve(null);
        }
      }, SNAPSHOT_TIMEOUT_MS);
    });
  }

  _performAction(action) {
    return new Promise((resolve) => {
      const requestId = `act-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      this._pendingAction = resolve;
      if (action.ref) this.inject?.(highlightJs(action.ref));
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
    this.inject?.(clearHighlightJs());
    this._setStatus('stopped', message);
    this._releaseBusy?.();
    this._releaseBusy = null;
  }

  /**
   * Start a session from a full Agent5Output.
   *
   * Returns when the session ends for any reason. The host should keep the
   * instance around until then so pause/stop still work.
   */
  async start(agent5Output, { analysis = null } = {}) {
    if (this._status === 'running' || this._status === 'paused') {
      return { status: this._status, message: 'Une tâche est déjà en cours.' };
    }

    const admission = admitTask(agent5Output);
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
    this._setStatus('running', `Je m’occupe de ${this._task.taskDescription.replace(/_/g, ' ')}…`);

    const startUrl = this._task.targetSite.startsWith('http')
      ? this._task.targetSite
      : `https://${this._task.targetSite}`;
    this.navigate?.(startUrl);
    await sleep(SETTLE_MS * 2);

    let unchangedStreak = 0;
    let lastFingerprint = '';

    try {
      while (!this._stopped && this._steps < this.stepBudget) {
        await this._waitIfPaused();
        if (this._stopped) break;

        const snapshot = await this._requestSnapshot('elements');
        if (this._stopped) break;

        if (!snapshot || snapshot.error) {
          this._setStatus(
            'error',
            'Navi n’a pas pu lire la page. Vérifiez la connexion, ou reprenez la main.'
          );
          break;
        }

        const fingerprint = pageFingerprint(snapshot);
        if (fingerprint && fingerprint === lastFingerprint) {
          unchangedStreak += 1;
          if (unchangedStreak >= NO_PROGRESS_LIMIT) {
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
            },
            maxRetries: 1,
          });
        } catch (error) {
          this._setStatus(
            'error',
            error?.message?.includes('Timeout') || error?.retryable
              ? 'Le réseau a coupé. Navi s’arrête — la page n’a pas été laissée à moitié sans le dire.'
              : `Navi n’a pas pu planifier l’étape suivante : ${error?.message || 'erreur'}.`
          );
          break;
        }

        if (this._stopped) break;

        if (plan?.refused) {
          this._setStatus('refused', plan.message || 'Cette tâche ne peut pas continuer.');
          break;
        }

        const action = plan?.action;
        if (!action) {
          this._setStatus('error', 'Navi n’a reçu aucune action à faire.');
          break;
        }

        const guard = checkAction(action, {
          elements: snapshot.elements || [],
          task: this._task,
        });

        if (guard.verdict === 'stop') {
          // Success: arrived at the irreversible step. Hand over.
          if (action.ref) this.inject?.(highlightJs(action.ref));
          this._setStatus('awaiting_user', guard.message);
          break;
        }

        if (guard.verdict === 'block') {
          if (guard.reason === 'stale_ref' || guard.reason === 'value_not_in_parameters') {
            // Recoverable: re-snapshot / ask rather than abort the whole run.
            this._history.push({
              action,
              result: { ok: false, blocked: guard.reason },
              why: action.why,
            });
            this._setStatus('running', guard.message);
            if (guard.reason === 'value_not_in_parameters') {
              this._setStatus('awaiting_user', guard.message);
              break;
            }
            continue;
          }
          this._setStatus('blocked', guard.message);
          break;
        }

        if (action.type === 'done' || action.type === 'ask') {
          this._setStatus(
            action.type === 'ask' ? 'awaiting_user' : 'done',
            action.question || action.why || 'Navi a terminé sa part.'
          );
          break;
        }

        if (action.type === 'navigate') {
          this.navigate?.(action.url);
          this._history.push({ action, result: { ok: true }, why: action.why });
          this._steps += 1;
          this._setStatus('running', action.why || `Navigation vers ${action.url}`);
          await sleep(SETTLE_MS * 2);
          continue;
        }

        this._setStatus('running', action.why || 'Navi agit…');
        const result = await this._performAction(action);
        this._history.push({ action, result, why: action.why });
        this._steps += 1;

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
      this.inject?.(clearHighlightJs());
      this._releaseBusy?.();
      this._releaseBusy = null;
      if (this._status === 'running') {
        this._setStatus(this._stopped ? 'stopped' : 'done', this._lastMessage);
      }
    }

    return { status: this._status, message: this._lastMessage, steps: this._steps };
  }
}

export default NaviBrowserAgent;
