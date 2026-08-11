/**
 * NAVI — which greeting the clock calls for.
 *
 * PURE, AND SEPARATE FROM THE SCREEN, so the boundaries can be asserted by
 * `services/__manual__/greeting.check.js` rather than discovered at 04:59 by a
 * user being wished good afternoon.
 *
 * FRENCH AND ENGLISH DO NOT DIVIDE THE DAY THE SAME WAY, and this is the whole
 * reason the function returns a KEY rather than a word. French has two
 * greetings: « Bonjour » covers everything until the evening, « Bonsoir » takes
 * over after it. English has three, splitting the French « Bonjour » into "Good
 * morning" and "Good afternoon". A function that returned French words and
 * translated them afterwards would have to invent an English distinction that
 * the French text had already thrown away.
 *
 * So four buckets are named here, and each dictionary maps them onto however
 * many distinct greetings its language actually has — `time.morning` and
 * `time.afternoon` are two different strings in English and the same word in
 * French, which is exactly right.
 *
 * WHY NOT « BONNE NUIT » LATE AT NIGHT. It is a farewell, not a greeting: said
 * to someone who has just opened the app it tells them to go away. Late night
 * stays on « Bonsoir ».
 */

/** Bucket boundaries, in local hours. */
const MORNING_FROM = 5; // 05:00
const AFTERNOON_FROM = 12; // 12:00
const EVENING_FROM = 18; // 18:00
const NIGHT_FROM = 22; // 22:00

/**
 * @param {number} hour local hour, 0–23
 * @returns {'time.morning'|'time.afternoon'|'time.evening'|'time.night'}
 */
export function greetingKeyForHour(hour) {
  // A bad clock, a non-number, a NaN out of `getHours()` on some engine: pick
  // the daytime greeting rather than throwing. Being greeted slightly wrongly
  // is a smaller failure than a screen that does not render.
  const h = Number(hour);
  if (!Number.isFinite(h)) return 'time.morning';
  const safe = ((Math.floor(h) % 24) + 24) % 24;

  if (safe >= NIGHT_FROM) return 'time.night';
  if (safe >= EVENING_FROM) return 'time.evening';
  if (safe >= AFTERNOON_FROM) return 'time.afternoon';
  if (safe >= MORNING_FROM) return 'time.morning';
  // 00:00–04:59 — still the small hours, and still an evening greeting.
  return 'time.night';
}

/** The greeting key for right now. */
export function greetingKeyNow(date = new Date()) {
  return greetingKeyForHour(date.getHours());
}

export const GREETING_BOUNDARIES = {
  MORNING_FROM,
  AFTERNOON_FROM,
  EVENING_FROM,
  NIGHT_FROM,
};
