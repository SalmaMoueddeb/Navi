/**
 * NAVI — runtime configuration.
 *
 * Everything that used to be a hardcoded host lives here. Three separate files
 * each carried their own copy of `192.168.1.117:8000` — one developer's laptop
 * on one Wi-Fi network — which meant the app worked for exactly one person and
 * failed silently for everyone else.
 *
 * WHY THE VALUES ARE READ STATICALLY. Expo inlines `process.env.EXPO_PUBLIC_*`
 * at build time by textual substitution, so the variable name has to appear
 * literally in the source. `process.env[someName]` compiles to `undefined` in a
 * release build. Do not refactor these reads into a loop.
 *
 * CommonJS on purpose: the sync queue that depends on this runs under plain
 * Node for its check script, matching MiniGamesSessionStore's convention.
 */

const RAW_API_URL = process.env.EXPO_PUBLIC_NAVI_API_URL;
const RAW_EYE_TRACKING_URL = process.env.EXPO_PUBLIC_NAVI_EYE_TRACKING_URL;

// Long enough to survive a slow mobile handshake, short enough that a dead host
// does not hold a screen hostage. Chat overrides this — a streamed reply has a
// different shape of patience.
const DEFAULT_TIMEOUT_MS = 15000;
const CHAT_TIMEOUT_MS = 60000;
// Browser planner is a model call; 15s falsely reads as "réseau a coupé".
const PLAN_TIMEOUT_MS = 45000;

function trimTrailingSlash(url) {
  if (typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  return trimmed.endsWith('/') ? trimmed.slice(0, -1) : trimmed;
}

/**
 * Derive the websocket origin from the HTTP one, so a deployment only has to
 * set a single variable. An explicit override still wins, because eye tracking
 * may well live on a different host from the API.
 */
function deriveWebsocketUrl(httpUrl) {
  if (!httpUrl) return null;
  if (/^wss?:\/\//i.test(httpUrl)) return httpUrl;
  return httpUrl.replace(/^http/i, 'ws');
}

const apiBaseUrl = trimTrailingSlash(RAW_API_URL);
const eyeTrackingUrl =
  trimTrailingSlash(RAW_EYE_TRACKING_URL) || deriveWebsocketUrl(apiBaseUrl);

const naviConfig = {
  apiBaseUrl,
  eyeTrackingUrl,
  requestTimeoutMs: DEFAULT_TIMEOUT_MS,
  chatTimeoutMs: CHAT_TIMEOUT_MS,
  planTimeoutMs: PLAN_TIMEOUT_MS,

  /**
   * False when no backend has been configured. Callers check this and stay
   * quiet rather than retrying against `undefined/api/v1/...` — a misconfigured
   * build should not also drain the battery.
   */
  get isConfigured() {
    return !!apiBaseUrl;
  },
};

/**
 * Warn once, in development only. A silent no-op backend is the kind of thing
 * that gets discovered days later when someone asks where the data went.
 */
if (typeof __DEV__ !== 'undefined' && __DEV__ && !apiBaseUrl) {
  console.warn(
    '[naviConfig] EXPO_PUBLIC_NAVI_API_URL is not set — backend calls will be queued but never sent.'
  );
}

module.exports = { naviConfig, DEFAULT_TIMEOUT_MS, CHAT_TIMEOUT_MS, PLAN_TIMEOUT_MS };
