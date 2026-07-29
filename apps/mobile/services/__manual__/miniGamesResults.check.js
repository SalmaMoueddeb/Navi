const assert = require('assert');
const {
  buildGameEnvelope,
  buildSkipEnvelope,
  buildCompleteEnvelope,
  aggregateSession,
} = require('../MiniGamesResultsService');
const { MINI_GAMES } = require('../miniGamesConfig');

assert.strictEqual(MINI_GAMES.length, 4);
assert.deepStrictEqual(
  MINI_GAMES.map((g) => g.id),
  ['follow-path', 'reading-challenge', 'pattern-detective', 'tilt-labyrinth']
);

const skip = buildSkipEnvelope('follow-path', 'Suis le chemin', 1234);
assert.strictEqual(skip.completed, false);
assert.strictEqual(skip.skipped, true);
assert.deepStrictEqual(skip.data, {});
assert.strictEqual(skip.duration, 1234);
assert.strictEqual(typeof skip.timestamp, 'number');

const complete = buildCompleteEnvelope('reading-challenge', 'Défi de lecture', 5000, { accuracy: 0.8 });
assert.strictEqual(complete.completed, true);
assert.strictEqual(complete.skipped, false);
assert.deepStrictEqual(complete.data, { accuracy: 0.8 });

const generic = buildGameEnvelope('pattern-detective', 'Détective de motifs', {
  completed: true,
  skipped: false,
  duration: 999,
  data: { foundRatio: 1 },
});
assert.strictEqual(generic.gameId, 'pattern-detective');

const fourGames = [skip, complete, generic, buildSkipEnvelope('tilt-labyrinth', 'Labyrinthe à bascule', 0)];
const aggregate = aggregateSession({
  sessionId: 'sid',
  userId: 'uid',
  startedAt: 1000,
  completedAt: 2000,
  games: fourGames,
});
assert.strictEqual(aggregate.games.length, 4);

assert.throws(() => aggregateSession({ sessionId: 's', userId: 'u', startedAt: 1, completedAt: 2, games: [skip, complete] }));

console.log('miniGamesResults.check.js: OK');
