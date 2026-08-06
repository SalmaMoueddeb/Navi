const assert = require('assert');
const {
  buildGameEnvelope,
  buildSkipEnvelope,
  buildCompleteEnvelope,
  aggregateSession,
} = require('../MiniGamesResultsService');
const { CHALLENGES, MINI_GAMES } = require('../miniGamesConfig');

assert.strictEqual(MINI_GAMES.length, 4);
assert.deepStrictEqual(
  MINI_GAMES.map((g) => g.id),
  ['follow-path', 'reading-challenge', 'pattern-detective', 'tilt-labyrinth']
);

// --- every game is reachable from exactly one challenge ----------------------
// The redesign put three challenges on screen in front of four envelopes, and
// the orchestrator fills an envelope only when the challenge that owns it says
// so. A game id missing from `CHALLENGES` therefore does not crash: it quietly
// reports as SKIPPED in every session forever, and the capability it feeds
// simply stops being measured. That is the failure this assertion exists to
// make loud, because nothing else downstream can tell "nobody played it" from
// "nobody was ever asked to".
{
  const routed = CHALLENGES.flatMap((c) => c.games);
  assert.deepStrictEqual(
    [...routed].sort(),
    MINI_GAMES.map((g) => g.id).sort(),
    'every MINI_GAMES id must be claimed by exactly one challenge'
  );
  assert.strictEqual(new Set(routed).size, routed.length, 'a game id is claimed by more than one challenge');
  CHALLENGES.forEach((c) => {
    assert.ok(c.id && c.name && Array.isArray(c.games) && c.games.length > 0, `challenge ${c.id} is malformed`);
  });
}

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
