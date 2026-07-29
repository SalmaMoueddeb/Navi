const { buildSkipEnvelope, aggregateSession, exportLocally, sendResults } = require('./MiniGamesResultsService');
const { MINI_GAMES } = require('./miniGamesConfig');

const STORAGE_KEY = '@navi/mini_games_session';

function createMiniGamesSessionStore(storage) {
  async function load() {
    const raw = await storage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  }

  async function save(session) {
    await storage.setItem(STORAGE_KEY, JSON.stringify(session));
  }

  async function clear() {
    await storage.removeItem(STORAGE_KEY);
  }

  async function finalizeAbandonedSessionIfAny() {
    const session = await load();
    if (!session) return null;

    const filledGames = session.games.map((g, i) => {
      if (g) return g;
      const meta = MINI_GAMES[i];
      return buildSkipEnvelope(meta.id, meta.name, 0);
    });

    const aggregate = aggregateSession({
      sessionId: session.sessionId,
      userId: session.userId,
      startedAt: session.startedAt,
      completedAt: Date.now(),
      games: filledGames,
    });

    exportLocally(aggregate);
    await sendResults(aggregate);
    await clear();
    return aggregate;
  }

  return { load, save, clear, finalizeAbandonedSessionIfAny, STORAGE_KEY };
}

module.exports = { createMiniGamesSessionStore, STORAGE_KEY };
