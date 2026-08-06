/**
 * NAVI — read aloud WHAT IS ON THE SCREEN.
 *
 * WHAT WAS WRONG. The scanner's speaker button always spoke
 * `simplified || summary || blocks`, in that order, whatever the reader had
 * chosen to look at. So someone who deliberately switched to « Original » —
 * because a VLLM had got a date wrong and they wanted to check the document
 * itself — pressed the speaker and heard the summary again. The one view they
 * turned to for verification was the one view the voice would not read.
 *
 * That matters more here than in most places: a person using read-aloud is
 * often a person who cannot comfortably read the screen, so the voice IS the
 * document for them. If it narrates something other than what is displayed,
 * they have no way to notice.
 *
 * The rule is one sentence: speak the text belonging to the current view mode,
 * and fall back only within that view.
 */

/** Blocks as continuous text — the same joining the screen uses. */
export function blocksAsText(blocks) {
  if (!Array.isArray(blocks)) return '';
  return blocks
    .map((b) => (b && typeof b.text === 'string' ? b.text.trim() : ''))
    .filter(Boolean)
    .join('\n\n');
}

/** How long one press may speak. Long enough for a page, short enough to stop. */
export const MAX_SPOKEN_CHARS = 4000;

/**
 * The text the reader can currently see.
 *
 * @param {object} doc  the scan result
 * @param {'adapted'|'original'|'simplified'} viewMode
 */
export function readAloudTextFor(doc, viewMode) {
  if (!doc || typeof doc !== 'object') return '';

  const blocks = blocksAsText(doc.blocks);
  const simplified = typeof doc.simplified === 'string' ? doc.simplified.trim() : '';
  const summary = typeof doc.summary === 'string' ? doc.summary.trim() : '';

  let text;
  if (viewMode === 'simplified') {
    // The simplified view shows the simplified text; summary is its stand-in
    // when the model produced no simplification. Raw blocks are NOT — reading
    // the original in "simplified" would be the same lie in the other
    // direction.
    text = simplified || summary;
  } else if (viewMode === 'original') {
    // What the document actually says. Never the summary: the whole reason to
    // be in this view is to hear the source.
    text = blocks;
  } else {
    // Adapted renders the blocks with the profile's presentation applied —
    // restyled, not rewritten — so the words are the document's own.
    text = blocks || summary;
  }

  return (text || '').slice(0, MAX_SPOKEN_CHARS);
}

/** What the button announces it will read, for the accessibility label. */
export function readAloudLabelFor(viewMode) {
  if (viewMode === 'simplified') return 'le texte simplifié';
  if (viewMode === 'original') return 'le texte original';
  // In `sections` the top button still reads the whole document — each block
  // has its own speaker. Saying "le document" is what distinguishes the two.
  return 'le document';
}
