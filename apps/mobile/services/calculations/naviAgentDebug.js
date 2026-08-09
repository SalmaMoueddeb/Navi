/**
 * NAVI — structured diagnostic logs for the browser agent.
 *
 * WHY A GATE. Production users must never see a stream of step dumps. `__DEV__`
 * covers Expo development builds; `EXPO_PUBLIC_NAVI_AGENT_DEBUG=1` covers a
 * release build someone is deliberately debugging.
 *
 * WHAT NEVER APPEARS HERE. Typed field text, passwords, allowedValues contents,
 * HTML. Callers pass redacted fields only — this module does not sanitize.
 */

const PREFIX = '[navi-agent]';

function agentDebugEnabled() {
  if (typeof __DEV__ !== 'undefined' && __DEV__) return true;
  try {
    return process.env.EXPO_PUBLIC_NAVI_AGENT_DEBUG === '1';
  } catch {
    return false;
  }
}

/**
 * @param {string} event short snake-ish name, e.g. 'loop_step'
 * @param {object} [fields] JSON-safe, already redacted fields
 */
function agentDebug(event, fields = {}) {
  if (!agentDebugEnabled()) return;
  try {
    console.log(PREFIX, event, JSON.stringify(fields));
  } catch {
    console.log(PREFIX, event);
  }
}

module.exports = {
  agentDebug,
  agentDebugEnabled,
  PREFIX,
};
