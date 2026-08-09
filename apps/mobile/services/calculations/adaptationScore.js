/**
 * NAVI — did the adaptation keep the article?
 *
 * WHAT THE PAGE ALREADY REPORTED, AND WHY IT WAS NOT ENOUGH. The injected script
 * posts `applied`, `hidden`, `cssom`, `styleTag` — four counters. They say the
 * script ran. They cannot say whether the thing the user came for is still on
 * screen, which is the only question that matters: a page a bit cluttered is
 * usable, a blank one is indistinguishable from a crash.
 *
 * WHAT IS MEASURED: the visible area of the READING ROOTS, before and after.
 * Not the viewport. Two false positives make the viewport useless here —
 *
 *   1. hiding a consent wall legitimately removes a huge slice of it, and that
 *      is the feature working, not failing;
 *   2. a sticky header released from the flow changes the total without any
 *      content moving.
 *
 * The reading roots contain neither, so a drop there is content actually going
 * away.
 *
 * WHAT MAY BE UNDONE: only the MODEL's selectors. `knownClutter` is the
 * deterministic pass — a maintained list of Didomi, Tarteaucitron, Axeptio and
 * friends — and it is the whole reason Adapter works with no network and no
 * quota. Rolling it back because the page got smaller would undo the feature to
 * protect it.
 */

/** Below this share of the original reading area, the adaptation ate content. */
const MIN_KEPT_RATIO = 0.6;

/** Sum of visible rectangles. Zero-size rects are hidden elements. */
function visibleArea(rects) {
  if (!Array.isArray(rects)) return 0;
  let total = 0;
  for (const rect of rects) {
    const w = Number(rect?.width) || 0;
    const h = Number(rect?.height) || 0;
    if (w > 0 && h > 0) total += w * h;
  }
  return total;
}

/** Fixed/sticky overlays are not flow content — exclude from reading baseline. */
function countsTowardReadingArea(position) {
  const pos = String(position || '').toLowerCase();
  return pos !== 'fixed' && pos !== 'sticky';
}

/**
 * Visible area of text blocks that participate in the reading column.
 * Mirrors `readingArea()` in the injected script.
 */
function readingFlowArea(blocks) {
  if (!Array.isArray(blocks)) return 0;
  let total = 0;
  for (const block of blocks) {
    if (!countsTowardReadingArea(block?.position)) continue;
    const w = Number(block?.width) || 0;
    const h = Number(block?.height) || 0;
    if (w > 0 && h > 0) total += w * h;
  }
  return total;
}

/**
 * @param {Array<{width:number,height:number}>} before rects of the TEXT BLOCKS
 *   inside the reading roots — paragraphs, list items, headings — and NOT the
 *   roots themselves.
 *
 *   THAT DISTINCTION IS THE WHOLE FUNCTION. The page used to pass the roots'
 *   own rects, and a `<main>` whose paragraphs are all `display: none` keeps its
 *   rectangle: its padding, a margin, one surviving sibling are enough. A blank
 *   page therefore scored close to 1, nothing was rolled back, and the reader
 *   was left looking at white — on precisely the case this exists to catch.
 *
 * @param {Array<{width:number,height:number}>} after  the same, post-inject
 * @returns {{ ratio: number|null, lostContent: boolean, before: number, after: number }}
 */
function scoreAdaptation(before, after) {
  const b = visibleArea(before);
  const a = visibleArea(after);

  // NO BASELINE, NO VERDICT. A page with no reading root (pure navigation, an
  // app shell, a redirect) has nothing to lose, and calling that "content lost"
  // would undo good adaptations on every such page.
  if (b <= 0) {
    return { ratio: null, lostContent: false, before: b, after: a };
  }

  const ratio = a / b;
  return {
    ratio,
    lostContent: ratio < MIN_KEPT_RATIO,
    before: b,
    after: a,
  };
}

/**
 * Which selectors an auto-undo is allowed to touch.
 *
 * The model's, minus anything the deterministic pass also asked for: when both
 * name the same element, the deterministic pass is the reason it is hidden and
 * undoing it would reopen a consent wall.
 */
function undoableSelectors(modelHides, knownClutter) {
  const known = new Set(
    (Array.isArray(knownClutter) ? knownClutter : []).map((s) => String(s || '').trim())
  );
  const out = [];
  for (const raw of Array.isArray(modelHides) ? modelHides : []) {
    const text = String(raw || '').trim();
    if (!text || known.has(text)) continue;
    out.push(text);
  }
  return out;
}

/** Overlapping text pairs that warrant offering Reader Mode (not auto-undo). */
const OVERLAP_SUGGEST_THRESHOLD = 3;

function rectsOverlap(a, b) {
  if (!a || !b) return false;
  const ax2 = (Number(a.x) || 0) + (Number(a.width) || 0);
  const ay2 = (Number(a.y) || 0) + (Number(a.height) || 0);
  const bx2 = (Number(b.x) || 0) + (Number(b.width) || 0);
  const by2 = (Number(b.y) || 0) + (Number(b.height) || 0);
  const ax = Number(a.x) || 0;
  const ay = Number(a.y) || 0;
  const bx = Number(b.x) || 0;
  const by = Number(b.y) || 0;
  return ax < bx2 && ax2 > bx && ay < by2 && ay2 > by;
}

function countOverlapPairs(rects) {
  if (!Array.isArray(rects) || rects.length < 2) return 0;
  let pairs = 0;
  const cap = Math.min(rects.length, 40);
  for (let i = 0; i < cap; i += 1) {
    const a = rects[i];
    if (!a || !(Number(a.width) > 0) || !(Number(a.height) > 0)) continue;
    for (let j = i + 1; j < cap; j += 1) {
      const b = rects[j];
      if (!b || !(Number(b.width) > 0) || !(Number(b.height) > 0)) continue;
      if (rectsOverlap(a, b)) pairs += 1;
    }
  }
  return pairs;
}

/**
 * @returns {{ suggestReader: boolean, overlapPairs: number, lostContent: boolean }}
 */
function suggestReaderFromSignals({ overlapPairs = 0, keptRatio = null } = {}) {
  const lost =
    keptRatio !== null &&
    keptRatio !== undefined &&
    Number.isFinite(Number(keptRatio)) &&
    Number(keptRatio) < MIN_KEPT_RATIO;
  const overlap = Number(overlapPairs) >= OVERLAP_SUGGEST_THRESHOLD;
  return {
    suggestReader: lost || overlap,
    overlapPairs: Number(overlapPairs) || 0,
    lostContent: !!lost,
  };
}

/** Permanent hides after auto-undo must exclude rolled-back selectors. */
function hidesAfterAutoUndo(hides, autoUndone) {
  const list = Array.isArray(hides) ? hides : [];
  const undone = Array.isArray(autoUndone) ? autoUndone : [];
  if (!undone.length) return list.slice();
  const block = new Set(undone.map(String));
  return list.filter((sel) => sel && !block.has(String(sel)));
}

module.exports = {
  MIN_KEPT_RATIO,
  OVERLAP_SUGGEST_THRESHOLD,
  scoreAdaptation,
  undoableSelectors,
  visibleArea,
  countsTowardReadingArea,
  readingFlowArea,
  countOverlapPairs,
  suggestReaderFromSignals,
  hidesAfterAutoUndo,
};
