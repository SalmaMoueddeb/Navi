/**
 * NAVI — was that action worth doing, and did it do anything?
 *
 * TWO QUESTIONS, ASKED AT TWO MOMENTS, and they are not the same question:
 *
 *   before   `evaluateActionQuality` — how likely is this to work? Feeds the
 *            log and the recovery decision. It does NOT stop the agent to ask
 *            permission: the whole point of the semi-autonomous design is that
 *            the user is not consulted between every click.
 *
 *   after    `evaluateActionResult` — did the page actually move? `ok` only
 *            says the call ran. A click that lands on an overlay reports `ok`
 *            and changes nothing, and the loop reads that as progress.
 *
 * THE RULE THAT SHAPES `detectChanges`: **refs are never compared across
 * snapshots.** `stamp()` removes every `data-navi-ref` and renumbers from 1 on
 * each pass, so ref 7 before and ref 7 after are almost certainly different
 * elements. Comparing them would produce a confident, meaningless answer — the
 * worst kind. Only url, title, scroll position, element COUNT and filled-field
 * COUNT are stable enough to compare.
 *
 * WHY `actionKey` IS IMPORTED AND NOT DEFINED HERE. It already exists in
 * `repeatDetection`, which owns the repeat question and documents why the key
 * carries the typed LENGTH rather than the typed text. A second copy would drift
 * from it, and the two would disagree about what "the same action" means.
 */

const { actionKey } = require('./repeatDetection');

/** Below this, the planner is guessing and the loop should prefer a recovery. */
const LOW_QUALITY = 0.4;
const MEDIUM_QUALITY = 0.7;

/** A scroll of less than this is the page settling, not the agent moving it. */
const MEANINGFUL_SCROLL_PX = 100;

/** Fewer than this many elements appearing or leaving is noise on a live page. */
const SIGNIFICANT_ELEMENT_DELTA = 5;

// "Afficher les 796 résultats" -> "Afficher les 5 résultats" changes neither
// the URL nor the element count nor any filled field — the three signals
// `detectChanges` had. A facet click (brand checkbox, price radio) on a page
// that filters in place is exactly this shape, and it is a real, measurable
// effect: this number is not decorative, it is the count of results.
const RESULT_COUNT_RE = /(\d[\d\s.,]*)\s*(r[ée]sultats?|results?|produits?|items?)/i;

/** The first result-count-shaped number in a snapshot's element labels, or null. */
function extractResultCount(snapshot) {
  for (const element of snapshot?.elements || []) {
    const match = RESULT_COUNT_RE.exec(element?.label || '');
    if (match) {
      const n = Number(match[1].replace(/[\s.,]/g, ''));
      if (Number.isFinite(n)) return n;
    }
  }
  return null;
}

function countFilledFields(snapshot) {
  const forms = snapshot?.semantic?.forms;
  if (Array.isArray(forms)) {
    return forms.reduce(
      (total, form) => total + ((form.filledFields || []).length || 0),
      0
    );
  }
  // No semantic block (an older snapshot, or the enrichment failed). Fall back
  // to the element list, which carries `filled` per control.
  return (snapshot?.elements || []).filter((element) => element.filled).length;
}

/**
 * What measurably changed between two snapshots.
 *
 * Every field here is chosen because it survives a re-stamp. Nothing that
 * depends on ref identity appears, by construction.
 */
function detectChanges(before, after) {
  if (!before || !after) {
    return {
      url: false,
      title: false,
      scrolled: 0,
      elementDelta: 0,
      filledDelta: 0,
      resultCountChanged: false,
    };
  }

  const beforeCount = (before.elements || []).length;
  const afterCount = (after.elements || []).length;

  const beforeResultCount = extractResultCount(before);
  const afterResultCount = extractResultCount(after);

  return {
    url: (before.url || '') !== (after.url || ''),
    title: (before.title || '') !== (after.title || ''),
    scrolled: Math.abs((after.scrollY || 0) - (before.scrollY || 0)),
    elementDelta: Math.abs(afterCount - beforeCount),
    filledDelta: countFilledFields(after) - countFilledFields(before),
    // A facet selection (brand checkbox, sort radio) that filters the page in
    // place changes none of the signals above — only this counter does.
    // `null` on either side (no page carries a result count, e.g. it is not
    // a listing page) never counts as a change: two unknowns are not a diff.
    resultCountChanged:
      beforeResultCount !== null &&
      afterResultCount !== null &&
      beforeResultCount !== afterResultCount,
    // Surfaced rather than scored: a validation message is the single most
    // useful thing on a page that refused an action, and it belongs in front of
    // the planner rather than in an arithmetic.
    errors: (after.semantic?.errors || []).slice(0, 3),
  };
}

/**
 * How likely is this action to achieve something?
 *
 * Multiplicative rather than additive: each doubt is independent, and two of
 * them should compound. Returns `shouldAsk` as ADVICE — the loop decides, and
 * currently only heeds it when the action has already failed or repeated.
 */
function evaluateActionQuality(action, { snapshot, history = [] } = {}) {
  const warnings = [];
  let score = 1.0;

  if (!action || !action.type) {
    return { score: 0, quality: 'low', warnings: ['no_action'], shouldAsk: true };
  }

  const elements = snapshot?.elements || [];
  const target = action.ref
    ? elements.find((element) => String(element.ref) === String(action.ref))
    : null;

  if (action.ref && !target) {
    // The planner named something that is not on the page we are looking at.
    // `checkAction` will refuse it anyway; scoring it zero means the recovery
    // path sees it coming.
    return { score: 0, quality: 'low', warnings: ['ref_not_in_snapshot'], shouldAsk: true };
  }

  if (target && target.inViewport === false) {
    // Off-screen elements can be operated, but a click there is more likely to
    // be intercepted by something between us and it.
    score *= 0.7;
    warnings.push('not_in_viewport');
  }

  if (target && target.disabled) {
    score *= 0.3;
    warnings.push('element_disabled');
  }

  // The planner's own estimate. Only ever lowers the score: a model claiming
  // 1.0 does not get to overrule the observations above.
  const confidence = typeof action.confidence === 'number' ? action.confidence : 1;
  if (confidence < MEDIUM_QUALITY) {
    score *= confidence;
    if (confidence < 0.5) warnings.push('low_planner_confidence');
  }

  // Repetition, from the history the loop already keeps. Exponential because
  // the second identical action is a worry and the fourth is a loop.
  const key = actionKey(action);
  let repeats = 0;
  for (let i = history.length - 1; i >= 0 && i >= history.length - 4; i -= 1) {
    const past = history[i];
    if (!past || past.type !== action.type) break;
    if (actionKey(past) !== key) break;
    repeats += 1;
  }
  if (repeats > 0) {
    score *= Math.pow(0.5, repeats);
    warnings.push('repeated_action');
  }

  if (snapshot?.semantic?.isLoading) {
    // Acting on a page that is still rendering is how a ref goes stale between
    // the plan and the click.
    score *= 0.8;
    warnings.push('page_loading');
  }

  if ((snapshot?.semantic?.errors || []).length > 0) {
    // Not a penalty on the action — a flag that the page is already unhappy and
    // the planner may be working around a problem it cannot see.
    warnings.push('page_shows_errors');
  }

  const quality = score >= MEDIUM_QUALITY ? 'high' : score >= LOW_QUALITY ? 'medium' : 'low';
  return { score, quality, warnings, shouldAsk: score < LOW_QUALITY };
}

/**
 * Did the action actually do something?
 *
 * `impact` is what the recovery decision reads:
 *
 *   major        the page is somewhere else entirely
 *   significant  the page rearranged itself
 *   minor        something moved, filled or scrolled
 *   none         nothing measurable happened — the interesting case
 */
function evaluateActionResult(action, result, beforeSnapshot, afterSnapshot) {
  if (!result?.ok) {
    return {
      impact: 'none',
      changes: null,
      recovery: { needsStrategy: true, reason: result?.error || 'failed' },
    };
  }

  const changes = detectChanges(beforeSnapshot, afterSnapshot);

  // The in-page executor's own verdict, which knows things a snapshot diff
  // cannot — whether typed text survived the framework's next render.
  if (result.changed === false) {
    const type = action?.type;
    // Typed text reverted: trust the executor even if a spinner moved the DOM.
    if (type === 'type') {
      return {
        impact: 'none',
        changes,
        recovery: { needsStrategy: true, reason: 'silent_action' },
      };
    }
    // Clicks/submits on SPAs (YouTube search): URL unchanged but results rendered.
    // A facet click that only moves the result counter (changes.resultCountChanged)
    // belongs in this same "something really happened" set.
    if (
      (type === 'click' || type === 'submit') &&
      (changes.elementDelta > SIGNIFICANT_ELEMENT_DELTA ||
        changes.url ||
        changes.title ||
        changes.resultCountChanged)
    ) {
      // WHEN THE EXECUTOR SAYS THE CLICK DID NOTHING, IT DID NOTHING.
      //
      // This branch was written before the ActionOutcome contract and reads only
      // the snapshot diff, so a URL change won outright — `impact: major`,
      // `recovery: null`. On fnac.com that scored two wrong clicks as goal
      // progress:
      //
      //     effect: "no_effect", changed: false, impact: "major"
      //
      // once for « Trouver mon magasin » clicked instead of the search box, once
      // for a product card clicked instead of the sort control. Four of six
      // budget steps went on the detour, the sub-goals were marked done, and
      // Navi announced it had finished — from the store locator.
      //
      // Something moved the page; it was not this click. `significant` keeps the
      // next plan working against the page that is actually there, while
      // `chargeKind` bills it to the recovery reserve rather than the goal, and
      // the recovery reason tells the agent its click missed.
      if (result?.effect === 'no_effect') {
        return {
          impact: 'significant',
          changes,
          recovery: { needsStrategy: true, reason: 'silent_action' },
        };
      }
      return {
        impact: changes.url ? 'major' : 'significant',
        changes,
        recovery: null,
      };
    }
    return {
      impact: 'none',
      changes,
      recovery: { needsStrategy: true, reason: 'silent_action' },
    };
  }

  // Use the executor's effect classification when available (ActionOutcome contract).
  // effect: navigation | dom_change | value_change | visual_change | no_effect
  const executorEffect = result?.effect || null;

  if (
    executorEffect === 'no_effect' &&
    !changes.url &&
    !changes.title &&
    !changes.resultCountChanged
  ) {
    // The executor says nothing happened AND the snapshot confirms it.
    // This is the "click → ok but NO EFFECT" bug path, now explicitly caught.
    return {
      impact: 'none',
      changes,
      recovery: { needsStrategy: true, reason: 'silent_action' },
    };
  }

  // THE EXECUTOR'S VERDICT OUTRANKS THE SNAPSHOT DIFF.
  //
  // `no_effect` means the in-page executor watched the click land and saw it do
  // nothing. When the URL then changes anyway, something moved the page — the
  // site's own router, a pending redirect, a stray handler — but not this
  // action, and crediting it is how two wrong clicks became a declared success
  // on fnac.com:
  //
  //     effect: "no_effect", changed: false, impact: "major"
  //
  // Once, on « Trouver mon magasin » clicked instead of the search box. Again on
  // a product card clicked instead of the sort control. Both billed as goal
  // progress, four of six budget steps spent, sub-goals marked done, and Navi
  // announcing it had finished from the store locator.
  //
  // `significant` rather than `none`: the page really is different and the next
  // plan must be made against it. But it is not this action's achievement, and
  // `chargeKind` bills it to the recovery reserve instead of the goal budget.
  const silentButMoved = executorEffect === 'no_effect';

  let impact = 'none';
  if (changes.url && silentButMoved) impact = 'significant';
  else if (changes.url) impact = 'major';
  else if (executorEffect === 'navigation') impact = 'major';
  else if (changes.elementDelta > SIGNIFICANT_ELEMENT_DELTA || changes.resultCountChanged)
    impact = 'significant';
  else if (executorEffect === 'dom_change' || executorEffect === 'value_change') impact = 'minor';
  else if (changes.filledDelta > 0) impact = 'minor';
  else if (changes.scrolled > MEANINGFUL_SCROLL_PX) impact = 'minor';
  else if (changes.title) impact = 'minor';
  else if (executorEffect === 'visual_change') impact = 'minor';

  if (impact === 'none') {
    return {
      impact,
      changes,
      recovery: { needsStrategy: true, reason: 'silent_action' },
    };
  }

  return { impact, changes, recovery: null };
}

module.exports = {
  evaluateActionQuality,
  evaluateActionResult,
  detectChanges,
  extractResultCount,
  LOW_QUALITY,
  MEDIUM_QUALITY,
  SIGNIFICANT_ELEMENT_DELTA,
  MEANINGFUL_SCROLL_PX,
};
