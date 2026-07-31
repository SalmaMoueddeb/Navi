const MINI_GAMES_SYNC_PATH = '/api/v1/mini-games';

const RESULTS_STORAGE_KEY = '@navi/mini_games_results';
const RESULTS_SCHEMA_VERSION = 1;
// Enough replays to see whether the user's own controlled-test scores moved,
// without letting a repeatedly-replayed onboarding grow the key forever.
const MAX_PREVIOUS_SESSIONS = 5;

function buildGameEnvelope(gameId, gameName, { completed, skipped, duration, data }) {
  return { gameId, gameName, timestamp: Date.now(), completed, skipped, duration, data };
}

function buildSkipEnvelope(gameId, gameName, duration) {
  return buildGameEnvelope(gameId, gameName, { completed: false, skipped: true, duration, data: {} });
}

function buildCompleteEnvelope(gameId, gameName, duration, data) {
  return buildGameEnvelope(gameId, gameName, { completed: true, skipped: false, duration, data });
}

function aggregateSession({ sessionId, userId, startedAt, completedAt, games }) {
  if (!Array.isArray(games) || games.length !== 4) {
    throw new Error(`aggregateSession requires exactly 4 games, got ${games ? games.length : 'null'}`);
  }
  return { sessionId, userId, startedAt, completedAt, games };
}

function exportLocally(aggregate) {
  console.log(JSON.stringify(aggregate, null, 2));
}

/**
 * Strip the per-round arrays from a stored session.
 *
 * `deviationSamples` and `perRoundSamples` are only useful while the session is
 * fresh (they are what the summary figures were computed from). Keeping them for
 * every replay would grow one AsyncStorage key without bound, so history keeps
 * the summaries and drops the raw series.
 */
function trimAggregate(aggregate) {
  if (!aggregate || !Array.isArray(aggregate.games)) return aggregate;
  return {
    ...aggregate,
    games: aggregate.games.map((game) => {
      if (!game || !game.data) return game;
      const { deviationSamples, perRoundSamples, ...summary } = game.data;
      return { ...game, data: summary };
    }),
  };
}

/**
 * Persist the session locally.
 *
 * Until now results only went to the console and the backend, so nothing
 * survived a relaunch — which meant the baseline that user-state trend detection
 * compares against was lost every time the app restarted.
 */
async function saveResultsLocally(aggregate, storage) {
  if (!aggregate || !storage) return null;

  let existing = null;
  try {
    const raw = await storage.getItem(RESULTS_STORAGE_KEY);
    existing = raw ? JSON.parse(raw) : null;
  } catch (e) {
    console.debug('Navi mini-games cache read error:', e.message);
  }

  const previousSessions = (existing && Array.isArray(existing.previousSessions) ? existing.previousSessions : []).slice();
  const supersededSession = existing && existing.latest;
  if (supersededSession && supersededSession.sessionId !== aggregate.sessionId) {
    previousSessions.unshift(trimAggregate(supersededSession));
  }

  const payload = {
    schemaVersion: RESULTS_SCHEMA_VERSION,
    latest: aggregate,
    previousSessions: previousSessions.slice(0, MAX_PREVIOUS_SESSIONS),
  };

  await storage.setItem(RESULTS_STORAGE_KEY, JSON.stringify(payload));
  return payload;
}

async function loadResultsLocally(storage) {
  if (!storage) return null;
  try {
    const raw = await storage.getItem(RESULTS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.schemaVersion !== RESULTS_SCHEMA_VERSION) {
      console.debug('Navi mini-games cache: schema mismatch, ignoring stored results');
      return null;
    }
    return parsed;
  } catch (e) {
    console.debug('Navi mini-games cache parse error:', e.message);
    return null;
  }
}

async function clearResultsLocally(storage) {
  if (!storage) return;
  await storage.removeItem(RESULTS_STORAGE_KEY);
}

/**
 * Hand the session to the sync queue.
 *
 * This used to be a bare `fetch` at a hardcoded LAN address with the response
 * discarded, which on a phone is indistinguishable from not sending at all —
 * and the games now run BEFORE login, so at this point there is usually no
 * session to authenticate with yet. The queue holds the session until the user
 * has an account and the network is up, then sends it exactly once.
 *
 * No dedupe key: each play is its own event and must land on its own.
 *
 * The queue is required lazily rather than imported, because this module is
 * loaded by check scripts running under plain Node, where the React Native
 * dependency graph behind it does not resolve. `enqueue` is injectable for the
 * same reason.
 */
async function sendResults(aggregate, { enqueue = null } = {}) {
  try {
    const send = enqueue || require('./naviSyncClient').enqueueSync;
    await send({
      path: MINI_GAMES_SYNC_PATH,
      body: aggregate,
      // The user may not be signed in yet; claimAnonymousSync re-stamps
      // `userId` when they are, so this never has to be replayed.
      requiresAuth: true,
    });
  } catch (e) {
    console.debug('Navi mini-games queue error:', e.message);
  }
}

module.exports = {
  buildGameEnvelope,
  buildSkipEnvelope,
  buildCompleteEnvelope,
  aggregateSession,
  exportLocally,
  sendResults,
  trimAggregate,
  saveResultsLocally,
  loadResultsLocally,
  clearResultsLocally,
  MINI_GAMES_SYNC_PATH,
  RESULTS_STORAGE_KEY,
  RESULTS_SCHEMA_VERSION,
  MAX_PREVIOUS_SESSIONS,
};
