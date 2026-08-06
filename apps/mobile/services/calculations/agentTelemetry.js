/**
 * NAVI — structured agent telemetry (session ring + debug log).
 *
 * Always records in-memory for the session. Console output respects the same
 * gate as naviAgentDebug (__DEV__ / EXPO_PUBLIC_NAVI_AGENT_DEBUG).
 * No third-party SDK; future upload can drain getSessionEvents().
 */

const { agentDebug, agentDebugEnabled } = require('./naviAgentDebug');

const RING_MAX = 200;
/** @type {Array<{ts:number,event:string,fields:object}>} */
let ring = [];

function track(event, fields = {}) {
  const entry = {
    ts: Date.now(),
    event: String(event || ''),
    fields: fields && typeof fields === 'object' ? { ...fields } : {},
  };
  ring.push(entry);
  if (ring.length > RING_MAX) ring = ring.slice(-RING_MAX);
  if (agentDebugEnabled()) {
    agentDebug(event, fields);
  }
}

function getSessionEvents() {
  return ring.slice();
}

function clearSessionEvents() {
  ring = [];
}

/**
 * Mutable session metrics accumulator — attach to NaviBrowserAgent.
 */
function createSessionMetrics() {
  return {
    startedAt: Date.now(),
    timeToFirstOkActionMs: null,
    heuristicAttempts: 0,
    heuristicSuccesses: 0,
    heuristicWrongField: 0,
    loopAutoResolved: 0,
    loopManualResolved: 0,
    userRetries: 0,
    userStops: 0,
    sessionSuccess: null,
    plannerTakeoverLogged: false,
    lastPlanProvider: null,
    forceVisionRetries: 0,
  };
}

function noteFirstOk(metrics) {
  if (!metrics || metrics.timeToFirstOkActionMs != null) return;
  metrics.timeToFirstOkActionMs = Date.now() - metrics.startedAt;
}

function heuristicAccuracy(metrics) {
  if (!metrics || !metrics.heuristicAttempts) return null;
  return metrics.heuristicSuccesses / metrics.heuristicAttempts;
}

function emitSessionMetrics(metrics, extra = {}) {
  if (!metrics) return;
  track('session_metrics', {
    timeToFirstOkActionMs: metrics.timeToFirstOkActionMs,
    heuristicAttempts: metrics.heuristicAttempts,
    heuristicSuccesses: metrics.heuristicSuccesses,
    heuristicWrongField: metrics.heuristicWrongField,
    heuristicAccuracy: heuristicAccuracy(metrics),
    loopAutoResolved: metrics.loopAutoResolved,
    loopManualResolved: metrics.loopManualResolved,
    userRetries: metrics.userRetries,
    userStops: metrics.userStops,
    sessionSuccess: metrics.sessionSuccess,
    plan_provider: metrics.lastPlanProvider,
    force_vision_retry: metrics.forceVisionRetries || 0,
    ...extra,
  });
}

module.exports = {
  track,
  getSessionEvents,
  clearSessionEvents,
  createSessionMetrics,
  noteFirstOk,
  heuristicAccuracy,
  emitSessionMetrics,
};
