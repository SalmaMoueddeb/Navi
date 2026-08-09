/**
 * NAVI — asking the server to rewrite the page around the user.
 *
 * DETERMINISTIC FIRST. Known consent banners (Didomi, Tarteaucitron, …) are
 * removed on-device before any model call — instant, offline, zero tokens.
 *
 * CACHE. Per origin, 7 days, keyed by a hash of the active profile so a
 * different person (or post-mini-game profile) never reuses the wrong CSS.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

import { naviRequest } from '@/lib/naviApi';
import { prepareSnapshot } from '@/services/NaviPageAnalysis';
import { deterministicClutter } from '@/services/calculations/pageClutter';
import { applySiteRules, pathnameOf } from '@/services/calculations/siteRulesMerge';
import {
  shouldBlockAdaptation,
  setAdaptationHiddenSelectors,
} from '@/services/adaptationAgentGate';

const PREF_PREFIX = '@navi/adapt/';
const CACHE_PREFIX = '@navi/adapt-cache/';
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** The part of a URL a person means when they say "this site". */
export function originOf(url) {
  const text = String(url || '').trim();
  if (!text) return '';
  const withoutScheme = text.replace(/^[a-z]+:\/\//i, '');
  return withoutScheme.split('/')[0].toLowerCase();
}

/**
 * Stable fingerprint of the profile bits that change what adaptation should do.
 */
export function profileHashFor(tokens = {}, capabilities = []) {
  const font = Number(tokens.fontScale) || 1;
  const touch = Number(tokens.minTouchTarget) || 44;
  const contrast =
    tokens.highContrast === true || tokens.contrast === 'high' ? 'h' : 'n';
  const motion = tokens.reduceMotion ? '1' : '0';
  const caps = (Array.isArray(capabilities) ? capabilities : [])
    .filter((c) => c && c.name)
    .map((c) => `${c.name}:${Number(c.value).toFixed(2)}`)
    .sort()
    .join('|');
  return `${font}|${touch}|${contrast}|${motion}|${caps}`.slice(0, 200);
}

/** True when Adapter would visibly restyle the page (reading floor always does). */
export function profileWouldRestyle(tokens = {}) {
  // Reading mode is the default for Adapter — always something to see.
  if (tokens.readingMode !== false) return true;
  const font = Number(tokens.fontScale) || 1;
  const touch = Number(tokens.minTouchTarget) || 44;
  return (
    font > 1 ||
    touch > 44 ||
    tokens.highContrast === true ||
    tokens.contrast === 'high' ||
    !!tokens.reduceMotion
  );
}

export async function adaptationPreferenceFor(url) {
  const origin = originOf(url);
  if (!origin) return null;
  try {
    return await AsyncStorage.getItem(PREF_PREFIX + origin);
  } catch {
    return null;
  }
}

export async function rememberAdaptationChoice(url, choice) {
  const origin = originOf(url);
  if (!origin) return;
  try {
    await AsyncStorage.setItem(PREF_PREFIX + origin, choice === 'on' ? 'on' : 'off');
  } catch {
    /* preference miss costs one tap */
  }
}

function cacheKeyFor(origin, pathname, profileHash) {
  const path = String(pathname || '/').slice(0, 120);
  return `${origin}|${path}|${profileHash}`;
}

async function readCache(origin, pathname, profileHash) {
  if (!origin || !profileHash) return null;
  const key = cacheKeyFor(origin, pathname, profileHash);
  try {
    const raw = await AsyncStorage.getItem(CACHE_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.profileHash !== profileHash) return null;
    if (!parsed.at || Date.now() - parsed.at > CACHE_TTL_MS) return null;
    if (!parsed.adaptation || typeof parsed.adaptation !== 'object') return null;
    return parsed.adaptation;
  } catch {
    return null;
  }
}

async function writeCache(origin, pathname, profileHash, adaptation) {
  if (!origin || !profileHash || !adaptation) return;
  const key = cacheKeyFor(origin, pathname, profileHash);
  try {
    await AsyncStorage.setItem(
      CACHE_PREFIX + key,
      JSON.stringify({ adaptation, profileHash, at: Date.now() })
    );
  } catch {
    /* cache miss is fine */
  }
}

/**
 * Merge model hides with the deterministic pass (union, deterministic first).
 */
export function mergePageHides(deterministicSelectors, modelAdaptation) {
  const model = modelAdaptation && typeof modelAdaptation === 'object' ? modelAdaptation : {};
  const modelHides = Array.isArray(model.elementsToHideSelectors)
    ? model.elementsToHideSelectors
    : [];
  const seen = new Set();
  const hides = [];
  for (const sel of [...(deterministicSelectors || []), ...modelHides]) {
    const text = String(sel || '').trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    hides.push(text);
    if (hides.length >= 40) break;
  }
  return {
    simplifiedSummary: String(model.simplifiedSummary || ''),
    pageOutline: Array.isArray(model.pageOutline) ? model.pageOutline : [],
    readingLevel: model.readingLevel || 'standard',
    layout: model.layout || {
      columns: 1,
      hideNonEssential: true,
      largeButtons: false,
      increasedSpacing: false,
    },
    cssOverrides: String(model.cssOverrides || ''),
    elementsToHideSelectors: hides,
    siteRules:
      model.siteRules && typeof model.siteRules === 'object' ? model.siteRules : undefined,
  };
}

/**
 * Local-only adaptation from the clutter map — no network.
 */
export function localClutterAdaptation(blocks) {
  const { selectors } = deterministicClutter(blocks);
  return {
    simplifiedSummary: '',
    pageOutline: [],
    readingLevel: 'standard',
    layout: {
      columns: 1,
      hideNonEssential: true,
      largeButtons: false,
      increasedSpacing: false,
    },
    cssOverrides: '',
    elementsToHideSelectors: selectors,
  };
}

/**
 * Snapshot + optional clutter map -> adaptation (cache → model → merge).
 *
 * @param {object} snapshot from the WebView
 * @param {object} [opts]
 * @param {Array<object>} [opts.clutterMap]
 * @param {Array<object>} [opts.featureMap]
 * @param {object} [opts.tokens]
 * @param {Array} [opts.capabilities]
 */
export async function adaptPage(snapshot, opts = {}) {
  // Phase 8: never restyle the page while the browser agent owns the WebView.
  const gate = shouldBlockAdaptation();
  if (gate.blocked && !opts.forceWhileAgent) {
    return { ok: false, reason: gate.reason, message: gate.message };
  }

  const prepared = prepareSnapshot(snapshot);
  if (!prepared.ok) {
    return { ok: false, reason: prepared.reason };
  }

  const clutterMap = Array.isArray(opts.clutterMap) ? opts.clutterMap : [];
  const featureMap = Array.isArray(opts.featureMap) ? opts.featureMap : [];
  const local = localClutterAdaptation(clutterMap);
  const origin = originOf(prepared.url);
  const pathname = pathnameOf(prepared.url);
  const hash = profileHashFor(opts.tokens || {}, opts.capabilities || []);

  const cached = await readCache(origin, pathname, hash);
  if (cached) {
    const modelForMerge =
      clutterMap.length === 0
        ? { ...cached, elementsToHideSelectors: [] }
        : cached;
    const merged = mergePageHides(local.elementsToHideSelectors, modelForMerge);
    const adaptation = applySiteRules(merged, prepared.url);
    setAdaptationHiddenSelectors(adaptation?.elementsToHideSelectors || []);
    return {
      ok: true,
      adaptation,
      fromCache: true,
      local,
      mapEmpty: clutterMap.length === 0,
    };
  }

  try {
    // Always send clutter_map (array). Empty = fail-closed on the server:
    // no invented nav/aside hides. Omitting the field would reopen that hole.
    const clientCaps = (opts.capabilities || []).slice(0, 20);
    const body = {
      url: prepared.url || '',
      html: prepared.html,
      clutter_map: clutterMap.slice(0, 40),
      feature_map: featureMap.slice(0, 40),
      tokens: opts.tokens || {},
    };
    // Omit when empty so /web/adapt keeps database.get_capabilities() measurements.
    if (clientCaps.length) {
      body.capabilities = clientCaps;
    }
    const adaptation = await naviRequest('/api/v1/web/adapt', {
      method: 'POST',
      body,
      timeoutMs: 20000,
    });
    // Empty map: keep model CSS/summary but never trust model hides off-map.
    const modelForMerge =
      clutterMap.length === 0
        ? { ...adaptation, elementsToHideSelectors: [] }
        : adaptation;
    const merged = mergePageHides(local.elementsToHideSelectors, modelForMerge);
    const withRules = applySiteRules(merged, prepared.url);
    await writeCache(origin, pathname, hash, adaptation);
    setAdaptationHiddenSelectors(withRules?.elementsToHideSelectors || []);
    return {
      ok: true,
      adaptation: withRules,
      fromCache: false,
      local,
      mapEmpty: clutterMap.length === 0,
    };
  } catch (error) {
    // Model failed — still return the deterministic pass so banners disappear.
    if (local.elementsToHideSelectors.length) {
      const localWithRules = applySiteRules(local, prepared.url, true);
      setAdaptationHiddenSelectors(localWithRules.elementsToHideSelectors);
      return {
        ok: true,
        adaptation: localWithRules,
        fromCache: false,
        localOnly: true,
        reason: 'unavailable',
        status: error?.status ?? null,
      };
    }
    return {
      ok: false,
      reason: 'unavailable',
      status: error?.status ?? null,
    };
  }
}

/** What to tell the user when it did not work. Short, and about the page. */
export function adaptationFailureMessage(reason) {
  switch (reason) {
    case 'no_html':
    case 'empty_after_redaction':
      return "Cette page n'est pas encore lisible par Navi — réessayez quand elle a fini de charger.";
    case 'redaction_incomplete':
      return 'Cette page contient des informations personnelles, Navi préfère ne pas l’envoyer.';
    case 'noop':
      return "Rien d'évident à masquer — la page est déjà claire.";
    case 'agent_running':
      return 'Navi travaille sur cette page. Arrêtez la tâche avant d’adapter l’affichage.';
    case 'local_only':
    case 'degraded':
      return 'Adaptation basique appliquée — le service avancé est temporairement indisponible.';
    default:
      return "Navi n'a pas pu adapter cette page pour le moment.";
  }
}
