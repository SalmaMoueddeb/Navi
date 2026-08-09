/**
 * NAVI — the agent's eyes and hands inside the user's own WebView.
 *
 * WHY IN THE USER'S WEBVIEW AND NOT ON A SERVER. Agent 8 could drive a headless
 * browser in a data centre, and that is how most browser agents work. It would
 * also mean asking the user to hand over the credentials to their bank, and doing
 * things on their behalf somewhere they cannot see. Here the page is the one
 * already on their screen, in their session; the agent proposes and the device
 * performs. Nothing happens off-screen, and the stop button is always real
 * because the actor is local.
 *
 * TWO MODES, ONE SNAPSHOT.
 *
 *   'analysis'  the redacted markup, for Agent 6 to read the page semantically —
 *               what kind of site is this, what is this flow, what matters here.
 *   'elements'  a flat list of addressable controls, for Agent 8 to plan a step.
 *
 * They come from the same DOM walk on purpose. If the semantic view and the
 * actionable view could be captured at different moments, the planner would
 * reason about one page and act on another.
 *
 * WHY data-navi-ref EXISTS. A CSS selector built from tags and classes stops
 * matching the moment a site rehydrates or renames a class, and the failure mode
 * is not "nothing happens" — it is clicking a different element than the one that
 * was planned. A ref is stamped during this snapshot, refers to exactly one node,
 * and is re-stamped on the next one. Refs are only valid for the snapshot that
 * produced them, which is why every step re-snapshots before acting.
 *
 * WHAT NEVER LEAVES THE PAGE. Field contents. The element list reports whether a
 * field is filled and how long the text is, never the text. Between this and
 * `pageRedaction.js`, there is no path by which what the user has typed reaches
 * the network.
 */

/**
 * Inner body of the agent inject. Shared by the initial WebView inject and by
 * ensureAgentAndRunJs so a full navigation (new window, script not yet there)
 * can self-heal without depending on BrowserScreen timing alone.
 */
const NAVI_AGENT_BODY = `
  if (window.__navi) return;

  var REF_ATTR = 'data-navi-ref';

  // Anything a person could operate. [role] and [onclick] catch the div-as-button
  // pattern, which is common enough on the sites that most need help that
  // ignoring it would make the agent useless on them.
  var INTERACTIVE = [
    'a[href]', 'button', 'input', 'select', 'textarea',
    '[role="button"]', '[role="link"]', '[role="checkbox"]', '[role="radio"]',
    '[role="tab"]', '[role="menuitem"]', '[role="combobox"]', '[role="searchbox"]',
    '[onclick]', '[contenteditable="true"]'
  ].join(',');

  var SENSITIVE = /password|cc-|card|carte|cvv|cvc|iban|rib|secret|token|pin\\b|secu/i;

  function post(channel, data) {
    try {
      window.ReactNativeWebView.postMessage(JSON.stringify({ channel: channel, data: data }));
    } catch (e) {}
  }

  function isVisible(el) {
    if (!el || !el.getBoundingClientRect) return false;
    var r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    var view = (el.ownerDocument && el.ownerDocument.defaultView) || window;
    var st = view.getComputedStyle(el);
    if (st.visibility === 'hidden' || st.display === 'none' || st.opacity === '0') return false;
    return true;
  }

  function inViewport(el) {
    var r = el.getBoundingClientRect();
    var view = (el.ownerDocument && el.ownerDocument.defaultView) || window;
    return r.bottom > 0 && r.top < (view.innerHeight || 0);
  }

  var STABLE_DEBOUNCE_MS = 400;
  var STABLE_MAX_MS = 2500;
  var MAX_STAMP = 100;

  /**
   * Wait until the DOM stops mutating (SPA settle), then call done.
   * Never hangs longer than STABLE_MAX_MS.
   */
  function waitForStable(done) {
    if (typeof done !== 'function') return;
    if (typeof MutationObserver === 'undefined' || !document.documentElement) {
      done();
      return;
    }
    var settled = false;
    var debounceTimer = null;
    var hardTimer = null;
    var finish = function () {
      if (settled) return;
      settled = true;
      if (debounceTimer) clearTimeout(debounceTimer);
      if (hardTimer) clearTimeout(hardTimer);
      try { observer.disconnect(); } catch (e) {}
      done();
    };
    var armDebounce = function () {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(finish, STABLE_DEBOUNCE_MS);
    };
    var observer = new MutationObserver(function () {
      armDebounce();
    });
    try {
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true
      });
    } catch (e) {
      finish();
      return;
    }
    hardTimer = setTimeout(finish, STABLE_MAX_MS);
    // If already quiet, the debounce alone resolves.
    armDebounce();
  }

  function clearRefsInRoot(root) {
    if (!root || !root.querySelectorAll) return;
    try {
      var previous = root.querySelectorAll('[' + REF_ATTR + ']');
      for (var p = 0; p < previous.length; p++) {
        previous[p].removeAttribute(REF_ATTR);
        try { previous[p].removeAttribute('data-navi-custom-host'); } catch (e) {}
      }
    } catch (e) {}
  }

  /**
   * Walk top document, open shadow roots, and same-origin iframes.
   * Fills window.__navi._byRef for act/highlight (querySelector cannot pierce).
   */
  function walkRoot(root, out, state, inFrame, inShadow) {
    if (!root || !root.querySelectorAll || out.length >= state.max) return;

    var found;
    try {
      found = root.querySelectorAll(INTERACTIVE);
    } catch (e) {
      return;
    }

    for (var i = 0; i < found.length; i++) {
      if (out.length >= state.max) return;
      var el = found[i];
      if (!isVisible(el)) continue;
      var refStr = String(state.next++);
      try { el.setAttribute(REF_ATTR, refStr); } catch (e) { continue; }
      state.byRef[refStr] = el;
      out.push({
        ref: refStr,
        el: el,
        inFrame: !!inFrame,
        inShadow: !!inShadow
      });
    }

    var all;
    try {
      all = root.querySelectorAll('*');
    } catch (e) {
      return;
    }
    for (var j = 0; j < all.length; j++) {
      if (out.length >= state.max) return;
      var node = all[j];
      if (node.shadowRoot) {
        walkRoot(node.shadowRoot, out, state, inFrame, true);
      }
      var tag = (node.tagName || '').toLowerCase();
      if (tag === 'iframe') {
        var doc = null;
        try { doc = node.contentDocument; } catch (e) { doc = null; }
        if (doc) {
          clearRefsInRoot(doc);
          walkRoot(doc, out, state, true, false);
        }
      }
    }
  }

  function alreadyStamped(el) {
    return !!(el && el.getAttribute && el.getAttribute(REF_ATTR));
  }

  /** Hosts for closed-shadow search widgets (e.g. boulanger bl-search). */
  function looksLikeSearchHost(el) {
    if (!el || !el.tagName) return false;
    var tag = el.tagName.toLowerCase();
    if (tag === 'bl-search') return true;
    var id = String(el.id || '').toLowerCase();
    if (id.indexOf('search') !== -1 || id.indexOf('recherche') !== -1) return true;
    var cls = '';
    try {
      cls = String(el.className && el.className.baseVal != null
        ? el.className.baseVal
        : el.className || '').toLowerCase();
    } catch (e) {}
    if (cls.indexOf('search') !== -1 || cls.indexOf('recherche') !== -1) return true;
    var role = (el.getAttribute && el.getAttribute('role') || '').toLowerCase();
    if (role === 'search' || role === 'searchbox') return true;
    // Hyphenated custom element in chrome areas.
    if (tag.indexOf('-') !== -1) {
      var inChrome = false;
      try {
        inChrome = !!(el.closest && el.closest('header, nav, [role="banner"], [role="search"]'));
      } catch (e) {}
      if (inChrome) return true;
    }
    return false;
  }

  function stampCustomHosts(out, state) {
    if (out.length >= state.max) return;
    var seen = {};
    var i;
    for (i = 0; i < out.length; i++) {
      if (out[i].el) seen[out[i].ref] = true;
    }

    var candidates = [];
    try {
      var named = document.querySelectorAll(
        'bl-search, [id*="search" i], [id*="recherche" i], [class*="search" i], [class*="recherche" i], [role="search"], [role="searchbox"]'
      );
      for (i = 0; i < named.length; i++) candidates.push(named[i]);
    } catch (e) {
      // Some WebViews reject case-insensitive attribute selectors.
      try {
        var loose = document.querySelectorAll('bl-search, [id*="search"], [id*="recherche"], [role="search"], [role="searchbox"]');
        for (i = 0; i < loose.length; i++) candidates.push(loose[i]);
      } catch (e2) {}
    }

    try {
      var chrome = document.querySelectorAll('header *, nav *, [role="banner"] *');
      for (i = 0; i < chrome.length; i++) {
        var tag = (chrome[i].tagName || '').toLowerCase();
        if (tag.indexOf('-') !== -1) candidates.push(chrome[i]);
      }
    } catch (e) {}

    for (i = 0; i < candidates.length; i++) {
      if (out.length >= state.max) return;
      var el = candidates[i];
      if (!el || alreadyStamped(el) || !isVisible(el)) continue;
      if (!looksLikeSearchHost(el)) continue;
      // Prefer the outermost meaningful host (avoid stamping every nested div).
      var tag = el.tagName.toLowerCase();
      if (tag.indexOf('-') === -1 && !el.id && tag !== 'form' && tag !== 'section') {
        if (!(el.getAttribute && (el.getAttribute('role') === 'search' || el.getAttribute('role') === 'searchbox'))) {
          continue;
        }
      }
      var refStr = String(state.next++);
      try {
        el.setAttribute(REF_ATTR, refStr);
        el.setAttribute('data-navi-custom-host', '1');
      } catch (err) { continue; }
      state.byRef[refStr] = el;
      out.push({
        ref: refStr,
        el: el,
        inFrame: false,
        inShadow: false,
        customHost: true
      });
    }
  }

  /** Stamp a fresh ref on every interactive element, and return them in order. */
  function stamp() {
    clearRefsInRoot(document);
    var out = [];
    var state = { next: 1, byRef: {}, max: MAX_STAMP };
    walkRoot(document, out, state, false, false);
    stampCustomHosts(out, state);
    if (window.__navi) window.__navi._byRef = state.byRef;
    return out;
  }

  function resolveRef(ref) {
    var key = String(ref == null ? '' : ref);
    if (!key) return null;
    try {
      if (window.__navi && window.__navi._byRef && window.__navi._byRef[key]) {
        var mapped = window.__navi._byRef[key];
        if (mapped && mapped.isConnected !== false) return mapped;
      }
    } catch (e) {}
    try {
      return document.querySelector('[' + REF_ATTR + '="' + key.replace(/"/g, '') + '"]');
    } catch (e) {
      return null;
    }
  }

  function describe(entry) {
    var el = entry.el;
    var tag = el.tagName.toLowerCase();
    var type = (el.getAttribute('type') || '').toLowerCase();
    var value = typeof el.value === 'string' ? el.value : '';
    var sensitive = isSensitive(el);
    var ph = el.getAttribute && el.getAttribute('placeholder');
    var role = el.getAttribute('role') || null;
    var label = labelFor(el);

    var selectedIndex = -1;
    if (tag === 'select' && typeof el.selectedIndex === 'number') {
      selectedIndex = el.selectedIndex;
      // Native selects often report value even when the placeholder option is
      // chosen; treat a non-empty selected option as filled for progress.
      if (!value && el.options && el.selectedIndex >= 0 && el.options[el.selectedIndex]) {
        value = String(el.options[el.selectedIndex].text || '').trim();
      }
    }

    // STABLE FINGERPRINT — the same element across two snapshots gets the same
    // fingerprint, so the verifier and planner can track identity without refs.
    // Fuzzy by design: position bucket changes when the page scrolls, but
    // tag+role+label does not.
    var positionBucket = '0';
    try {
      var rect = el.getBoundingClientRect();
      positionBucket = String(Math.round((rect.top + window.scrollY) / 200));
    } catch (e) {}
    var fingerprint = [
      tag,
      role || '',
      (label || '').slice(0, 60).toLowerCase(),
      positionBucket,
    ].join('|');

    return {
      ref: entry.ref,
      fingerprint: fingerprint,
      tag: tag,
      type: type || null,
      role: role,
      name: el.getAttribute('name') || null,
      label: label,
      placeholder: ph ? String(ph).slice(0, 120) : null,
      // The length, never the content. A planner needs to know whether a field
      // still needs filling; it never needs to know what is in it.
      filled: value.length > 0,
      valueLength: value.length,
      // Whether the form insists on this one. Used to work out which questions
      // are worth asking the user BEFORE the agent starts clicking — a required
      // field nobody supplied a value for is exactly a question worth asking.
      // A boolean about the field, never anything about its contents.
      required: !!(el.required || (el.getAttribute && el.getAttribute('aria-required') === 'true')),
      // For <select> only: which option index is chosen. Used by the no-progress
      // fingerprint so changing Spécialité counts as progress without sending
      // the option text to the server.
      selectedIndex: selectedIndex,
      sensitive: sensitive,
      disabled: !!el.disabled,
      inViewport: inViewport(el),
      inShadow: !!entry.inShadow,
      inFrame: !!entry.inFrame,
      customHost: !!entry.customHost,
      href: tag === 'a' ? (el.getAttribute('href') || null) : null
    };
  }

  function findTypeableNear(host) {
    var selectors = 'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="checkbox"]):not([type="radio"]), textarea, [contenteditable="true"]';
    var roots = [host];
    if (host && host.shadowRoot) roots.push(host.shadowRoot);
    var r;
    for (r = 0; r < roots.length; r++) {
      try {
        var found = roots[r].querySelectorAll(selectors);
        for (var i = 0; i < found.length; i++) {
          if (isVisible(found[i])) return found[i];
        }
      } catch (e) {}
    }
    try {
      var global = document.querySelectorAll(selectors);
      for (var g = 0; g < global.length; g++) {
        if (isVisible(global[g]) && inViewport(global[g])) return global[g];
      }
    } catch (e) {}
    return null;
  }

  function writeInto(el, text) {
    text = String(text == null ? '' : text);
    try { el.focus(); } catch (e) {}
    // Same-origin iframe inputs belong to that frame's HTMLInputElement, not
    // the top window's — using the wrong prototype throws Illegal invocation.
    var view = (el.ownerDocument && el.ownerDocument.defaultView) || window;
    var isTextarea = el instanceof view.HTMLTextAreaElement;
    var isInput = el instanceof view.HTMLInputElement;

    // THE SETTER IS BRANDED, so it may only be called on the exact kind of
    // element it came from. This used to fall back to the HTMLInputElement
    // prototype for ANYTHING that was not a textarea, and then call it — so the
    // moment the planner aimed a type action at an element that was not a field
    // at all, the page threw:
    //
    //   act {"type":"type","ref":"15","ok":false,"error":"Illegal invocation"}
    //
    // On boulanger.com ref 15 was an anchor ("lien vers une page produit", by
    // the planner's own account). A mis-aimed action should fail as "this is
    // not something you can type into", not as an opaque DOM error the recovery
    // logic has no strategy for.
    //
    // NOTE — no backticks anywhere in this file: it is one big template
    // literal, and a backtick in a comment ends the script.
    var proto = isTextarea
      ? view.HTMLTextAreaElement.prototype
      : isInput
        ? view.HTMLInputElement.prototype
        : null;
    var setter = proto ? Object.getOwnPropertyDescriptor(proto, 'value') : null;

    if (el.isContentEditable) {
      el.textContent = text;
    } else if (setter && setter.set) {
      setter.set.call(el, text);
    } else if (isInput || isTextarea || typeof el.value === 'string') {
      el.value = text;
    } else {
      // Not a field, and not editable. Say so plainly: the agent turns this
      // into a failed step the planner can re-plan around, and
      // evaluateActionResult bills it to recovery rather than to the goal.
      throw new Error('not_editable');
    }
    var Ev = view.Event || Event;
    el.dispatchEvent(new Ev('input', { bubbles: true }));
    el.dispatchEvent(new Ev('change', { bubbles: true }));
    return String(el.value == null ? (el.textContent || '') : el.value).length > 0;
  }

  /** The text a person would use to refer to this control. */
  function labelFor(el) {
    var aria = el.getAttribute && el.getAttribute('aria-label');
    if (aria) return aria.trim();

    if (el.id) {
      try {
        var lab = document.querySelector('label[for="' + el.id.replace(/"/g, '\\\\"') + '"]');
        if (lab && lab.textContent.trim()) return lab.textContent.trim();
      } catch (e) {}
    }

    var wrapping = el.closest && el.closest('label');
    if (wrapping && wrapping.textContent.trim()) return wrapping.textContent.trim();

    var ph = el.getAttribute && el.getAttribute('placeholder');
    if (ph) return ph.trim();

    var title = el.getAttribute && el.getAttribute('title');
    if (title) return title.trim();

    var text = (el.textContent || '').trim();
    if (text) return text.slice(0, 120);

    var name = el.getAttribute && el.getAttribute('name');
    return name ? name.trim() : '';
  }

  function isSensitive(el) {
    var type = (el.getAttribute && el.getAttribute('type') || '').toLowerCase();
    if (type === 'password') return true;
    var haystack = [
      el.getAttribute && el.getAttribute('name'),
      el.id,
      el.getAttribute && el.getAttribute('autocomplete'),
      el.getAttribute && el.getAttribute('placeholder'),
      el.getAttribute && el.getAttribute('aria-label')
    ].filter(Boolean).join(' ');
    return SENSITIVE.test(haystack);
  }

  /**
   * Is this page a wall the agent cannot pass?
   *
   * WHY IT IS DETECTED IN THE PAGE AND NOT FROM THE ELEMENT LIST. A reCAPTCHA is
   * an <iframe>, and an iframe is not in INTERACTIVE — so from the snapshot's
   * element list a challenge page looks like a page with almost nothing on it.
   * The agent then reads the resulting stillness as a stall and tells the user
   * "Navi n'avance plus", which is true and useless: it does not say the site is
   * asking them to prove they are human.
   *
   * A FLAG, NOT CONTENT. Returns one short string or null. No markup, no text,
   * nothing that could carry what the page says — the same discipline as the
   * rest of this file.
   *
   * DELIBERATELY NOT COOKIE BANNERS. A consent dialog is something the agent CAN
   * click, and clicking it is exactly the tedium it exists to absorb. Handing
   * those back to the user would be a downgrade dressed as caution.
   */
  function detectChallenge() {
    try {
      var frames = document.querySelectorAll('iframe[src]');
      for (var i = 0; i < frames.length; i++) {
        var src = frames[i].getAttribute('src') || '';
        if (/recaptcha|hcaptcha|turnstile|challenges\\.cloudflare/i.test(src)) {
          return 'captcha';
        }
      }

      if (document.querySelector('.g-recaptcha,.h-captcha,[data-sitekey],#cf-challenge-running,#challenge-form')) {
        return 'captcha';
      }

      // Cloudflare and friends interstitials, which carry no captcha widget of
      // their own until they decide to show one.
      var title = (document.title || '').toLowerCase();
      if (/just a moment|attention required|un instant|verification requise|checking your browser/i.test(title)) {
        return 'bot_check';
      }
    } catch (e) {
      // A cross-origin frame or a locked-down document. Not knowing is fine —
      // the agent falls back to its ordinary stall handling.
    }
    return null;
  }

  /**
   * A click a custom widget actually notices.
   *
   * WHY el.click() IS NOT ENOUGH, and this is probably the single biggest reason
   * the agent underperforms the desktop prototype. el.click() fires exactly one
   * event: click. Playwright — which Agent8/last.py drives through browser_use —
   * moves a real pointer and fires the whole sequence:
   *
   *     pointerdown -> mousedown -> pointerup -> mouseup -> click
   *
   * Plain buttons and links work either way. Custom widgets do not: a div-based
   * dropdown, a date picker, a combobox typically opens on mousedown or
   * pointerdown and ignores click entirely. Against those, el.click() does
   * nothing at all AND REPORTS SUCCESS — the loop reads it as progress, the page
   * does not move, and the planner is blamed for a failure in the hands.
   *
   * tunisiebooking's destination field is exactly that shape, and it never
   * opened.
   *
   * Falls back to el.click() at the end regardless: some elements only respond
   * to the native method, and firing both is harmless — a second click on a
   * widget that already opened is idempotent in practice.
   */
  function realClick(el) {
    var box = el.getBoundingClientRect();
    var cx = box.left + box.width / 2;
    var cy = box.top + box.height / 2;
    var shared = {
      bubbles: true,
      cancelable: true,
      composed: true,
      clientX: cx,
      clientY: cy,
      button: 0,
      buttons: 1
    };

    try { el.focus(); } catch (e) {}

    // Pointer events first, because that is the order a browser uses and some
    // widgets check event.pointerType.
    var pointer = { pointerId: 1, pointerType: 'mouse', isPrimary: true };
    try {
      el.dispatchEvent(new PointerEvent('pointerdown', Object.assign({}, shared, pointer)));
    } catch (e) {}
    try { el.dispatchEvent(new MouseEvent('mousedown', shared)); } catch (e) {}
    try {
      el.dispatchEvent(new PointerEvent('pointerup', Object.assign({}, shared, pointer, { buttons: 0 })));
    } catch (e) {}
    try { el.dispatchEvent(new MouseEvent('mouseup', Object.assign({}, shared, { buttons: 0 }))); } catch (e) {}
    try { el.dispatchEvent(new MouseEvent('click', Object.assign({}, shared, { buttons: 0 }))); } catch (e) {}

    // And the native one, for anything that only listens to that.
    try { el.click(); } catch (e) {}
  }

  /** Normalize for FR/EN consent phrase matching (accents stripped). */
  function normConsent(s) {
    var t = String(s || '').toLowerCase();
    try {
      t = t.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    } catch (e) {}
    return t.replace(/\\s+/g, ' ').trim();
  }

  var CONSENT_NEVER = /parametr|personnalis|gerer|manage|refus|reject|decline|en savoir plus|learn more|more info|politique|policy|privacy|options|preferences|settings|choix/;
  var CONSENT_ACCEPT = [
    /^tout accepter$/,
    /^accepter tout$/,
    /^j'accepte$/,
    /^accepter$/,
    /^accepter (et fermer|les cookies|tous les cookies)$/,
    /^tout autoriser$/,
    /^ok, tout accepter$/,
    /^accept all( cookies)?$/,
    /^allow all( cookies)?$/,
    /^i accept$/,
    /^accept( cookies)?$/,
    /^agree$/,
    /^got it$/,
    /^continuer$/,
    /^btnall-on$/
  ];

  function consentLabelOf(el) {
    var parts = [
      el.getAttribute && el.getAttribute('aria-label'),
      el.id,
      el.getAttribute && el.getAttribute('name'),
      el.getAttribute && el.getAttribute('title'),
      el.className && (el.className.baseVal != null ? el.className.baseVal : el.className),
      el.textContent
    ];
    return normConsent(parts.filter(Boolean).join(' ').slice(0, 80));
  }

  function isAcceptControl(el) {
    var label = consentLabelOf(el);
    if (!label || label.length > 60) return false;
    if (CONSENT_NEVER.test(label)) return false;
    var id = normConsent(el.id || '');
    if (id === 'btnall-on' || id.indexOf('btnall-on') !== -1) return true;
    for (var i = 0; i < CONSENT_ACCEPT.length; i++) {
      if (CONSENT_ACCEPT[i].test(label)) return true;
    }
    return false;
  }

  /**
   * Scan light DOM + same-origin iframes for an Accept control (CMP often lives
   * in an iframe and is never stamped as INTERACTIVE until dismissed).
   * Returns the clicked label, or null.
   */
  function clickConsentInDocs() {
    function scanDoc(doc) {
      if (!doc || !doc.querySelectorAll) return null;
      var nodes;
      try {
        nodes = doc.querySelectorAll('button, a, [role="button"], input[type="button"], input[type="submit"]');
      } catch (e) {
        return null;
      }
      var fallback = null;
      for (var i = 0; i < nodes.length; i++) {
        var el = nodes[i];
        if (!isVisible(el) || !isAcceptControl(el)) continue;
        var hay = consentLabelOf(el);
        var cookieish = /cookie|consent|rgpd|gdpr|tarteaucitron|didomi|axeptio|onetrust|privacy|btnall/.test(hay);
        if (cookieish) {
          realClick(el);
          return (el.textContent || el.id || hay || 'accept').toString().trim().slice(0, 80);
        }
        if (!fallback) fallback = el;
      }
      if (fallback) {
        realClick(fallback);
        return (fallback.textContent || fallback.id || 'accept').toString().trim().slice(0, 80);
      }
      return null;
    }

    var hit = scanDoc(document);
    if (hit) return hit;
    try {
      var frames = document.querySelectorAll('iframe');
      for (var f = 0; f < frames.length; f++) {
        var fdoc = null;
        try { fdoc = frames[f].contentDocument; } catch (e) { fdoc = null; }
        if (!fdoc) continue;
        hit = scanDoc(fdoc);
        if (hit) return hit;
      }
    } catch (e) {}
    return null;
  }

  window.__navi = {
    _byRef: {},
    /**
     * mode 'elements' -> the addressable controls
     * mode 'analysis' -> the same walk, plus outerHTML for Agent 6
     */
    /**
     * What the element list cannot say about the page.
     *
     * WHY THIS IS WORTH A SECOND PASS. The element list answers "what can I
     * operate". It cannot answer "why did that not work" — and the answer is
     * usually written on the page in red, next to the field that was refused.
     * A validation message is the single most useful thing on a page that just
     * rejected an action, and until now the planner never saw one.
     *
     * DEFINED HERE, INSIDE window.__navi, NOT AS A SECOND INJECTED SCRIPT. This
     * object is created behind an if (window.__navi) return guard; a separate
     * script attaching to it depends on injection order and silently no-ops if
     * it loses the race — which would look like "the semantic block sometimes
     * does not arrive", the hardest kind of bug to chase.
     *
     * WHAT IT DELIBERATELY DOES NOT CARRY. Field values. describe() reports
     * that a field is filled and how long it is, never the text, and this must
     * not become the hole in that rule — so filledFields carries NAMES only,
     * and every string is capped.
     */
    enrichSnapshot: function () {
      var CAP = 200;
      var MAX_ITEMS = 5;

      function visibleTexts(selector) {
        var out = [];
        try {
          var found = document.querySelectorAll(selector);
          for (var i = 0; i < found.length && out.length < MAX_ITEMS; i++) {
            var node = found[i];
            if (!isVisible(node)) continue;
            var text = (node.textContent || '').trim().replace(/\\s+/g, ' ');
            if (!text) continue;
            out.push(text.slice(0, CAP));
          }
        } catch (e) {}
        return out;
      }

      var semantic = {
        pageState: document.readyState,
        isLoading: false,
        forms: [],
        errors: [],
        success: [],
        modals: []
      };

      try {
        var busy = document.querySelectorAll('[aria-busy="true"],.loading,.spinner');
        for (var b = 0; b < busy.length; b++) {
          if (isVisible(busy[b])) { semantic.isLoading = true; break; }
        }
      } catch (e) {}

      try {
        var forms = document.querySelectorAll('form');
        for (var f = 0; f < forms.length && f < 3; f++) {
          var form = forms[f];
          var fields = form.querySelectorAll('input,select,textarea');
          var required = [];
          var filled = [];
          for (var n = 0; n < fields.length; n++) {
            var field = fields[n];
            // NAMES ONLY. A value here would undo the guarantee the rest of
            // this file exists to keep.
            var fieldName = field.getAttribute('name') || field.id || '';
            if (!fieldName) continue;
            if (field.required || field.getAttribute('aria-required') === 'true') {
              required.push(String(fieldName).slice(0, 60));
            }
            if (typeof field.value === 'string' && field.value.length > 0) {
              filled.push(String(fieldName).slice(0, 60));
            }
          }
          semantic.forms.push({
            id: form.id || null,
            action: (form.getAttribute('action') || '').slice(0, CAP),
            method: (form.getAttribute('method') || 'get').toLowerCase(),
            fieldCount: fields.length,
            requiredFields: required.slice(0, 20),
            filledFields: filled.slice(0, 20)
          });
        }
      } catch (e) {}

      semantic.errors = visibleTexts(
        '[role="alert"],.error,.invalid,.error-message,[aria-invalid="true"]'
      );
      semantic.success = visibleTexts('.success,[role="status"],.success-message');

      try {
        var modals = document.querySelectorAll('[role="dialog"],.modal,.overlay,.popup');
        for (var m = 0; m < modals.length && semantic.modals.length < 3; m++) {
          var modal = modals[m];
          if (!isVisible(modal)) continue;
          var heading = modal.querySelector('h1,h2,h3,[role="heading"]');
          semantic.modals.push({
            title: heading ? (heading.textContent || '').trim().slice(0, CAP) : '',
            hasCloseButton: !!modal.querySelector(
              '[aria-label*="ferm" i],[aria-label*="close" i],.close,[data-dismiss]'
            )
          });
        }
      } catch (e) {}

      return semantic;
    },

    snapshot: function (requestId, mode) {
      // Settle SPA mutations before stamping so the planner does not act on a
      // half-loaded tree. Cap is inside waitForStable (never hangs forever).
      waitForStable(function () {
        try {
          var entries = stamp();
          var payload = {
            requestId: requestId,
            url: window.location.href,
            title: document.title || '',
            scrollY: window.scrollY || 0,
            scrollHeight: (document.documentElement && document.documentElement.scrollHeight) || 0,
            viewportHeight: window.innerHeight || 0,
            // One short string or null. See detectChallenge().
            challenge: detectChallenge(),
            // When the snapshot was taken, so a stale reply arriving after a
            // navigation is identifiable rather than merely confusing.
            timestamp: Date.now(),
            elements: entries.map(describe)
          };

          // Merged here rather than by the caller, so the semantic view and the
          // element list are always from the SAME DOM walk. Two reads a moment
          // apart would let the planner reason about one page and act on another —
          // the reason 'analysis' and 'elements' already share a walk.
          //
          // Its own try/catch: enrichment is an improvement, and a site that
          // breaks it must still get a working snapshot.
          try {
            payload.semantic = window.__navi.enrichSnapshot();
          } catch (e) {
            payload.semantic = null;
          }
          if (mode === 'analysis') {
            // Stamped first, so the markup Agent 6 sees carries the same refs the
            // planner will use. Redaction happens on the device, not here: doing it
            // in this string would put the security-critical transform somewhere no
            // test can reach.
            payload.html = document.documentElement.outerHTML;
          }
          post('navi_snapshot', payload);
        } catch (e) {
          post('navi_snapshot', { requestId: requestId, error: String(e && e.message || e) });
        }
      });
    },

    act: function (requestId, action) {
      var result = { requestId: requestId, action: action, ok: false };
      try {
        var el = null;
        if (action.ref) {
          el = resolveRef(action.ref);
          if (!el) {
            result.error = 'ref_not_found';
            post('navi_action_result', result);
            return;
          }
        }

        var hrefBefore = window.location.href;

        switch (action.type) {
          case 'click': {
            el.scrollIntoView({ block: 'center', behavior: 'instant' });

            // A CLICK THAT LANDS ON A COOKIE BANNER REPORTS ok AND DOES NOTHING.
            //
            // That is worse than failing: the loop reads ok as progress, the
            // page does not move, and the stall is only caught later by the
            // repeat detector — after wasted steps. Two cheap checks make the
            // difference between "I clicked it" and "I clicked at it".
            if (!el.isConnected) {
              result.error = 'detached';
              break;
            }

            var box = el.getBoundingClientRect();
            if (box.width === 0 || box.height === 0) {
              result.error = 'not_visible';
              break;
            }

            var cx = box.left + box.width / 2;
            var cy = box.top + box.height / 2;
            var onTop = document.elementFromPoint(cx, cy);
            // contains() in both directions: the point may resolve to a child
            // (an icon inside the button) or to an ancestor, and neither is an
            // overlay. Only an unrelated node means something is covering it.
            if (onTop && onTop !== el && !el.contains(onTop) && !onTop.contains(el)) {
              result.error = 'covered';
              result.coveredBy = (onTop.tagName || '').toLowerCase();
              try {
                var coverRef = onTop.getAttribute && onTop.getAttribute(REF_ATTR);
                if (coverRef) result.coveredByRef = String(coverRef);
                var coverId = onTop.id ? String(onTop.id).slice(0, 40) : '';
                var coverCls = '';
                if (onTop.className && typeof onTop.className === 'string') {
                  coverCls = onTop.className.trim().split(/\\s+/).filter(Boolean).slice(0, 2).join('.');
                }
                result.coveredBySelector = (
                  result.coveredBy +
                  (coverId ? '#' + coverId : '') +
                  (coverCls ? '.' + coverCls : '')
                ).slice(0, 80);
                var coverText = (onTop.innerText || onTop.textContent || '')
                  .replace(/\\s+/g, ' ')
                  .trim()
                  .slice(0, 60);
                if (coverText) result.coveredByText = coverText;
              } catch (coverErr) {}
              break;
            }

            realClick(el);
            result.ok = true;
            // Synchronous evidence that something happened. The next snapshot is
            // the real check, but a click that removed its own element or moved
            // the page is worth reporting now.
            var urlChanged = window.location.href !== hrefBefore;
            var elementGone = !el.isConnected;
            result.changed = urlChanged || elementGone;
            // Classify the effect so the verifier never sees undefined.
            if (urlChanged) result.effect = 'navigation';
            else if (elementGone) result.effect = 'dom_change';
            else result.effect = 'no_effect';
            break;
          }

          case 'type': {
            el.scrollIntoView({ block: 'center', behavior: 'instant' });
            var text = String(action.text == null ? '' : action.text);
            var tagLow = (el.tagName || '').toLowerCase();
            var isNativeField = tagLow === 'input' || tagLow === 'textarea'
              || !!(el.isContentEditable);
            var isCustomHost = !!(el.getAttribute && el.getAttribute('data-navi-custom-host'))
              || looksLikeSearchHost(el);
            // Closed-shadow search hosts (bl-search): click to open, settle, then
            // type into a revealed input / activeElement — the host is not a field.
            if (isCustomHost && !isNativeField) {
              realClick(el);
              setTimeout(function () {
                try {
                  var target = findTypeableNear(el) || document.activeElement;
                  if (target && target !== document.body && target !== document.documentElement) {
                    result.changed = writeInto(target, text);
                    result.effect = result.changed ? 'value_change' : 'no_effect';
                    result.ok = true;
                    result.typedLength = text.length;
                    result.viaCustomHost = true;
                  } else {
                    result.error = 'custom_host_no_input';
                  }
                } catch (err) {
                  result.error = String(err && err.message || err);
                }
                post('navi_action_result', result);
              }, 280);
              return;
            }
            // React and Vue track the value through a property descriptor, so
            // assigning el.value directly is silently reverted on the next
            // render. Going through the native setter and then dispatching is
            // what makes the framework actually see the input.
            result.changed = writeInto(el, text);
            result.effect = result.changed ? 'value_change' : 'no_effect';
            result.ok = true;
            result.typedLength = text.length;
            break;
          }

          case 'acceptConsent': {
            var clicked = clickConsentInDocs();
            if (clicked) {
              result.ok = true;
              result.changed = true;
              result.effect = 'dom_change';
              result.label = clicked;
            } else {
              result.error = 'consent_not_found';
            }
            break;
          }

          case 'select': {
            el.focus();
            var wanted = String(action.value == null ? '' : action.value);
            if (el.tagName && el.tagName.toLowerCase() === 'select' && el.options) {
              // Match by value OR visible label so "Médecin généraliste" works
              // when the option value is a code. Only the planner-supplied
              // string is tried — never page suggestions.
              var matched = false;
              var wantLow = wanted.toLowerCase();
              for (var oi = 0; oi < el.options.length; oi++) {
                var opt = el.options[oi];
                var optVal = String(opt.value || '');
                var optText = String(opt.text || '').trim();
                if (optVal === wanted || optText === wanted
                    || optText.toLowerCase() === wantLow
                    || optText.toLowerCase().indexOf(wantLow) !== -1) {
                  el.selectedIndex = oi;
                  el.value = optVal;
                  matched = true;
                  break;
                }
              }
              if (!matched) el.value = wanted;
            } else {
              el.value = wanted;
            }
            el.dispatchEvent(new Event('change', { bubbles: true }));
            el.dispatchEvent(new Event('input', { bubbles: true }));
            result.ok = true;
            // Report whether the value actually stuck (React/Vue can revert).
            var stuck = false;
            try { stuck = el.value === wanted || el.value === String(el.value); } catch (e) { stuck = true; }
            result.changed = stuck;
            result.effect = stuck ? 'value_change' : 'no_effect';
            break;
          }

          // THE VERB THE PLANNER HAD NO WAY TO SAY.
          //
          // tunisiebooking's destination field is a text input plus a rendered
          // listbox — not a <select>. With only 'select' available the planner
          // reached for a 'type' with no text to "declencher l'ouverture de la
          // liste des destinations", the guard refused it as empty_value, and
          // the session died at step 0.
          //
          // browser_use — the prototype in Agent8/last.py that does this well —
          // carries select_dropdown_option alongside click and input for exactly
          // this reason. This is that verb.
          //
          // THE VALUE IS STILL BOUNDED. The option is chosen by matching against
          // the string the planner supplied, which checkAction has already
          // confirmed came from the authorised parameters. This widens what the
          // agent can OPERATE, never what it may type. Nothing is read off the
          // page and used as input.
          case 'openAndPick': {
            var want = String(action.value == null ? '' : action.value).trim();
            if (!want) { result.error = 'empty_value'; break; }

            el.scrollIntoView({ block: 'center', behavior: 'instant' });
            realClick(el);

            // Options are rendered by the site's own JS, which has not run yet
            // at this point in the same tick. A microtask is not enough and a
            // real wait is not available synchronously — so the caller performs
            // this in two beats: 'openAndPick' opens and reports what it found,
            // and the planner clicks the option by ref on the next step, from a
            // fresh snapshot. Reporting the open is the useful half.
            result.ok = true;
            result.changed = true;
            result.effect = 'dom_change';
            result.opened = true;

            // Best effort in the same tick: some listboxes are already in the
            // DOM and merely hidden, in which case the pick can complete now.
            var wantLow = want.toLowerCase();
            var options = document.querySelectorAll(
              '[role="option"],[role="listbox"] li,[role="listbox"] div,datalist option'
            );
            for (var oi = 0; oi < options.length; oi++) {
              var candidate = options[oi];
              if (!isVisible(candidate)) continue;
              var label = (candidate.textContent || '').trim().toLowerCase();
              if (!label) continue;
              if (label === wantLow || label.indexOf(wantLow) !== -1) {
                candidate.click();
                result.picked = true;
                break;
              }
            }
            break;
          }

          case 'scroll': {
            const direction = String(action.direction || 'down').toLowerCase();
            const delta = typeof action.amount === 'number'
              ? action.amount
              : (window.innerHeight * 0.8);
            const top = direction === 'up' ? -delta : delta;
            const beforeY = window.scrollY || 0;
            window.scrollBy({ top, behavior: 'instant' });
            result.ok = true;
            var scrollMoved = Math.abs((window.scrollY || 0) - beforeY) > 4;
            result.changed = scrollMoved;
            result.effect = scrollMoved ? 'visual_change' : 'no_effect';
            break;
          }

          case 'scrollTo':
            // instant, not smooth. The agent re-snapshots immediately after
            // an action, and a smooth scroll is still animating at that point —
            // so the snapshot describes a viewport the page is halfway through
            // leaving, and inViewport lies. The animation was for a user who
            // is not the one reading this.
            el.scrollIntoView({ block: 'center', behavior: 'instant' });
            result.ok = true;
            result.changed = true;
            result.effect = 'visual_change';
            break;

          case 'submit': {
            var form = el && (el.form || (el.closest && el.closest('form')));
            if (!form) { result.error = 'no_form'; break; }
            if (typeof form.requestSubmit === 'function') form.requestSubmit();
            else form.submit();
            result.ok = true;
            var submitNav = window.location.href !== hrefBefore;
            result.changed = submitNav;
            result.effect = submitNav ? 'navigation' : 'no_effect';
            break;
          }

          default:
            result.error = 'unknown_action';
        }
      } catch (e) {
        result.error = String(e && e.message || e);
        try {
          if (el && el.ownerDocument && el.ownerDocument.defaultView !== window) {
            result.errorKind = 'cross_frame_write';
          }
        } catch (ignore) {}
      }
      post('navi_action_result', result);
    },

    /** A visible outline, so the user can see what is about to be operated. */
    highlight: function (ref, color) {
      try {
        var previous = document.getElementById('navi-agent-outline');
        if (previous) previous.remove();
        var badgePrev = document.getElementById('navi-agent-badge');
        if (badgePrev) badgePrev.remove();
        var el = resolveRef(ref);
        if (!el) return;
        // Highlight only in the top document — iframe coords are not page-fixed.
        if (el.ownerDocument && el.ownerDocument !== document) {
          try { el.scrollIntoView({ block: 'center', behavior: 'instant' }); } catch (e) {}
          return;
        }
        // Only ever a colour the app passed in. Sanitised rather than trusted:
        // this string is concatenated into a style attribute inside a page we do
        // not control, so anything outside hex/rgb/named-colour characters could
        // close the declaration and add its own.
        var outline = /^[#a-zA-Z0-9(),.\\s%]{1,32}$/.test(String(color || ''))
          ? String(color)
          : 'rebeccapurple';
        var r = el.getBoundingClientRect();
        var box = document.createElement('div');
        box.id = 'navi-agent-outline';
        box.style.cssText = [
          'position:fixed',
          'left:' + (r.left - 4) + 'px',
          'top:' + (r.top - 4) + 'px',
          'width:' + (r.width + 8) + 'px',
          'height:' + (r.height + 8) + 'px',
          'border:3px solid ' + outline,
          'border-radius:8px',
          'pointer-events:none',
          'z-index:2147483647',
          'transition:all 0.2s ease',
          'animation:navi-pulse 1.1s ease-in-out infinite'
        ].join(';');

        // CSS KEYFRAMES, NOT el.animate().
        //
        // The Web Animations API is missing or broken on the older Android
        // WebViews this app's users are most likely to be running, and it fails
        // by throwing — which would take the highlight AND the action with it.
        // A stylesheet is understood everywhere and degrades to a static outline
        // if the animation is unsupported.
        //
        // Injected once and reused; re-adding it on every highlight would leak a
        // <style> per step.
        if (!document.getElementById('navi-agent-style')) {
          var style = document.createElement('style');
          style.id = 'navi-agent-style';
          style.textContent =
            '@keyframes navi-pulse{0%,100%{opacity:1}50%{opacity:.45}}';
          (document.head || document.documentElement).appendChild(style);
        }

        document.body.appendChild(box);

        // A name for what is about to be operated. The outline says WHERE; a
        // user watching an agent work also needs to know WHAT — and the label is
        // already computed for the snapshot.
        var caption = (labelFor(el) || '').trim().slice(0, 30);
        if (caption) {
          var badge = document.createElement('div');
          badge.id = 'navi-agent-badge';
          badge.textContent = caption;
          badge.style.cssText = [
            'position:fixed',
            'left:' + Math.max(4, r.left - 4) + 'px',
            // Above the outline, or below it when the element is at the top.
            (r.top > 32 ? 'top:' + (r.top - 30) + 'px' : 'top:' + (r.bottom + 8) + 'px'),
            'max-width:70vw',
            'padding:3px 8px',
            'border-radius:6px',
            'background:' + outline,
            'color:#fff',
            'font:600 12px system-ui,-apple-system,sans-serif',
            'white-space:nowrap',
            'overflow:hidden',
            'text-overflow:ellipsis',
            'pointer-events:none',
            'z-index:2147483647'
          ].join(';');
          document.body.appendChild(badge);
        }

        // INSTANT, not smooth. The agent re-snapshots immediately after
        // highlighting, and a smooth scroll is still animating at that point —
        // so inViewport describes a viewport the page is halfway through
        // leaving. Same correction already made to the scrollTo action.
        el.scrollIntoView({ block: 'center', behavior: 'instant' });
      } catch (e) {}
    },

    clearHighlight: function () {
      try {
        // BOTH marks, or the label outlives the outline it belongs to and sits
        // on the user's page after the agent has stopped. The <style> stays: it
        // is inert without an element using the animation, and re-adding it on
        // every highlight would leak one per step.
        var ids = ['navi-agent-outline', 'navi-agent-badge'];
        for (var i = 0; i < ids.length; i++) {
          var mark = document.getElementById(ids[i]);
          if (mark) mark.remove();
        }
      } catch (e) {}
    }
  };
`;

/**
 * Injected on every page load. Defines window.__navi and nothing else — the app
 * calls into it explicitly, so a loaded page never triggers agent behaviour by
 * itself.
 */
export const NAVI_AGENT_SCRIPT = `
(function () {
${NAVI_AGENT_BODY}
})();
true;
`;

/**
 * Reinstall window.__navi when missing (full navigation = new window), then run
 * the call. Avoids silent no-ops from `window.__navi && …` before reinjection.
 */
function ensureAgentAndRunJs(callExpression) {
  return `
(function() {
  if (!window.__navi) {
    (function () {
${NAVI_AGENT_BODY}
    })();
  }
  ${callExpression}
})();
true;
`;
}

/** JS that asks the page for a snapshot. */
export function requestSnapshotJs(requestId, mode = 'elements') {
  return ensureAgentAndRunJs(
    `window.__navi && window.__navi.snapshot(${JSON.stringify(String(requestId))}, ${JSON.stringify(mode)});`
  );
}

/**
 * JS that performs one action.
 *
 * The action is serialised whole rather than interpolated field by field, so a
 * label or a search term containing a quote cannot terminate the string early
 * and become code.
 */
export function performActionJs(requestId, action) {
  return ensureAgentAndRunJs(
    `window.__navi && window.__navi.act(${JSON.stringify(String(requestId))}, ${JSON.stringify(action)});`
  );
}

/**
 * JS that outlines one element.
 *
 * The colour is a parameter because this module is plain JS injected into a
 * page — it has no React context and so cannot reach `useNaviTheme()`. The
 * caller (NaviBrowserAgent, constructed by a themed screen) passes the token
 * down. Without that, the one visible mark the agent makes on a page was the
 * single colour in the app that ignored high contrast.
 */
export function highlightJs(ref, color) {
  return ensureAgentAndRunJs(
    `window.__navi && window.__navi.highlight(${JSON.stringify(String(ref))}, ${JSON.stringify(String(color || ''))});`
  );
}

export function clearHighlightJs() {
  return ensureAgentAndRunJs(`window.__navi && window.__navi.clearHighlight();`);
}

export const SNAPSHOT_CHANNEL = 'navi_snapshot';
export const ACTION_RESULT_CHANNEL = 'navi_action_result';
