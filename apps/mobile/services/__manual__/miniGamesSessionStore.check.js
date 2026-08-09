const assert = require('assert');
const { createMiniGamesSessionStore } = require('../MiniGamesSessionStore');

function createFakeStorage() {
  const map = new Map();
  return {
    async getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    async setItem(key, value) {
      map.set(key, value);
    },
    async removeItem(key) {
      map.delete(key);
    },
    _map: map,
  };
}

(async () => {
  const storage = createFakeStorage();
  const store = createMiniGamesSessionStore(storage);

  assert.strictEqual(await store.finalizeAbandonedSessionIfAny(), null, 'no session yet, nothing to finalize');

  await store.save({
    sessionId: 'sid-1',
    userId: 'uid-1',
    startedAt: 1000,
    games: [
      { gameId: 'follow-path', gameName: 'Suis le chemin', timestamp: 1500, completed: true, skipped: false, duration: 500, data: { dragPrecision: 0.9 } },
      null,
      null,
      null,
    ],
  });

  const loaded = await store.load();
  assert.strictEqual(loaded.sessionId, 'sid-1');
  assert.strictEqual(loaded.games.filter(Boolean).length, 1);

  const aggregate = await store.finalizeAbandonedSessionIfAny();
  assert.strictEqual(aggregate.games.length, 4);
  assert.strictEqual(aggregate.games[0].completed, true);
  for (let i = 1; i < 4; i++) {
    assert.strictEqual(aggregate.games[i].completed, false);
    assert.strictEqual(aggregate.games[i].skipped, true);
    assert.deepStrictEqual(aggregate.games[i].data, {});
    assert.strictEqual(aggregate.games[i].duration, 0);
  }

  assert.strictEqual(await store.load(), null, 'session must be cleared after finalizing');
  assert.strictEqual(await store.finalizeAbandonedSessionIfAny(), null, 'finalizing twice must be a no-op');

  console.log('miniGamesSessionStore.check.js: OK');
})();
