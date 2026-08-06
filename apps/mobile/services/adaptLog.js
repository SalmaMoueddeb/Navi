/**
 * NAVI — logs for the page-adaptation agent (Adapter / sparkles button).
 *
 * Always on in __DEV__; also on when EXPO_PUBLIC_NAVI_ADAPT_DEBUG=1 so a
 * release build can be diagnosed on device without a rebuild of the flag.
 */

const FORCE =
  typeof process !== 'undefined' &&
  process.env?.EXPO_PUBLIC_NAVI_ADAPT_DEBUG === '1';

const ENABLED =
  FORCE || (typeof __DEV__ !== 'undefined' && __DEV__);

function adaptLog(step, detail) {
  if (!ENABLED) return;
  const payload =
    detail === undefined
      ? ''
      : typeof detail === 'string'
        ? detail
        : JSON.stringify(detail);
  console.log(`[navi-adapt] ${step}${payload ? ` ${payload}` : ''}`);
}

function adaptWarn(step, detail) {
  if (!ENABLED) return;
  const payload =
    detail === undefined
      ? ''
      : typeof detail === 'string'
        ? detail
        : JSON.stringify(detail);
  console.warn(`[navi-adapt] ${step}${payload ? ` ${payload}` : ''}`);
}

module.exports = { adaptLog, adaptWarn, ENABLED };
