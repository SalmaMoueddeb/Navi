/**
 * NAVI — the app's single sync queue instance.
 *
 * `NaviSyncQueue` is deliberately pure and storage-injected so it can be tested
 * under plain Node. This file is the React Native half: it binds that queue to
 * AsyncStorage and to `naviApi`, and decides when a flush is worth attempting.
 *
 * WHY FLUSH ON FOREGROUND. There is no reliable "the network came back" event
 * without adding a connectivity dependency, but coming back to the app is both
 * a good proxy and the moment when a successful sync matters most. Combined
 * with the flush after every enqueue, a phone that regains signal while in use
 * drains within one send.
 *
 * NOTHING HERE THROWS. Sync failing is an ordinary outcome. A screen that
 * finished a mini-game must never see an error because the network was down.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState } from 'react-native';

import { hasSession, naviRequest } from '@/lib/naviApi';
import { naviConfig } from '@/lib/naviConfig';
import { createNaviSyncQueue } from '@/services/NaviSyncQueue';

const queue = createNaviSyncQueue({
  storage: AsyncStorage,
  send: ({ path, method, body, idempotencyKey }) =>
    naviRequest(path, { method, body, idempotencyKey, maxRetries: 0 }),
});

let appStateSubscription = null;

/**
 * Try to drain the queue. Safe to call at any time, from anywhere.
 *
 * Skipped entirely when no backend is configured — a build without
 * EXPO_PUBLIC_NAVI_API_URL should not spend battery proving it.
 */
export async function flushNaviSync() {
  if (!naviConfig.isConfigured) return { sent: 0, dropped: 0, remaining: null };
  try {
    return await queue.flush({ signedIn: await hasSession() });
  } catch {
    return { sent: 0, dropped: 0, remaining: null };
  }
}

/**
 * Queue one request and immediately try to send it.
 *
 * The queue is the durable path, not a fallback: an item is persisted before
 * the first attempt, so a process kill mid-send cannot lose it.
 */
export async function enqueueSync(request) {
  try {
    await queue.enqueue(request);
  } catch {
    // A storage write failing is not worth surfacing; the next enqueue retries.
    return;
  }
  flushNaviSync();
}

/**
 * Attach work queued before sign-in to the account that just signed in, then
 * flush. Called from the auth transition — see app/_layout.js.
 */
export async function claimAnonymousSync(userId) {
  try {
    const claimed = await queue.claimAnonymous(userId);
    if (claimed) await flushNaviSync();
    return claimed;
  } catch {
    return 0;
  }
}

export function startNaviSync() {
  if (appStateSubscription) return;
  appStateSubscription = AppState.addEventListener('change', (next) => {
    if (next === 'active') flushNaviSync();
  });
  flushNaviSync();
}

export function stopNaviSync() {
  appStateSubscription?.remove();
  appStateSubscription = null;
}

export { queue as naviSyncQueue };
