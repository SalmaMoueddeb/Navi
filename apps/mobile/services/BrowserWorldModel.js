/**
 * NAVI — Browser World Model.
 *
 * The world model is the agent's memory of the browser, maintained across
 * snapshots. It gives the planner what a flat element list cannot: element
 * identity across re-stamps, page hierarchy, and form grouping.
 *
 * WHY THIS EXISTS: The current planner receives a flat list of up to 100
 * interactive elements per call, with no page hierarchy, no form grouping, no
 * site structure memory, and no element identity across snapshots (refs
 * renumber from 1 each time). The planner cannot tell whether "the search box"
 * it is looking at is the same search box it tried to fill three steps ago.
 *
 * WHAT IT TRACKS:
 *
 *   - Element identity via fingerprints (tag + role + label + position bucket)
 *   - Form grouping (which fields belong to which form)
 *   - Page hierarchy (which elements are in the header, main, footer)
 *   - Navigation history (last 5 URLs)
 *   - Snapshot lineage (monotonic snapshot_id)
 *
 * WHAT IT DOES NOT DO: send the entire DOM to the LLM. The world model is
 * serialized to a compact summary for the planner prompt — fingerprints and
 * structure, not raw HTML.
 */

// Fingerprint matching threshold: two elements with the same fingerprint are
// considered the same element. The fingerprint is intentionally fuzzy — it
// uses a position BUCKET (not exact position) so scrolling does not break
// identity.

class BrowserWorldModel {
  constructor() {
    this._snapshotId = 0;
    this._previousUrls = []; // last 5
    this._currentUrl = null;
    this._pageTitle = null;
    this._pageType = null; // from Agent 6
    this._elements = []; // InteractiveElement[] with fingerprints
    this._forms = []; // FormGroup[]
    this._elementIndex = new Map(); // fingerprint → element
    this._siteContext = null; // from crawl hints
  }

  /**
   * Ingest a new snapshot and update the world model.
   *
   * @param {object} snapshot — the raw snapshot from naviAgentScripts.stamp()
   * @param {object} [analysis] — Agent 6's page analysis (optional)
   * @param {object} [crawlHints] — site structure hints from Agent 5 (optional)
   * @returns {{ newElements: number, goneElements: number, changedElements: number }}
   */
  update(snapshot, analysis = null, crawlHints = null) {
    this._snapshotId += 1;

    // Track URL history
    const url = snapshot?.url || null;
    if (url && url !== this._currentUrl) {
      if (this._currentUrl) {
        this._previousUrls.unshift(this._currentUrl);
        if (this._previousUrls.length > 5) this._previousUrls.length = 5;
      }
      this._currentUrl = url;
    }
    this._pageTitle = snapshot?.title || null;
    this._pageType = analysis?.page_type || this._pageType;
    this._siteContext = crawlHints || this._siteContext;

    const rawElements = snapshot?.elements || [];
    const newElements = [];
    const goneFingerprints = new Set(this._elementIndex.keys());
    let changedCount = 0;

    for (const el of rawElements) {
      const fp = el.fingerprint || this._computeFallbackFingerprint(el);
      const existing = this._elementIndex.get(fp);

      if (existing) {
        // Known element — update mutable state
        const changed =
          existing.filled !== el.filled ||
          existing.disabled !== el.disabled ||
          existing.inViewport !== el.inViewport;
        if (changed) changedCount += 1;

        existing.ref = el.ref; // update per-snapshot ref
        existing.filled = el.filled;
        existing.disabled = el.disabled;
        existing.inViewport = el.inViewport;
        existing.valueLength = el.valueLength;
        existing.selectedIndex = el.selectedIndex;
        goneFingerprints.delete(fp);
      } else {
        // New element
        const element = {
          ref: el.ref,
          fingerprint: fp,
          tag: el.tag,
          type: el.type,
          role: el.role,
          label: el.label,
          placeholder: el.placeholder,
          filled: el.filled,
          valueLength: el.valueLength,
          required: el.required,
          sensitive: el.sensitive,
          disabled: el.disabled,
          inViewport: el.inViewport,
          inShadow: el.inShadow,
          inFrame: el.inFrame,
          customHost: el.customHost,
          href: el.href,
          firstSeenSnapshot: this._snapshotId,
        };
        this._elementIndex.set(fp, element);
        newElements.push(element);
      }
    }

    // Remove elements that disappeared
    for (const fp of goneFingerprints) {
      this._elementIndex.delete(fp);
    }

    this._elements = Array.from(this._elementIndex.values());

    // Group form fields
    this._rebuildFormGroups();

    return {
      newElements: newElements.length,
      goneElements: goneFingerprints.size,
      changedElements: changedCount,
    };
  }

  /**
   * Fallback fingerprint for elements that lack one (older snapshots).
   * Uses the same algorithm as the in-page stamp().
   */
  _computeFallbackFingerprint(el) {
    return [
      el.tag || '',
      el.role || '',
      (el.label || '').slice(0, 60).toLowerCase(),
      '0', // no position info available
    ].join('|');
  }

  /**
   * Group form fields into logical forms. A form group is a set of elements
   * that share a common ancestor form or fieldset, identified by the closest
   * form element's fingerprint.
   */
  _rebuildFormGroups() {
    // For now, group by the form element's fingerprint if available,
    // otherwise group by proximity (elements with sequential refs are likely
    // in the same form).
    const formMap = new Map();

    for (const el of this._elements) {
      if (el.tag === 'form') {
        const formFp = el.fingerprint;
        if (!formMap.has(formFp)) {
          formMap.set(formFp, {
            fingerprint: formFp,
            label: el.label || null,
            fields: [],
            submitRef: null,
          });
        }
      }
    }

    // Assign fields to forms: for now, assign all input/textarea/select to the
    // first form group (a proper implementation would use DOM ancestry, but
    // the in-page script doesn't have access to it — this is a heuristic).
    const firstForm = formMap.values().next().value;
    if (firstForm) {
      for (const el of this._elements) {
        if (
          el.tag === 'input' ||
          el.tag === 'textarea' ||
          el.tag === 'select' ||
          el.customHost
        ) {
          if (!el.sensitive) {
            firstForm.fields.push(el.fingerprint);
          }
          if (el.type === 'submit' || el.role === 'button') {
            firstForm.submitRef = el.fingerprint;
          }
        }
      }
    }

    this._forms = Array.from(formMap.values());
  }

  /**
   * Look up an element by its fingerprint.
   */
  getElement(fingerprint) {
    return this._elementIndex.get(fingerprint) || null;
  }

  /**
   * Look up an element by its current ref (per-snapshot).
   */
  getElementByRef(ref) {
    const key = String(ref);
    for (const el of this._elements) {
      if (String(el.ref) === key) return el;
    }
    return null;
  }

  /**
   * Check whether an element existed in the previous snapshot (i.e., was seen
   * before the current update).
   */
  isKnown(fingerprint) {
    const el = this._elementIndex.get(fingerprint);
    return el && el.firstSeenSnapshot < this._snapshotId;
  }

  /**
   * Serialize the world model for the planner prompt.
   *
   * Returns a compact JSON object — NOT the full DOM. Includes:
   *   - current URL and page title
   *   - element count
   *   - form groups with field counts
   *   - navigation history
   *   - element list with fingerprints
   */
  serialize() {
    return {
      snapshot_id: this._snapshotId,
      current_url: this._currentUrl,
      page_title: this._pageTitle,
      page_type: this._pageType,
      previous_urls: [...this._previousUrls],
      element_count: this._elements.length,
      form_count: this._forms.length,
      forms: this._forms.map((f) => ({
        label: f.label,
        field_count: f.fields.length,
        has_submit: !!f.submitRef,
      })),
      site_context: this._siteContext,
      elements: this._elements.map((el) => ({
        ref: el.ref,
        fingerprint: el.fingerprint,
        tag: el.tag,
        type: el.type,
        role: el.role,
        label: el.label,
        placeholder: el.placeholder,
        filled: el.filled,
        valueLength: el.valueLength,
        required: el.required,
        disabled: el.disabled,
        inViewport: el.inViewport,
        customHost: el.customHost,
        href: el.href,
        form_group: this._formGroupFor(el.fingerprint),
      })),
    };
  }

  /**
   * Which form group (if any) this element belongs to.
   */
  _formGroupFor(fingerprint) {
    for (let i = 0; i < this._forms.length; i++) {
      if (this._forms[i].fields.includes(fingerprint)) return i;
    }
    return null;
  }

  /**
   * Get a summary suitable for logging/debugging.
   */
  get summary() {
    return {
      snapshot_id: this._snapshotId,
      url: this._currentUrl,
      title: this._pageTitle,
      elements: this._elements.length,
      forms: this._forms.length,
      previous_urls: this._previousUrls.length,
    };
  }
}

module.exports = BrowserWorldModel;
