/**
 * NAVI — which sites this person actually uses.
 *
 * WHY THIS EXISTS. The browser home screen used to offer a fixed grid called
 * "Sites populaires": YouTube, Facebook, Twitter, Instagram, Amazon, GitHub. It
 * was popular in general and not necessarily to anybody in particular, so for a
 * user whose week is demarches.gouv.fr and ameli.fr it was eight tiles of
 * nothing. This records where they actually go, so the home screen can offer
 * that instead.
 *
 * RANKED BY COUNT, TIE-BROKEN BY RECENCY. A pure count pins whatever was opened
 * most in the first week to the top of the screen forever; recency alone makes
 * the grid reshuffle after every visit, so the tile you are reaching for moves
 * while your thumb is travelling. Count decides, recency only separates equals.
 *
 * ONE ENTRY PER HOST, not per URL. Ten different Wikipedia articles are one
 * site to a person, and ten tiles to naive code.
 *
 * IT IS NOT SYNCED AND NOT SENT ANYWHERE. This is a local convenience: it lives
 * in AsyncStorage on the device, it is never queued for upload, and clearing it
 * costs the user nothing but the ordering of a grid.
 */

const KEY = '@navi/site_usage';

/** Above this many hosts, the coldest are dropped so storage cannot grow forever. */
const MAX_HOSTS = 60;

let cache = null;
let saveTimer = null;
const listeners = new Set();

/**
 * `https://www.youtube.com/watch?v=x` → `youtube.com`.
 *
 * `www.` is stripped because a person does not distinguish it, and a grid that
 * showed both `www.ameli.fr` and `ameli.fr` would be reporting a URL-parsing
 * detail as if it were a fact about their week.
 */
export function hostOf(url) {
  const raw = String(url || '').trim();
  if (!raw) return '';
  const withoutScheme = raw.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
  const host = withoutScheme.split(/[/?#]/)[0].toLowerCase();
  return host.replace(/^www\./, '');
}

function notify() {
  listeners.forEach((fn) => {
    try {
      fn(topSites());
    } catch {
      // One bad subscriber must not stop the others being told.
    }
  });
}

/**
 * Persist, but not on every keystroke of navigation.
 *
 * Opening a site is already a moment where the app is busy starting a WebView;
 * a synchronous write there is felt. The in-memory cache is authoritative for
 * readers, so a coalesced write loses nothing but the last second of a crash.
 */
function scheduleSave(storage) {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      storage.setItem(KEY, JSON.stringify(cache));
    } catch {
      // A full disk must never break navigation — the ranking is a nicety.
    }
  }, 1000);
}

/** Load once from disk. Safe to call repeatedly; only the first call reads. */
export async function loadSiteUsage(storage) {
  if (cache) return cache;
  cache = {};
  try {
    const raw = await storage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') cache = parsed;
    }
  } catch {
    // Corrupt or absent — an empty history is a valid history.
    cache = {};
  }
  return cache;
}

/**
 * Count one visit. Anything without a host — `about:blank`, a bare search
 * string that never resolved — is ignored rather than stored as "".
 */
export function recordVisit(url, storage) {
  const host = hostOf(url);
  if (!host || !host.includes('.')) return;

  if (!cache) cache = {};
  const existing = cache[host];
  cache[host] = {
    host,
    // THE ROOT, never the page that happened to be open.
    //
    // Storing the visited URL made the tile a bookmark to whatever was last
    // read on that host — so a tile labelled `ameli.fr` opened someone's
    // account sub-page, and a tile labelled `youtube.com` opened the last video
    // they watched. That is both surprising (the label does not describe the
    // destination) and a small privacy leak onto a screen anyone can see.
    url: `https://${host}`,
    count: (existing?.count || 0) + 1,
    last: Date.now(),
  };

  const hosts = Object.keys(cache);
  if (hosts.length > MAX_HOSTS) {
    // Drop the coldest by the same rule the grid ranks with, so eviction and
    // display never disagree about which sites matter.
    const doomed = hosts
      .sort((a, b) => rank(cache[a], cache[b]))
      .slice(MAX_HOSTS);
    doomed.forEach((h) => delete cache[h]);
  }

  if (storage) scheduleSave(storage);
  notify();
}

/** Count first, then recency. Sorts most-used to the front. */
function rank(a, b) {
  if (b.count !== a.count) return b.count - a.count;
  return (b.last || 0) - (a.last || 0);
}

/** The most-used hosts, most first. Empty until something has been visited. */
export function topSites(limit = 8) {
  if (!cache) return [];
  return Object.values(cache).sort(rank).slice(0, limit);
}

export function subscribeSiteUsage(fn) {
  if (typeof fn !== 'function') return () => {};
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Tests only. */
export function resetSiteUsage() {
  cache = null;
  listeners.clear();
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
}
