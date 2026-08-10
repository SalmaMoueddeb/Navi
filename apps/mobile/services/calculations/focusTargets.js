/**
 * NAVI — what "the thing the reader is on" means, which is not always a paragraph.
 *
 * WHAT WENT WRONG. Focus mode dims the page and lifts the block under the
 * reader's finger, and it treated `p, li, h1…` as the unit. On an article that
 * is right. On the Fnac store list a single entry is a heading, an opening time
 * and three lines of address — five blocks — so tapping a shop lit up one line
 * of it and left the rest at 35% opacity. The reader taps a card and expects the
 * card.
 *
 * SO THE UNIT FOLLOWS THE PAGE. A page whose text blocks sit inside repeated,
 * same-shaped containers is a list of results, and the unit is the container. An
 * article has no such repetition, and the unit stays the paragraph.
 *
 * WHY NOT ALWAYS THE CONTAINER. On an article the nearest container is usually
 * the article itself, so "focus" would light the whole page — the feature would
 * silently stop doing anything, which is worse than it being off.
 *
 * PURE, so the rule can be checked without a DOM: the caller passes plain
 * descriptions of elements. Walking the real tree stays in the injected script.
 */

/**
 * Selectors for what is considered a text block unit.
 */
const FOCUS_BLOCK_SELECTORS = [
  'p', 'li', 'h1', 'h2', 'h3', 'h4', 'blockquote', 'td',
  'article section', '[role="article"]', '[class*="card"]', '[class*="store"]', 'address', 'figcaption'
];

/**
 * Selectors for interactive controls that should be focus units on their own.
 */
const FOCUS_INTERACTIVE_SELECTORS = [
  'button', 'a[href]', 'input', 'select', 'textarea', '[role="button"]', '[role="link"]'
];

/** Class fragments that name a card in every framework worth naming. */
const CARD_HINTS = ['card', 'item', 'result', 'tile', 'product', 'entry', 'cell', 'row'];

/** Tags that are a card container on their own. */
const CARD_TAGS = ['article', 'li'];

/** Never climb past these — they are the page, not a card. */
const STOP_TAGS = ['main', 'body', 'html', 'section', 'nav', 'header', 'footer'];

/**
 * How many repeated same-shaped containers make a page a list.
 *
 * Two is a coincidence — a page often has a pair of teaser boxes. Three is a
 * pattern, and it is also about the smallest result list anyone ships.
 */
const LIST_THRESHOLD = 3;

function classNameOf(element) {
  if (!element) return '';
  const raw = element.className;
  if (typeof raw === 'string') return raw.toLowerCase();
  if (raw && typeof raw.baseVal === 'string') return raw.baseVal.toLowerCase();
  return '';
}

function tagOf(element) {
  const tag = element && element.tagName;
  return typeof tag === 'string' ? tag.toLowerCase() : '';
}

/** Does this element look like one entry in a list? */
function looksLikeCard(element) {
  if (!element) return false;
  if (CARD_TAGS.includes(tagOf(element))) return true;
  const name = classNameOf(element);
  if (!name) return false;
  return CARD_HINTS.some((hint) => name.includes(hint));
}

/**
 * A shape key for "these two containers are the same kind of thing".
 *
 * Tag plus the first class fragment: two Fnac store entries share
 * `div.StoreCard_root__a1b` and `div.StoreCard_root__a1b`, while a card and the
 * banner above it do not. Hashed classes differ per build but not within a page,
 * which is all this needs.
 */
function shapeOf(element) {
  const name = classNameOf(element).split(/\s+/)[0] || '';
  return `${tagOf(element)}.${name}`;
}

/**
 * Is this page a list of results, or a piece of prose?
 *
 * @param {Array} containers the parent of each text block on the page
 * @returns {'card'|'block'}
 */
function focusGranularity(containers) {
  const list = Array.isArray(containers) ? containers : [];
  const counts = new Map();

  for (const container of list) {
    if (!looksLikeCard(container)) continue;
    const shape = shapeOf(container);
    counts.set(shape, (counts.get(shape) || 0) + 1);
  }

  for (const count of counts.values()) {
    if (count >= LIST_THRESHOLD) return 'card';
  }
  return 'block';
}

/**
 * From the tapped node up to the unit that should light.
 *
 * THE HARD PART IS KNOWING WHERE TO STOP, and neither obvious answer works.
 * Taking the nearest card-looking ancestor lands on `StoreCard_body` — the inner
 * half of a Fnac store entry, since both it and `StoreCard_root` contain "card".
 * Taking the outermost lands on `results-list`, which contains "result", and
 * lights the entire list.
 *
 * What actually separates a card from the box holding the cards is REPETITION: a
 * card has siblings of its own shape, a container does not. So climb collecting
 * candidates, then take the outermost one that repeats.
 *
 * `isRoot` marks the reading column, so focus can never climb out of the article
 * and light the whole page — the failure that would make this feature look
 * broken rather than absent.
 *
 * Returns the original element when nothing qualifies: a list page can still
 * contain a stray paragraph, and lighting that paragraph alone is right.
 *
 * @param {object} element  the node the reader tapped
 * @param {object} io
 * @param {Function} io.parentOf     (node) => parent or null
 * @param {Function} [io.siblingsOf] (node) => that node's siblings, itself included
 * @param {Function} [io.isRoot]     (node) => true when this is the reading column
 * @param {number}   [io.maxDepth]
 */
function focusContainerFor(
  element,
  { parentOf, siblingsOf = null, isRoot = () => false, maxDepth = 8 } = {}
) {
  if (!element || typeof parentOf !== 'function') return element || null;

  const candidates = [];
  let node = element;
  let steps = 0;
  while (node && steps < maxDepth) {
    if (isRoot(node) || STOP_TAGS.includes(tagOf(node))) break;
    if (looksLikeCard(node)) candidates.push(node);

    const next = parentOf(node);
    if (!next || next === node) break;
    node = next;
    steps += 1;
  }

  if (!candidates.length) return element;

  if (typeof siblingsOf === 'function') {
    // Outermost first: on a store entry that is the root of the card rather
    // than its inner body.
    for (let i = candidates.length - 1; i >= 0; i -= 1) {
      const candidate = candidates[i];
      let siblings = [];
      try {
        siblings = siblingsOf(candidate) || [];
      } catch {
        siblings = [];
      }
      const shape = shapeOf(candidate);
      let same = 0;
      for (const sibling of siblings) {
        if (shapeOf(sibling) === shape) same += 1;
      }
      if (same >= 2) return candidate;
    }
  }

  // No sibling information. The outermost candidate is still the better guess
  // than the innermost — it is the whole card rather than a piece of it.
  return candidates[candidates.length - 1];
}

/** Check if an element matches a selector list. */
function matchesAny(element, selectors) {
  if (!element || typeof element.matches !== 'function') return false;
  for (var i = 0; i < selectors.length; i++) {
    if (element.matches(selectors[i])) return true;
  }
  return false;
}

/**
 * Identify the logical unit the reader tapped.
 * Ascends until it hits an interactive element, a text block, or (if on a list page) a card container.
 */
function naviFocusUnit(element, opts) {
  opts = opts || {};
  var granularity = opts.granularity || 'block';
  var parentOf = opts.parentOf;
  var siblingsOf = opts.siblingsOf || null;
  var isRoot = opts.isRoot || function() { return false; };

  if (!element || typeof parentOf !== 'function') return element || null;
  
  var node = element;
  var steps = 0;
  while (node && steps < 12) {
    if (isRoot(node) || STOP_TAGS.indexOf(tagOf(node)) !== -1) break;
    
    // Interactive element: stops here
    if (matchesAny(node, FOCUS_INTERACTIVE_SELECTORS)) {
      return node;
    }
    
    // Text block: stops here IF not looking for cards
    if (granularity !== 'card' && matchesAny(node, FOCUS_BLOCK_SELECTORS)) {
      return node;
    }
    
    // Card container
    if (granularity === 'card') {
      var cardContainer = focusContainerFor(node, { parentOf: parentOf, siblingsOf: siblingsOf, isRoot: isRoot, maxDepth: 4 });
      if (cardContainer && cardContainer !== node) {
         return cardContainer;
      } else if (looksLikeCard(node)) {
         return node;
      }
    }
    
    var next = parentOf(node);
    if (!next || next === node) break;
    node = next;
    steps += 1;
  }
  
  return element;
}

/**
 * The same decisions, as source, for injection into the WebView.
 *
 * Built from the functions themselves — see `textContrast.js` for why a
 * hand-copied twin inside the injected string is code no check ever runs.
 *
 * `naviFocusGranularity` and `naviFocusContainer` are the only names the page
 * calls; the DOM accessors are bound here so the caller passes plain elements.
 */
const FOCUS_TARGETS_JS = [
  `var FOCUS_BLOCK_SELECTORS = ${JSON.stringify(FOCUS_BLOCK_SELECTORS)};`,
  `var FOCUS_INTERACTIVE_SELECTORS = ${JSON.stringify(FOCUS_INTERACTIVE_SELECTORS)};`,
  `var CARD_HINTS = ${JSON.stringify(CARD_HINTS)};`,
  `var CARD_TAGS = ${JSON.stringify(CARD_TAGS)};`,
  `var STOP_TAGS = ${JSON.stringify(STOP_TAGS)};`,
  `var LIST_THRESHOLD = ${LIST_THRESHOLD};`,
  classNameOf.toString(),
  tagOf.toString(),
  looksLikeCard.toString(),
  shapeOf.toString(),
  focusGranularity.toString(),
  focusContainerFor.toString(),
  matchesAny.toString(),
  naviFocusUnit.toString(),
  'function naviFocusGranularity(containers) {',
  '  try { return focusGranularity(containers); } catch (e) { return "block"; }',
  '}',
  'function naviFocusContainer(node) {',
  '  try {',
  '    return focusContainerFor(node, {',
  '      parentOf: function (n) { return n.parentElement; },',
  '      siblingsOf: function (n) {',
  '        return n.parentElement ? Array.prototype.slice.call(n.parentElement.children) : [n];',
  '      },',
  '      isRoot: function (n) {',
  '        return !!(n.getAttribute && n.getAttribute("data-navi-reading-root"));',
  '      }',
  '    });',
  '  } catch (e) { return node; }',
  '}',
  'function naviGetFocusUnit(node, granularity) {',
  '  try {',
  '    return naviFocusUnit(node, {',
  '      granularity: granularity,',
  '      parentOf: function (n) { return n.parentElement; },',
  '      siblingsOf: function (n) { return n.parentElement ? Array.prototype.slice.call(n.parentElement.children) : [n]; },',
  '      isRoot: function (n) { return !!(n.getAttribute && n.getAttribute("data-navi-reading-root")); }',
  '    });',
  '  } catch (e) { return node; }',
  '}',
].join('\n');

module.exports = {
  FOCUS_BLOCK_SELECTORS,
  FOCUS_INTERACTIVE_SELECTORS,
  CARD_HINTS,
  CARD_TAGS,
  STOP_TAGS,
  LIST_THRESHOLD,
  classNameOf,
  tagOf,
  looksLikeCard,
  shapeOf,
  focusGranularity,
  focusContainerFor,
  matchesAny,
  naviFocusUnit,
  FOCUS_TARGETS_JS,
};
