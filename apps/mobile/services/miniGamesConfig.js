/**
 * NAVI — what the onboarding measures, and what it looks like doing it.
 *
 * These are two different lists on purpose, and conflating them is the mistake
 * this comment exists to prevent.
 *
 * `MINI_GAMES` is the DATA CONTRACT: one entry per envelope in a session.
 * `aggregateSession` asserts the count, the backend's
 * `parsers/mini_games.py` and `Agent4/parsers/game_telemetry.py` look each id
 * up by name, `NaviCapabilitySync` mirrors that lookup on-device, and the
 * capability rows in the database are keyed off what they find. Changing an id
 * here is a migration, not a rename.
 *
 * `CHALLENGES` is the PRESENTATION: what the user is actually walked through.
 * The glass redesign put three challenges on screen rather than four games,
 * because reading a sentence and then finding the shape it describes is one
 * activity from the player's side — you cannot do the second half without
 * having done the first. It still produces both measurements, so the contract
 * above is untouched: `Défi visuel` emits a `reading-challenge` envelope AND a
 * `pattern-detective` envelope.
 *
 * A challenge's `games` array is exactly the set of envelopes its component
 * hands back, and every id in `MINI_GAMES` must appear in exactly one of them.
 */

const MINI_GAMES = [
  { id: 'follow-path', name: 'Suis le chemin' },
  { id: 'reading-challenge', name: 'Défi de lecture' },
  { id: 'pattern-detective', name: 'Détective de motifs' },
  { id: 'tilt-labyrinth', name: 'Labyrinthe à bascule' },
];

const CHALLENGES = [
  { id: 'follow-path', name: 'Suis le chemin', games: ['follow-path'] },
  { id: 'glass-balance', name: 'Équilibre du verre', games: ['tilt-labyrinth'] },
  { id: 'visual', name: 'Défi visuel', games: ['reading-challenge', 'pattern-detective'] },
];

module.exports = { MINI_GAMES, CHALLENGES };
