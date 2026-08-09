/**
 * NAVI — the clutter that is the same on every French site.
 *
 * WHY THIS RUNS BEFORE THE MODEL, AND WITHOUT IT. The consent banner is the
 * single most common thing standing between this app's user and the page they
 * asked for, and it is the same handful of products every time: Didomi,
 * Tarteaucitron, Axeptio, AppConsent, OneTrust. Recognising them is a list, not
 * a judgement.
 *
 * Three things follow from making it a list:
 *
 *   IT WORKS WITH NO QUOTA. The server logs show Gemini in cooldown and Groq at
 *   98.8k/100k tokens a day. A user whose banner only disappears when the
 *   budget allows does not have a feature, they have a lottery. This pass costs
 *   nothing and runs offline.
 *
 *   IT IS INSTANT. A model round trip is two to four seconds of the user
 *   looking at the thing they wanted removed.
 *
 *   IT IS EXACTLY TESTABLE. When a site breaks, the fix is a line in a table,
 *   not a re-prompt and a hope. `pageClutter.check.js` runs the real markup
 *   these vendors emit.
 *
 * WHAT IT DELIBERATELY DOES NOT DO. Decide anything about content. It removes
 * furniture whose identity is known; everything else — what is the article,
 * what is navigation, what can be hidden on a site nobody has seen before — is
 * the model's job, working from the map this pass leaves behind.
 *
 * NOTHING HERE MAY HIDE CONTENT. Every selector below names a specific vendor
 * widget or a measured overlay. There is no rule of the form "elements that
 * look unimportant", because that is where a page goes blank.
 */

/**
 * Consent management platforms, by the container they inject.
 *
 * These are stable: the id is the vendor's public integration contract, which
 * is why the same selector works across thousands of sites. Ordered roughly by
 * how often they appear on French sites.
 */
const CONSENT_SELECTORS = [
  '#didomi-host',
  '#didomi-popup',
  '#tarteaucitronRoot',
  '#tarteaucitronAlertBig',
  '[id^="axeptio_overlay"]',
  '.axeptio_mount',
  '#appconsent',
  '.sfbx-appconsent',
  '#onetrust-consent-sdk',
  '#onetrust-banner-sdk',
  '#cmpbox',
  '#cmpbox2',
  '.qc-cmp2-container',
  '#usercentrics-root',
  '.cookie-banner',
  '#cookie-banner',
  '#cookieChoiceInfo',
];

/**
 * Interstitials and newsletter modals.
 *
 * Attribute-substring matches rather than exact ids: unlike consent platforms
 * these are hand-rolled per site, so the class NAME is the only stable part.
 * Kept narrow — `[class*="modal"]` alone would catch a site's own dialogs,
 * including ones the user opened on purpose.
 */
const MODAL_SELECTORS = [
  '[class*="newsletter-modal"]',
  '[class*="newsletter-popup"]',
  '[id*="newsletter-popin"]',
  '[class*="interstitiel"]',
  '[class*="interstitial-ad"]',
  '[id*="popin-abo"]',
  '[class*="paywall-modal"]',
];

/**
 * Advertising containers.
 *
 * `ins.adsbygoogle` is Google's own tag. The rest are the conventions French
 * publishers settled on; anchored with `^=` so `#adresse` and `.pub-date` — a
 * real address field and a publication date — are not swept up with them.
 */
const AD_SELECTORS = [
  'ins.adsbygoogle',
  '[id^="ad-"]',
  '[id^="ads-"]',
  '[class^="pub-"]',
  '[class*="advertisement"]',
  '[data-ad-slot]',
];

/**
 * Sticky promotional overlays — platform chrome, never main content.
 *
 * Distinct from consent modals: these are permanent e-commerce promos (Fnac
 * "Bons plans" bar). They must stay hidden through auto-undo — rolling them
 * back to "protect" reading area is exactly backwards when the bar *is* the
 * thing distorting keptRatio.
 */
const STICKY_PROMO_SELECTORS = [
  // Fnac — bottom "Bons plans" fixed bar
  '.f-sticky__promo',
  '.f-sticky__promo--content',
  // Fnac — skip links (hidden but can inflate area measurements)
  '.f-skipLinks',
];

/**
 * A fixed or sticky element bigger than this share of the viewport is covering
 * the page rather than framing it.
 *
 * 15% is where a header stops being a header. A 60px bar on a 800px screen is
 * 7.5% and stays; a banner eating a fifth of the screen goes. Measured in the
 * page, never guessed — the same markup is a strip on a tablet and a wall on a
 * small phone, and only the page knows which it is.
 */
const OVERSIZE_STICKY_PCT = 15;

/** Never removed, whatever else matches. A page needs its own controls. */
const PROTECTED_ROLES = ['main', 'article', 'form', 'search'];

/**
 * The selectors this pass would hide, as a flat list.
 *
 * Returned rather than applied so the caller can log them, show them, or refuse
 * them — and so this module stays pure and testable under node.
 */
function knownClutterSelectors() {
  return [...CONSENT_SELECTORS, ...MODAL_SELECTORS, ...AD_SELECTORS, ...STICKY_PROMO_SELECTORS];
}

/**
 * Does this selector belong to the known-clutter list?
 *
 * Used to tell the model "these are already handled, do not spend a suggestion
 * on them" — and to keep the two passes from fighting over the same element.
 */
function isKnownClutter(selector) {
  const text = String(selector || '').trim();
  if (!text) return false;
  return knownClutterSelectors().some((known) => known === text);
}

/**
 * Should this measured block be hidden as an oversized overlay?
 *
 * @param {{position?: string, areaPct?: number, role?: string, isLandmark?: boolean}} block
 *   as produced by CLUTTER_MAP_SCRIPT — geometry measured in the page.
 */
function isOversizedOverlay(block) {
  if (!block || typeof block !== 'object') return false;

  const position = String(block.position || '').toLowerCase();
  if (position !== 'fixed' && position !== 'sticky') return false;

  const area = Number(block.areaPct);
  if (!Number.isFinite(area) || area < OVERSIZE_STICKY_PCT) return false;

  // A fixed element can still be the thing the user came for — a map, a video
  // player, a form in a drawer. Landmarks are how a page says so.
  if (block.isLandmark) return false;
  if (PROTECTED_ROLES.includes(String(block.role || '').toLowerCase())) return false;

  return true;
}

/**
 * Does this map selector correspond to a known clutter rule?
 *
 * Equality first; then id/class tokens; then the attribute-prefix shapes we
 * actually publish (`[id^="ad-"]`, `[class*="newsletter-modal"]`).
 */
function knownMatchesMapSelector(known, mapSelector) {
  const knownSel = String(known || '').trim();
  const mapSel = String(mapSelector || '').trim();
  if (!knownSel || !mapSel) return false;
  if (knownSel === mapSel) return true;

  if (knownSel.startsWith('#') && !/[\[:]/.test(knownSel)) {
    return mapSel === knownSel || mapSel.includes(knownSel);
  }
  if (knownSel.startsWith('.') && !/[\[:]/.test(knownSel)) {
    const token = knownSel.slice(1);
    return (
      mapSel === knownSel ||
      mapSel.includes(knownSel) ||
      new RegExp(`(^|[.#\\s])${token}($|[.\\s:#\\[])`).test(mapSel)
    );
  }

  // tag.class (e.g. ins.adsbygoogle)
  let m = knownSel.match(/^([a-z]+)\.([\w-]+)$/i);
  if (m) {
    return mapSel.includes(`.${m[2]}`) || mapSel === knownSel;
  }

  // [attr^="v"] / [attr*="v"] / [attr]
  m = knownSel.match(/^\[([\w-]+)(\^|\*)?=?"?([^"\]]*)"?\]$/);
  if (m) {
    const [, name, op, value] = m;
    if (name === 'id' && value) {
      if (op === '^') {
        return new RegExp(`#${value}[\\w-]*`).test(mapSel);
      }
      if (op === '*') {
        return mapSel.includes(value);
      }
      return mapSel.includes(`#${value}`) || mapSel.includes(value);
    }
    if (name === 'class' && value) {
      return mapSel.toLowerCase().includes(value.toLowerCase());
    }
    if (value && op === '*') {
      return mapSel.includes(value);
    }
    if (value && op === '^') {
      return mapSel.includes(value);
    }
  }
  return false;
}

/**
 * Prefer a short vendor id/class for injection; otherwise the map's selector.
 */
function hideSelectorFor(known, mapSelector) {
  if (known.startsWith('#') && !/[\[:]/.test(known)) return known;
  if (known.startsWith('.') && !/[\[:]/.test(known)) return known;
  return mapSelector;
}

/**
 * The whole deterministic pass: known vendors that appear on THIS page's map,
 * plus anything measured to be covering the page.
 *
 * Never emit the full known list blindly — that flips "adapted" on with zero
 * visible change when none of the vendors are present.
 *
 * @param {Array<object>} blocks from CLUTTER_MAP_SCRIPT, may be empty
 * @returns {{selectors: string[], reasons: Record<string,string>}}
 */
function deterministicClutter(blocks) {
  const list = Array.isArray(blocks) ? blocks : [];
  const reasons = {};
  const selectors = [];
  const known = knownClutterSelectors();

  for (const block of list) {
    if (!block || typeof block !== 'object') continue;
    const mapSel = String(block.selector || '').trim();
    if (!mapSel) continue;

    const hit = known.find((k) => knownMatchesMapSelector(k, mapSel));
    if (hit) {
      const hide = hideSelectorFor(hit, mapSel);
      if (!reasons[hide]) {
        selectors.push(hide);
        reasons[hide] = 'known_vendor';
      }
      continue;
    }

    if (!isOversizedOverlay(block)) continue;
    if (reasons[mapSel]) continue;
    selectors.push(mapSel);
    reasons[mapSel] = `oversized_${block.position}_${Math.round(Number(block.areaPct) || 0)}pct`;
  }

  return { selectors, reasons };
}

module.exports = {
  deterministicClutter,
  knownClutterSelectors,
  isKnownClutter,
  isOversizedOverlay,
  knownMatchesMapSelector,
  CONSENT_SELECTORS,
  MODAL_SELECTORS,
  AD_SELECTORS,
  STICKY_PROMO_SELECTORS,
  OVERSIZE_STICKY_PCT,
};
