const assert = require('assert');
const { createNaviSyncQueue, MAX_AGE_MS, MAX_ENTRIES } = require('../NaviSyncQueue');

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

function createRecorder(behaviour = () => {}) {
  const calls = [];
  return {
    calls,
    async send(request) {
      calls.push(request);
      await behaviour(request, calls.length);
    },
  };
}

function failure(message, { status = null, retryable = true } = {}) {
  const error = new Error(message);
  error.status = status;
  error.retryable = retryable;
  return error;
}

const quiet = { debug() {} };

(async () => {
  // --- a clean flush sends everything, in order ------------------------------
  {
    const storage = createFakeStorage();
    const recorder = createRecorder();
    const queue = createNaviSyncQueue({ storage, send: recorder.send, logger: quiet });

    await queue.enqueue({ path: '/api/v1/mini-games', body: { sessionId: 'a' } });
    await queue.enqueue({ path: '/api/v1/capabilities/sync', body: { n: 1 } });
    assert.strictEqual(await queue.size(), 2);

    const result = await queue.flush({ signedIn: true });
    assert.strictEqual(result.sent, 2);
    assert.strictEqual(result.remaining, 0);
    assert.deepStrictEqual(
      recorder.calls.map((c) => c.path),
      ['/api/v1/mini-games', '/api/v1/capabilities/sync'],
      'FIFO order preserved'
    );
    assert.strictEqual(await queue.size(), 0);
  }

  // --- the idempotency key survives a retry ---------------------------------
  // The whole point of the key: a retry after a timeout that had actually
  // succeeded must be recognisable to the server as the same request.
  {
    const storage = createFakeStorage();
    const recorder = createRecorder((_request, callNumber) => {
      if (callNumber === 1) throw failure('Timeout');
    });
    const queue = createNaviSyncQueue({ storage, send: recorder.send, logger: quiet });

    await queue.enqueue({ path: '/api/v1/mini-games', body: { sessionId: 'a' } });
    const first = await queue.flush({ signedIn: true });
    assert.strictEqual(first.sent, 0);
    assert.strictEqual(first.remaining, 1, 'a retryable failure keeps the item');

    const second = await queue.flush({ signedIn: true });
    assert.strictEqual(second.sent, 1);
    assert.strictEqual(
      recorder.calls[0].idempotencyKey,
      recorder.calls[1].idempotencyKey,
      'the retry reuses the original key — a new one would double-count the session'
    );
  }

  // --- a retryable failure halts the flush ----------------------------------
  {
    const storage = createFakeStorage();
    const recorder = createRecorder(() => {
      throw failure('Network request failed');
    });
    const queue = createNaviSyncQueue({ storage, send: recorder.send, logger: quiet });

    await queue.enqueue({ path: '/a', body: {} });
    await queue.enqueue({ path: '/b', body: {} });
    await queue.enqueue({ path: '/c', body: {} });

    const result = await queue.flush({ signedIn: true });
    assert.strictEqual(recorder.calls.length, 1, 'stops after the first failure rather than hammering');
    assert.strictEqual(result.remaining, 3, 'nothing is lost');
  }

  // --- a permanent failure is dropped, and does not block the queue ---------
  {
    const storage = createFakeStorage();
    const recorder = createRecorder((request) => {
      if (request.path === '/bad') throw failure('Unprocessable', { status: 422, retryable: false });
    });
    const queue = createNaviSyncQueue({ storage, send: recorder.send, logger: quiet });

    await queue.enqueue({ path: '/bad', body: {} });
    await queue.enqueue({ path: '/good', body: {} });

    const result = await queue.flush({ signedIn: true });
    assert.strictEqual(result.dropped, 1);
    assert.strictEqual(result.sent, 1, 'the good item still goes — a 422 must not block the queue');
    assert.strictEqual(result.remaining, 0);
  }

  // --- a 401 mid-flush holds the item rather than dropping it ---------------
  {
    const storage = createFakeStorage();
    const recorder = createRecorder(() => {
      throw failure('Not signed in', { status: 401, retryable: false });
    });
    const queue = createNaviSyncQueue({ storage, send: recorder.send, logger: quiet });

    await queue.enqueue({ path: '/api/v1/mini-games', body: {} });
    const result = await queue.flush({ signedIn: true });
    assert.strictEqual(result.dropped, 0, 'an expired token is not a bad payload');
    assert.strictEqual(result.remaining, 1);
  }

  // --- nothing needing auth is sent before login ----------------------------
  {
    const storage = createFakeStorage();
    const recorder = createRecorder();
    const queue = createNaviSyncQueue({ storage, send: recorder.send, logger: quiet });

    await queue.enqueue({ path: '/api/v1/mini-games', body: {}, requiresAuth: true });
    await queue.enqueue({ path: '/api/v1/public', body: {}, requiresAuth: false });

    const result = await queue.flush({ signedIn: false });
    assert.strictEqual(result.sent, 1, 'the unauthenticated route still goes');
    assert.strictEqual(result.remaining, 1, 'the authenticated one waits for a session');
    assert.deepStrictEqual(recorder.calls.map((c) => c.path), ['/api/v1/public']);
  }

  // --- dedupe collapses superseded readings ---------------------------------
  {
    const storage = createFakeStorage();
    const recorder = createRecorder();
    const queue = createNaviSyncQueue({ storage, send: recorder.send, logger: quiet });

    await queue.enqueue({ path: '/api/v1/capabilities/sync', body: { v: 1 }, dedupeKey: 'caps' });
    await queue.enqueue({ path: '/api/v1/capabilities/sync', body: { v: 2 }, dedupeKey: 'caps' });
    assert.strictEqual(await queue.size(), 1, 'the older reading is already wrong — only the latest is kept');

    await queue.flush({ signedIn: true });
    assert.strictEqual(recorder.calls[0].body.v, 2);
  }

  // --- sessions without a dedupe key are never collapsed --------------------
  {
    const storage = createFakeStorage();
    const queue = createNaviSyncQueue({ storage, send: async () => {}, logger: quiet });

    await queue.enqueue({ path: '/api/v1/mini-games', body: { sessionId: 'a' } });
    await queue.enqueue({ path: '/api/v1/mini-games', body: { sessionId: 'b' } });
    assert.strictEqual(await queue.size(), 2, 'each session is its own event and must land');
  }

  // --- claiming anonymous work on sign-in -----------------------------------
  {
    const storage = createFakeStorage();
    const recorder = createRecorder();
    const queue = createNaviSyncQueue({ storage, send: recorder.send, logger: quiet });

    await queue.enqueue({ path: '/api/v1/mini-games', body: { userId: 'anonymous', sessionId: 'a' } });
    const claimed = await queue.claimAnonymous('real-user-id');
    assert.strictEqual(claimed, 1);

    await queue.flush({ signedIn: true });
    assert.strictEqual(
      recorder.calls[0].body.userId,
      'real-user-id',
      'games played before login attach to the account, so they are never replayed'
    );
  }

  // --- age and size bounds --------------------------------------------------
  {
    const storage = createFakeStorage();
    let clock = 1_000_000_000_000;
    const queue = createNaviSyncQueue({
      storage,
      send: async () => {},
      now: () => clock,
      logger: quiet,
    });

    await queue.enqueue({ path: '/old', body: {} });
    clock += MAX_AGE_MS + 1;
    await queue.enqueue({ path: '/new', body: {} });
    assert.strictEqual(await queue.size(), 1, 'stale behavioural data must not land looking current');
  }

  {
    const storage = createFakeStorage();
    const queue = createNaviSyncQueue({ storage, send: async () => {}, logger: quiet });
    for (let i = 0; i < MAX_ENTRIES + 10; i++) {
      await queue.enqueue({ path: `/n/${i}`, body: { i } });
    }
    assert.strictEqual(await queue.size(), MAX_ENTRIES, 'the queue is bounded');
  }

  console.log('naviSyncQueue.check.js — all assertions passed');
})();
