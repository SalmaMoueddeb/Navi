/**
 * NAVI — durable outbox for everything that must reach the backend.
 *
 * Until now, a mini-game session and every capability sample were fire-and-
 * forget: one `fetch`, response ignored, failure swallowed. On a phone that is
 * the same as not sending them. The user who most needs this profile built is
 * the one on a weak connection.
 *
 * Four decisions worth knowing before changing anything here:
 *
 * THE IDEMPOTENCY KEY IS MINTED ONCE, AT ENQUEUE. Never on retry. A retry that
 * follows a timeout which had actually succeeded is the normal case on mobile,
 * and a fresh key on each attempt would make the server count the same session
 * twice — which is exactly what the key exists to prevent.
 *
 * A RETRYABLE FAILURE STOPS THE WHOLE FLUSH. If the network is down, the second
 * item will fail for the same reason as the first. Walking the rest of the
 * queue to prove it wastes radio time and battery, and reordering sends would
 * break the "later sample supersedes earlier" assumption below.
 *
 * DEDUPE COLLAPSES SUPERSEDED SAMPLES, NEVER SESSIONS. Two queued capability
 * syncs mean the older one is already wrong — the newer reading is the truth,
 * and sending both just makes the server do the work twice. Mini-game sessions
 * carry no dedupe key, because each is a separate event that must land.
 *
 * NO SESSION IS NOT A FAILURE. The mini-games now run before login, so items
 * are legitimately queued with nobody signed in. Those wait rather than being
 * dropped, and `claimAnonymous` re-stamps them once the user has an account.
 *
 * Storage is injected so this runs under plain Node for its check script, the
 * same convention as createMiniGamesSessionStore.
 */

const { generateUuidV4 } = require('./uuid');

const QUEUE_STORAGE_KEY = '@navi/sync_queue';
const SCHEMA_VERSION = 1;

// A week is long enough to cover a holiday with no signal, and short enough
// that stale behavioural data never lands looking like it is current.
const MAX_AGE_MS = 7 * 86400000;

// Bounded so a month offline cannot grow one AsyncStorage key without limit.
// Oldest go first: newer readings describe the user better than older ones.
const MAX_ENTRIES = 200;

const ANONYMOUS_USER_ID = 'anonymous';

function createNaviSyncQueue({ storage, send, now = () => Date.now(), logger = console } = {}) {
  if (!storage) throw new Error('createNaviSyncQueue requires a storage');

  let flushing = false;

  async function readAll() {
    try {
      const raw = await storage.getItem(QUEUE_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!parsed || parsed.schemaVersion !== SCHEMA_VERSION) return [];
      return Array.isArray(parsed.entries) ? parsed.entries : [];
    } catch (e) {
      logger.debug?.('[SyncQueue] read error:', e.message);
      return [];
    }
  }

  async function writeAll(entries) {
    await storage.setItem(
      QUEUE_STORAGE_KEY,
      JSON.stringify({ schemaVersion: SCHEMA_VERSION, entries })
    );
  }

  function prune(entries) {
    const cutoff = now() - MAX_AGE_MS;
    const fresh = entries.filter((entry) => entry && entry.enqueuedAt >= cutoff);
    return fresh.length > MAX_ENTRIES ? fresh.slice(fresh.length - MAX_ENTRIES) : fresh;
  }

  /**
   * Queue one request.
   *
   * `dedupeKey` replaces any pending entry with the same key — use it for
   * readings where only the latest matters, and leave it unset for events that
   * each have to land on their own.
   */
  async function enqueue({ path, body, method = 'POST', dedupeKey = null, requiresAuth = true }) {
    if (!path) throw new Error('enqueue requires a path');

    const entries = prune(await readAll());
    const kept = dedupeKey ? entries.filter((entry) => entry.dedupeKey !== dedupeKey) : entries;

    const entry = {
      id: generateUuidV4(),
      idempotencyKey: generateUuidV4(),
      path,
      method,
      body,
      dedupeKey,
      requiresAuth,
      enqueuedAt: now(),
      attempts: 0,
    };

    kept.push(entry);
    await writeAll(prune(kept));
    return entry;
  }

  /**
   * Try to drain the queue.
   *
   * Returns a summary rather than throwing: a flush failing is an ordinary
   * outcome that must never surface as an error to the screen that triggered it.
   */
  async function flush({ signedIn = true } = {}) {
    if (flushing) return { sent: 0, dropped: 0, remaining: null, skipped: 'alreadyFlushing' };
    flushing = true;

    let sent = 0;
    let dropped = 0;

    try {
      let entries = prune(await readAll());
      if (!entries.length) return { sent, dropped, remaining: 0 };

      const remaining = [];
      let networkDown = false;

      for (const entry of entries) {
        if (networkDown) {
          remaining.push(entry);
          continue;
        }
        // Hold anything needing a signature until there is one to give.
        if (entry.requiresAuth && !signedIn) {
          remaining.push(entry);
          continue;
        }

        try {
          await send({
            path: entry.path,
            method: entry.method,
            body: entry.body,
            idempotencyKey: entry.idempotencyKey,
          });
          sent += 1;
        } catch (e) {
          const retryable = e && e.retryable !== false;
          if (e && e.status === 401) {
            // The token expired mid-flush. Keep the item and stop; a refreshed
            // session will flush it, and hammering on will only repeat the 401.
            remaining.push(entry);
            networkDown = true;
          } else if (retryable) {
            remaining.push({ ...entry, attempts: entry.attempts + 1 });
            networkDown = true;
          } else {
            // The server will never accept this payload. Keeping it would block
            // the queue behind an item that can never drain.
            dropped += 1;
            logger.debug?.(`[SyncQueue] dropped ${entry.path}: ${e && e.message}`);
          }
        }
      }

      await writeAll(remaining);
      return { sent, dropped, remaining: remaining.length };
    } catch (e) {
      logger.debug?.('[SyncQueue] flush error:', e.message);
      return { sent, dropped, remaining: null };
    } finally {
      flushing = false;
    }
  }

  /**
   * Attach queued pre-login work to the account that just signed in.
   *
   * The mini-games run before authentication, so their results sit in the queue
   * stamped `anonymous`. Without this they would either be dropped — making the
   * user replay the games — or land under a user id that does not exist.
   */
  async function claimAnonymous(userId) {
    if (!userId || userId === ANONYMOUS_USER_ID) return 0;

    const entries = await readAll();
    let claimed = 0;

    const updated = entries.map((entry) => {
      if (!entry || !entry.body || entry.body.userId !== ANONYMOUS_USER_ID) return entry;
      claimed += 1;
      return { ...entry, body: { ...entry.body, userId } };
    });

    if (claimed) await writeAll(updated);
    return claimed;
  }

  async function size() {
    return (await readAll()).length;
  }

  async function clear() {
    await storage.removeItem(QUEUE_STORAGE_KEY);
  }

  return { enqueue, flush, claimAnonymous, size, clear };
}

module.exports = {
  createNaviSyncQueue,
  QUEUE_STORAGE_KEY,
  SCHEMA_VERSION,
  MAX_AGE_MS,
  MAX_ENTRIES,
  ANONYMOUS_USER_ID,
};
