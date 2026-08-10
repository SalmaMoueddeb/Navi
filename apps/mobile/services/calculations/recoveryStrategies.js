/**
 * NAVI — what to try when an action achieved nothing.
 *
 * WHY A MODULE AND NOT MORE BRANCHES IN THE LOOP. Four of these five decisions
 * already existed inside `_runLoop`, spread across the guard-verdict handling,
 * the transient-plan retry and the repeat detector. They worked, but they were
 * unreachable from a test: exercising them meant driving a real WebView. Pulling
 * the DECISION out — leaving the loop to carry it out — is what makes the
 * recovery policy something that can be asserted.
 *
 * THE ONE GENUINELY NEW STRATEGY IS `use_vision`. Today a screenshot is sent
 * when the page looks sparse or the planner repeats itself. "The click succeeded
 * and nothing changed" is a third trigger and a better one — it is the exact
 * signature of a click that landed on an overlay, or on a widget that only
 * listens for `pointerdown`. A picture answers that; a longer element list does
 * not.
 *
 * RETURNS A SUGGESTION, NEVER AN ACTION. Nothing here touches the page. The loop
 * decides whether to follow the advice, and every action it then performs still
 * crosses `agentGuards` unchanged.
 */

const { actionKey } = require('./repeatDetection');

/** How long to wait before retrying something that timed out. */
const RETRY_WAIT_MS = 2000;

/** After this many attempts at the same action, stop guessing and ask. */
const MAX_ATTEMPTS_BEFORE_ASKING = 2;

/** CMP / cookie overlays — match coveredBy* fields from the click guard. */
const CMP_COVER_RE =
  /cookie|consent|rgpd|gdpr|tarteaucitron|didomi|axeptio|onetrust|privacy|cmpbox|appconsent|usercentrics|qc-cmp/i;

/** Accordion / facet panels that sit on top of sort controls (Boulanger). */
const ACCORDION_COVER_RE =
  /\bdetails\b|\bsummary\b|accordion|facets?-items|collapse|expander|disclosure/i;

/** Sticky site chrome covering Filtrer / CTAs (Boulanger header nav). */
const STICKY_CHROME_COVER_RE =
  /\bheader\b|\bnav\b|header__content|content-navigation|fixed-top|masthead|toolbar/i;

const COVERED_ASK =
  'Un élément cache le lien. Fermez le bandeau cookies ou la pub, ou indiquez lequel cliquer.';

function lastActionsMatch(history, action) {
  if (!Array.isArray(history) || history.length < 2 || !action) return false;
  const key = actionKey(action);
  const recent = history.slice(-2);
  return recent.every((past) => past && actionKey(past) === key);
}

/**
 * @param {object} result click result with coveredBy / coveredBySelector / coveredByText
 */
function looksLikeCmpCover(result) {
  const hay = [
    result?.coveredBy,
    result?.coveredBySelector,
    result?.coveredByText,
    result?.coveredByRef,
  ]
    .filter(Boolean)
    .join(' ');
  return hay.length > 0 && CMP_COVER_RE.test(hay);
}

/**
 * Facet accordion / <details> covering the real control (Boulanger Trier par).
 */
function looksLikeAccordionCover(result) {
  const hay = [
    result?.coveredBy,
    result?.coveredBySelector,
    result?.coveredByText,
  ]
    .filter(Boolean)
    .join(' ');
  return hay.length > 0 && ACCORDION_COVER_RE.test(hay);
}

/**
 * Sticky header / nav chrome covering a CTA (Boulanger Filtrer under
 * `div.header__content-navigation` — sid et9dl5).
 */
function looksLikeStickyChromeCover(result) {
  const hay = [
    result?.coveredBy,
    result?.coveredBySelector,
    result?.coveredByText,
  ]
    .filter(Boolean)
    .join(' ');
  return hay.length > 0 && STICKY_CHROME_COVER_RE.test(hay);
}

/**
 * Resolve the covering element's ref from the click result or snapshot.
 */
function resolveCovererRef(result, snapshot) {
  if (result?.coveredByRef != null && String(result.coveredByRef).trim()) {
    return String(result.coveredByRef).trim();
  }
  const selector = String(result?.coveredBySelector || '').trim();
  const coverText = String(result?.coveredByText || '').trim().toLowerCase();
  const elements = snapshot?.elements || [];
  if (!elements.length) return null;

  if (selector) {
    const idMatch = selector.match(/#([A-Za-z][\w-]*)/);
    if (idMatch) {
      const id = idMatch[1].toLowerCase();
      const byId = elements.find(
        (el) =>
          el &&
          (String(el.id || '').toLowerCase() === id ||
            String(el.selector || '').toLowerCase().includes(`#${id}`))
      );
      if (byId?.ref != null) return String(byId.ref);
    }
  }

  if (coverText) {
    const byText = elements.find((el) => {
      if (!el) return false;
      const tag = String(el.tag || '').toLowerCase();
      if (tag !== 'details' && tag !== 'summary' && el.role !== 'button') return false;
      const label = [el.label, el.name, el.ariaLabel]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return label && (label.includes(coverText.slice(0, 24)) || coverText.includes(label.slice(0, 24)));
    });
    if (byText?.ref != null) return String(byText.ref);
  }

  return null;
}

/**
 * Absolute http(s) URL on the same site as `pageUrl`, or null.
 * @param {string|null|undefined} href
 * @param {string|null|undefined} pageUrl
 */
function sameSiteHttpHref(href, pageUrl) {
  const raw = String(href || '').trim();
  const base = String(pageUrl || '').trim();
  if (!raw || !base || raw.startsWith('#') || /^javascript:/i.test(raw)) {
    return null;
  }
  try {
    const resolved = new URL(raw, base);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
      return null;
    }
    const page = new URL(base);
    if (resolved.hostname !== page.hostname) return null;
    return resolved.href;
  } catch {
    return null;
  }
}

/**
 * The next thing worth trying, or null when nothing here applies.
 *
 * @param {object} action    what was attempted
 * @param {object} result    what came back from the page
 * @param {object} snapshot  the page as it is NOW (after the action)
 * @param {object} context   `{history, attemptCount, guardReason, targetHref, pageUrl, coveredNavigateTried}`
 */
function suggestRecovery(action, result, snapshot, context = {}) {
  const {
    history = [],
    attemptCount = 1,
    guardReason = null,
    targetHref = null,
    pageUrl = null,
    coveredNavigateTried = false,
  } = context;

  // A value that belonged in another box. The binding already knows which one,
  // so the question can name it — « que faut-il mettre dans X ? » is answerable
  // in a way that « je n'ai pas pu » is not.
  if (guardReason === 'wrong_field') {
    return {
      strategy: 'ask_user_wrong_field',
      question:
        'Je ne suis pas sûr du champ à remplir. Pouvez-vous me dire où doit aller cette information ?',
    };
  }

  // Nothing came back at all. Usually the page was mid-navigation; a short wait
  // and one more attempt costs less than a question.
  if (result?.error === 'timeout' && attemptCount < MAX_ATTEMPTS_BEFORE_ASKING) {
    return { strategy: 'retry_with_wait', waitMs: RETRY_WAIT_MS, thenRetry: action };
  }

  // The element moved between the plan and the click. Deliberately NOT a
  // "re_snapshot" instruction: the loop already re-snapshots at the top of every
  // pass, so the fix is simply to let it go round again.
  if (result?.error === 'stale_ref' || result?.error === 'ref_not_found') {
    return {
      strategy: 'stale_ref',
      note: 'the next pass re-snapshots; no explicit re-read is needed',
    };
  }

  // THE NEW ONE. It worked, and the page did not move — the signature of a click
  // absorbed by an overlay, or a widget that ignores synthetic events. The
  // element list cannot show that; a screenshot can.
  if (result?.ok && result.changed !== true && action?.type === 'click') {
    return {
      strategy: 'use_vision',
      reason: 'click_had_no_effect',
    };
  }

  // SOMETHING IS ON TOP OF IT.
  // Accordion / <details> facets (Boulanger): collapse or scroll before vision —
  // a screenshot of a closed sort menu does not open Trier par.
  if (result?.error === 'covered') {
    if (looksLikeAccordionCover(result) && attemptCount < MAX_ATTEMPTS_BEFORE_ASKING) {
      const covererRef = resolveCovererRef(result, snapshot);
      if (covererRef && covererRef !== String(action?.ref || '')) {
        return {
          strategy: 'clear_coverer',
          ref: covererRef,
          reason: 'covered_by_accordion',
        };
      }
      if (action?.ref) {
        return {
          strategy: 'scroll_to_target',
          ref: String(action.ref),
          reason: 'covered_by_accordion',
        };
      }
    }

    // Sticky header over Filtrer: scroll the CTA into a clear band, clear
    // coveredRefs, retry — do NOT burn a vision turn or permanently avoid Filtrer.
    if (looksLikeStickyChromeCover(result) && action?.ref && attemptCount < MAX_ATTEMPTS_BEFORE_ASKING + 1) {
      return {
        strategy: 'scroll_to_target',
        ref: String(action.ref),
        reason: 'covered_by_sticky_header',
      };
    }

    if (attemptCount < MAX_ATTEMPTS_BEFORE_ASKING) {
      return {
        strategy: 'use_vision',
        reason: 'element_covered',
      };
    }

    if (looksLikeCmpCover(result)) {
      return {
        strategy: 'dismiss_overlay',
        reason: 'covered_by_cmp',
      };
    }

    const navUrl = sameSiteHttpHref(targetHref, pageUrl || snapshot?.url);
    if (navUrl && !coveredNavigateTried) {
      return {
        strategy: 'navigate_href',
        url: navUrl,
        reason: 'covered_has_href',
      };
    }

    return {
      strategy: 'ask_user_covered',
      question: COVERED_ASK,
      reason: 'element_covered',
    };
  }

  // The planner aimed `type` at something that is not a field — on
  // boulanger.com, at a product link. Asking the user would be absurd: they
  // said what to search for, and this is the planner's mistake to correct.
  if (result?.error === 'not_editable') {
    return {
      strategy: 'stale_ref',
      note: 'not a field — the next pass re-plans against a fresh element list',
    };
  }

  // Twice through the same action with nothing to show. Guessing a third time
  // is how a budget gets spent; the user can redirect in one sentence.
  if (attemptCount >= MAX_ATTEMPTS_BEFORE_ASKING && lastActionsMatch(history, action)) {
    return {
      strategy: 'ask_user_repeat',
      question:
        'Je bute sur la même étape. Voulez-vous que j’essaie autrement, que je passe à la suite, ou que je m’arrête ?',
    };
  }

  return null;
}

module.exports = {
  suggestRecovery,
  RETRY_WAIT_MS,
  MAX_ATTEMPTS_BEFORE_ASKING,
  looksLikeCmpCover,
  looksLikeAccordionCover,
  looksLikeStickyChromeCover,
  resolveCovererRef,
  sameSiteHttpHref,
  COVERED_ASK,
};
