/**
 * NAVI — Recovery manager with escalation chain.
 *
 * Phase 6 of the architecture migration. Wraps `suggestRecovery` and tracks
 * attempts per element fingerprint so the same failed click does not keep
 * proposing `use_vision` forever without escalating.
 *
 * Escalation chain (per fingerprint / action key):
 *   1. retry_with_wait
 *   2. use_vision
 *   3. alternative_element (stale_ref / re-plan)
 *   4. dismiss_overlay / navigate_href
 *   5. ask_user
 */

const { suggestRecovery, RETRY_WAIT_MS } = require('./calculations/recoveryStrategies');

const ESCALATION = [
  'retry_with_wait',
  'clear_coverer',
  'scroll_to_target',
  'use_vision',
  'stale_ref',
  'dismiss_overlay',
  'navigate_href',
  'ask_user_covered',
  'ask_user_repeat',
  'ask_user_wrong_field',
];

class RecoveryManager {
  constructor() {
    /** @type {Map<string, { attempts: number, lastStrategy: string|null, strategiesTried: Set<string> }>} */
    this._byKey = new Map();
  }

  /**
   * Stable key for tracking: fingerprint preferred, else type+ref.
   */
  _key(action, context = {}) {
    const fp = context.fingerprint || action?.fingerprint || null;
    if (fp) return `fp:${fp}`;
    return `act:${action?.type || '?'}:${action?.ref || ''}`;
  }

  reset() {
    this._byKey.clear();
  }

  /**
   * Suggest the next recovery strategy, escalating when the same key keeps failing.
   */
  suggest(action, result, snapshot, context = {}) {
    const key = this._key(action, context);
    let state = this._byKey.get(key);
    if (!state) {
      state = { attempts: 0, lastStrategy: null, strategiesTried: new Set() };
      this._byKey.set(key, state);
    }
    state.attempts += 1;

    const base = suggestRecovery(action, result, snapshot, {
      ...context,
      attemptCount: state.attempts,
    });

    if (!base) {
      if (state.attempts >= 3) {
        return {
          strategy: 'ask_user_repeat',
          question:
            'Je n’arrive pas à avancer sur cet élément. Que souhaitez-vous que je fasse ?',
          escalated: true,
        };
      }
      return null;
    }

    let strategy = base.strategy;
    if (state.strategiesTried.has(strategy) && state.attempts >= 2) {
      const next = this._nextEscalation(strategy, result, context, state, action);
      if (next) {
        state.strategiesTried.add(next.strategy);
        state.lastStrategy = next.strategy;
        return { ...next, escalated: true, previousStrategy: strategy };
      }
    }

    state.strategiesTried.add(strategy);
    state.lastStrategy = strategy;
    return { ...base, escalated: false };
  }

  _nextEscalation(current, result, context, state, action = null) {
    if (result?.error === 'covered') {
      if (!state.strategiesTried.has('clear_coverer') && result?.coveredByRef) {
        return {
          strategy: 'clear_coverer',
          ref: String(result.coveredByRef),
          reason: 'escalated_covered_accordion',
        };
      }
      const targetRef = action?.ref != null ? String(action.ref) : null;
      if (!state.strategiesTried.has('scroll_to_target') && targetRef) {
        return {
          strategy: 'scroll_to_target',
          ref: targetRef,
          reason: 'escalated_covered_scroll',
        };
      }
      if (!state.strategiesTried.has('dismiss_overlay')) {
        return { strategy: 'dismiss_overlay', reason: 'escalated_covered' };
      }
      if (context.targetHref && !state.strategiesTried.has('navigate_href')) {
        return {
          strategy: 'navigate_href',
          url: context.targetHref,
          reason: 'escalated_covered_href',
        };
      }
      return {
        strategy: 'ask_user_covered',
        question:
          'Un élément cache le lien. Fermez le bandeau ou indiquez lequel cliquer.',
      };
    }
    if (current === 'use_vision') {
      return {
        strategy: 'stale_ref',
        note: 'vision did not help — re-snapshot and re-plan',
      };
    }
    if (current === 'retry_with_wait') {
      return { strategy: 'use_vision', reason: 'escalated_after_retry' };
    }
    return {
      strategy: 'ask_user_repeat',
      question:
        'Je n’avance plus sur cette action. Que souhaitez-vous que je fasse ?',
    };
  }
}

module.exports = {
  RecoveryManager,
  ESCALATION,
  RETRY_WAIT_MS,
};
