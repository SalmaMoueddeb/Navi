/**
 * NAVI — auto-learning placeholder (Phase D3).
 *
 * Future: confidence per site/action, binding hints from heuristic_wrong_field.
 * This pass is intentionally a no-op so D1 telemetry can call without wiring
 * remote config or training.
 */

function recordFailure(_site, _taskType, _detail = {}) {
  // no-op
}

function suggestBindingHint(_site, _fieldLabel) {
  return null;
}

module.exports = {
  recordFailure,
  suggestBindingHint,
};
