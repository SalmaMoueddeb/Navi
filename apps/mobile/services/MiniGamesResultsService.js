const BACKEND_URL = 'http://192.168.1.117:8000';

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

async function sendResults(aggregate) {
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8000);
    await fetch(`${BACKEND_URL}/api/v1/mini-games`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(aggregate),
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
  } catch (e) {
    console.debug('Navi mini-games send error:', e.message);
  }
}

module.exports = {
  buildGameEnvelope,
  buildSkipEnvelope,
  buildCompleteEnvelope,
  aggregateSession,
  exportLocally,
  sendResults,
  BACKEND_URL,
};
