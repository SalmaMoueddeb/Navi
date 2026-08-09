/**
 * NAVI — cached user profile summary for the browser planner.
 *
 * Agent 8 previously received no profile. This module reads the same
 * AsyncStorage keys the adaptation provider writes so the plan request can
 * include a compact user_profile without a network round-trip mid-loop.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

const ADAPTATION_KEY = '@navi/adaptation';
const PREFERENCES_KEY = '@navi/preferences';

let memoryCache = null;
let memoryAt = 0;
const CACHE_MS = 30_000;

/**
 * Compact profile for /browser/plan. Never throws.
 * @returns {Promise<object|null>}
 */
export async function getPlannerProfileSummary() {
  const now = Date.now();
  if (memoryCache && now - memoryAt < CACHE_MS) {
    return memoryCache;
  }
  try {
    const [adaptRaw, prefsRaw] = await Promise.all([
      AsyncStorage.getItem(ADAPTATION_KEY),
      AsyncStorage.getItem(PREFERENCES_KEY),
    ]);
    const adaptation = adaptRaw ? JSON.parse(adaptRaw) : null;
    const preferences = prefsRaw ? JSON.parse(prefsRaw) : null;

    // Capabilities may live on the user-state agent when available.
    let capabilities = {};
    try {
      const { getSharedNaviUserStateAgent } = require('@/services/NaviUserStateAgent');
      const agent = getSharedNaviUserStateAgent?.();
      const caps = agent?.getCapabilities?.() || agent?.capabilities || [];
      if (Array.isArray(caps)) {
        for (const c of caps) {
          if (c?.name) {
            capabilities[c.name] = {
              value: typeof c.value === 'number' ? c.value : null,
              trend: c.trend || null,
            };
          }
        }
      }
    } catch {
      capabilities = {};
    }

    const summary = {
      capabilities,
      adaptation: adaptation && typeof adaptation === 'object' ? adaptation : {},
      preferences: preferences && typeof preferences === 'object' ? preferences : {},
      interaction_style: {
        prefers_voice: preferences?.voicePreferred === true,
      },
    };
    memoryCache = summary;
    memoryAt = now;
    return summary;
  } catch {
    return null;
  }
}

export function clearPlannerProfileCache() {
  memoryCache = null;
  memoryAt = 0;
}
