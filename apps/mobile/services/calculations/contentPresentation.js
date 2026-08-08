/**
 * NAVI — how to present content, whatever its origin.
 *
 * A web page, a PDF and a photo ask the same question: "show this so this
 * person can read it". Extraction differs; presentation does not. This module
 * is the shared right-hand side of that pipeline.
 *
 * NO NEW SIGNALS. The nine allowed capabilities in NaviCapabilitySync are the
 * whole vocabulary. `simplify` is driven by `reading_comfort` alone —
 * `cognitive_load_index` / `detail_processing_affinity` do not exist.
 */

const { deriveLocalAdaptation } = require('./localAdaptation');

/**
 * @param {object} tokens resolved adaptation tokens (fontScale, minTouchTarget, …)
 *   and/or a raw capabilities array under `tokens.capabilities`
 * @returns {{
 *   fontScale: number,
 *   lineHeight: number,
 *   blockMaxChars: number,
 *   simplify: 'none'|'offer'|'default',
 *   speak: boolean,
 *   minTouchTarget: number,
 *   reduceMotion: boolean,
 *   fontFamily: 'system'|'dyslexia'|'atkinson',
 *   focusMode: 'none'|'line'|'sentence',
 *   linearize: boolean,
 *   theme: 'paper'|'highContrast',
 * }}
 *
 * Every field is always present. The injected script reads them unconditionally,
 * and a missing one becomes an `undefined` CSS value written into a page the
 * user did not write.
 */
function presentationFor(tokens = {}) {
  const t = tokens && typeof tokens === 'object' ? tokens : {};
  const caps = Array.isArray(t.capabilities) ? t.capabilities : null;
  const derived = (caps ? deriveLocalAdaptation(caps) : null) || {};

  const fontScale = Number(t.fontScale) || Number(derived.fontScale) || 1;
  const minTouchTarget =
    Number(t.minTouchTarget) || Number(derived.minTouchTarget) || 44;

  const readingComfort = valueOf(caps, 'reading_comfort');
  let simplify = 'offer';
  if (readingComfort !== null && readingComfort < 0.5) {
    simplify = 'default';
  } else if (readingComfort !== null && readingComfort >= 0.75) {
    simplify = 'none';
  }

  // Larger text needs more line height; dense pages need shorter blocks.
  const lineHeight = fontScale >= 1.4 ? 1.75 : fontScale >= 1.2 ? 1.65 : 1.55;
  const blockMaxChars = fontScale >= 1.4 ? 280 : fontScale >= 1.2 ? 360 : 480;

  // Speak when reading is hard, voice pacing, or the caller forces it
  // (Browser Adapter always passes speak via reading settings).
  const speak =
    t.speak === true ||
    (readingComfort !== null && readingComfort < 0.45) ||
    derived.pacing === 'slow';

  // --- FONT: a choice, not a blanket ---------------------------------------
  //
  // A dyslexia-friendly stack was being applied to everyone in reading mode.
  // It is a strong preference, not a universal improvement — plenty of readers
  // find those letterforms harder, and imposing them on a profile that never
  // asked is the same mistake as leaving a 10px page alone. It is applied when
  // reading is measurably hard, and offered otherwise.
  const fontChoice = ['system', 'dyslexia', 'atkinson', 'opendyslexic'].includes(t.fontFamily)
    ? t.fontFamily
    : null;
  const fontFamily = fontChoice
    || (readingComfort !== null && readingComfort < 0.5 ? 'dyslexia' : 'system');

  // --- FOCUS: keep the reader's place --------------------------------------
  //
  // `hesitation_rate` measures scroll hesitation — stopping, backing up,
  // re-reading. That is losing your place, and it is the signal this answers.
  // Dimming the page is intrusive and fights site chrome, so thresholds are
  // strict: only clear difficulty, not a middling comfort score.
  const hesitation = valueOf(caps, 'hesitation_rate');
  let focusMode = 'none';
  if (
    (readingComfort !== null && readingComfort < 0.35) ||
    (hesitation !== null && hesitation > 0.6)
  ) {
    focusMode = 'sentence';
  } else if (
    (readingComfort !== null && readingComfort < 0.45) ||
    (hesitation !== null && hesitation > 0.5)
  ) {
    focusMode = 'line';
  }

  // --- STRUCTURE ------------------------------------------------------------
  //
  // Someone who zooms a lot cannot use columns: at 200% a two-column layout
  // needs horizontal scrolling for every line, which is the worst reading
  // experience the web offers. `visual_zoom_reliance` is exactly that measure.
  // Font scale alone must NOT linearise — Adapter's floor already enlarges
  // text; flattening every grid/flex for that would wreck navs and cards.
  const zoomReliance = valueOf(caps, 'visual_zoom_reliance');
  const linearize =
    (zoomReliance !== null && zoomReliance > 0.5) ||
    (readingComfort !== null && readingComfort < 0.35);

  return {
    fontScale,
    lineHeight,
    blockMaxChars,
    simplify,
    speak: !!speak,
    minTouchTarget,
    reduceMotion: t.reduceMotion === true || derived.reduceMotion === true,
    fontFamily,
    focusMode,
    linearize,
    // The theme the PAGE is repainted in. `high` comes from the profile's own
    // contrast setting; the reading palette supplies the actual colours.
    theme: t.highContrast === true || t.contrast === 'high' || derived.contrast === 'high'
      ? 'highContrast'
      : 'paper',
  };
}

function valueOf(capabilities, name) {
  if (!Array.isArray(capabilities)) return null;
  const row = capabilities.find((c) => c && c.name === name);
  return row && Number.isFinite(row.value) ? row.value : null;
}

/**
 * Dense-site font scale ceiling, raised when Compte asks for Grand / Très grand
 * so a cluttered layout cannot erase the user's explicit size preference.
 */
function denseMaxFontScale({ textSize, fontScale } = {}) {
  const size = String(textSize || '').toLowerCase();
  const scale = Number(fontScale) || 1;
  if (size === 'xlarge' || scale >= 1.45) return 1.6;
  if (size === 'large' || scale >= 1.25) return 1.45;
  return 1.15;
}

module.exports = {
  presentationFor,
  denseMaxFontScale,
  /** Cap presentation when adaptation overlap signals a dense layout (BOFIP). */
  capDenseSitePresentation(
    presentation,
    { overlapPairs = 0, keptRatio = 1, textSize, fontScale } = {}
  ) {
    const p = { ...presentation };
    const overlaps = Number(overlapPairs) || 0;
    const kept = keptRatio == null ? 1 : Number(keptRatio);
    if (overlaps >= 3 || (kept < 0.85 && overlaps >= 1)) {
      const profileScale = Number(fontScale) || Number(p.fontScale) || 1;
      p.maxFontScale = denseMaxFontScale({ textSize, fontScale: profileScale });
      p.lineHeight = Math.min(Number(p.lineHeight) || 1.65, 1.55);
      p.denseSite = true;
    }
    return p;
  },
};
