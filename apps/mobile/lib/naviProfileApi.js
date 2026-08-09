/**
 * NAVI — profile, preferences and adaptation calls.
 *
 * A thin layer over naviApi whose only real job is deciding which calls are
 * allowed to fail silently. Reads are: a profile that will not load should
 * leave the cached one in place, not blank the interface. Writes are queued,
 * because a preference the user just set must survive a dead network.
 */

import { naviRequest } from '@/lib/naviApi';
import { naviConfig } from '@/lib/naviConfig';
import { enqueueSync } from '@/services/naviSyncClient';

/**
 * Read something, or null.
 *
 * Never throws: every caller of this is on a render path where the correct
 * response to "the server is unreachable" is to keep showing what we already
 * had.
 */
export async function naviApiSafeGet(path) {
  if (!naviConfig.isConfigured) return null;
  try {
    return await naviRequest(path, { method: 'GET', body: null, maxRetries: 1 });
  } catch {
    return null;
  }
}

/**
 * Persist preferences.
 *
 * Queued rather than awaited: the caller has already applied the change
 * locally, and a preference is not worth blocking a screen on. Deduped, because
 * dragging a text-size slider produces a burst of intermediate values and only
 * the one the user settled on matters.
 */
export function patchPreferences(preferences) {
  enqueueSync({
    path: '/api/v1/profile/me/preferences',
    method: 'PATCH',
    body: { preferences },
    dedupeKey: 'profile:preferences',
  });
}

/**
 * Record the user's answer to an adaptation proposal.
 *
 * Not deduped and not collapsed: a refusal is a decision the server needs so it
 * can stop re-proposing the same change. Losing one would mean nagging someone
 * who already said no.
 */
export function respondToAdaptation({ profile_id, decision }) {
  if (!profile_id || !decision) return;
  enqueueSync({
    path: '/api/v1/adaptation/respond',
    method: 'POST',
    body: { profile_id, decision },
  });
}
