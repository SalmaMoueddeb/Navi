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
 * Injected on every page load. Defines window.__navi and nothing else — the app
 * calls into it explicitly, so a loaded page never triggers agent behaviour by
 * itself.
 */
export const NAVI_AGENT_SCRIPT = `
(function () {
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
    var st = window.getComputedStyle(el);
    if (st.visibility === 'hidden' || st.display === 'none' || st.opacity === '0') return false;
    return true;
  }

  function inViewport(el) {
    var r = el.getBoundingClientRect();
    return r.bottom > 0 && r.top < (window.innerHeight || 0);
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

  /** Stamp a fresh ref on every interactive element, and return them in order. */
  function stamp() {
    var previous = document.querySelectorAll('[' + REF_ATTR + ']');
    for (var p = 0; p < previous.length; p++) previous[p].removeAttribute(REF_ATTR);

    var found = document.querySelectorAll(INTERACTIVE);
    var out = [];
    var ref = 1;
    for (var i = 0; i < found.length; i++) {
      var el = found[i];
      if (!isVisible(el)) continue;
      el.setAttribute(REF_ATTR, String(ref));
      out.push({ ref: String(ref), el: el });
      ref += 1;
    }
    return out;
  }

  function describe(entry) {
    var el = entry.el;
    var tag = el.tagName.toLowerCase();
    var type = (el.getAttribute('type') || '').toLowerCase();
    var value = typeof el.value === 'string' ? el.value : '';
    var sensitive = isSensitive(el);

    var selectedIndex = -1;
    if (tag === 'select' && typeof el.selectedIndex === 'number') {
      selectedIndex = el.selectedIndex;
      // Native selects often report value even when the placeholder option is
      // chosen; treat a non-empty selected option as filled for progress.
      if (!value && el.options && el.selectedIndex >= 0 && el.options[el.selectedIndex]) {
        value = String(el.options[el.selectedIndex].text || '').trim();
      }
    }

    return {
      ref: entry.ref,
      tag: tag,
      type: type || null,
      role: el.getAttribute('role') || null,
      name: el.getAttribute('name') || null,
      label: labelFor(el),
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
      href: tag === 'a' ? (el.getAttribute('href') || null) : null
    };
  }

  window.__navi = {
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
    },

    act: function (requestId, action) {
      var result = { requestId: requestId, action: action, ok: false };
      try {
        var el = null;
        if (action.ref) {
          el = document.querySelector('[' + REF_ATTR + '="' + String(action.ref).replace(/"/g, '') + '"]');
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
              break;
            }

            realClick(el);
            result.ok = true;
            // Synchronous evidence that something happened. The next snapshot is
            // the real check, but a click that removed its own element or moved
            // the page is worth reporting now.
            result.changed = window.location.href !== hrefBefore || !el.isConnected;
            break;
          }

          case 'type': {
            el.scrollIntoView({ block: 'center', behavior: 'instant' });
            el.focus();
            var text = String(action.text == null ? '' : action.text);
            // React and Vue track the value through a property descriptor, so
            // assigning el.value directly is silently reverted on the next
            // render. Going through the native setter and then dispatching is
            // what makes the framework actually see the input.
            var proto = el instanceof HTMLTextAreaElement
              ? HTMLTextAreaElement.prototype
              : HTMLInputElement.prototype;
            var setter = Object.getOwnPropertyDescriptor(proto, 'value');
            if (setter && setter.set) setter.set.call(el, text);
            else el.value = text;
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
            result.ok = true;
            result.typedLength = text.length;

            // DID THE TEXT ACTUALLY STICK?
            //
            // A controlled React input can revert the write on its next render,
            // and the agent has no other way to know: the write "succeeded", the
            // field is empty, and the planner types it again — which is exactly
            // the fourteen-step loop this whole effort started with. Reported,
            // not failed: plenty of fields legitimately normalise what you type
            // (a date reformatted, whitespace trimmed), and calling that a
            // failure would be its own bug.
            result.changed = String(el.value == null ? '' : el.value).length > 0;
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

          case 'scroll':
            window.scrollBy({
              top: typeof action.amount === 'number' ? action.amount : (window.innerHeight * 0.8),
              behavior: 'smooth'
            });
            result.ok = true;
            break;

          case 'scrollTo':
            // instant, not smooth. The agent re-snapshots immediately after
            // an action, and a smooth scroll is still animating at that point —
            // so the snapshot describes a viewport the page is halfway through
            // leaving, and inViewport lies. The animation was for a user who
            // is not the one reading this.
            el.scrollIntoView({ block: 'center', behavior: 'instant' });
            result.ok = true;
            break;

          case 'submit': {
            var form = el && (el.form || (el.closest && el.closest('form')));
            if (!form) { result.error = 'no_form'; break; }
            if (typeof form.requestSubmit === 'function') form.requestSubmit();
            else form.submit();
            result.ok = true;
            break;
          }

          default:
            result.error = 'unknown_action';
        }
      } catch (e) {
        result.error = String(e && e.message || e);
      }
      post('navi_action_result', result);
    },

    /** A visible outline, so the user can see what is about to be operated. */
    highlight: function (ref, color) {
      try {
        var previous = document.getElementById('navi-agent-outline');
        if (previous) previous.remove();
        var el = document.querySelector('[' + REF_ATTR + '="' + String(ref).replace(/"/g, '') + '"]');
        if (!el) return;
        // Only ever a colour the app passed in. Sanitised rather than trusted:
        // this string is concatenated into a style attribute inside a page we do
        // not control, so anything outside hex/rgb/named-colour characters could
        // close the declaration and add its own.
        var outline = /^[#a-zA-Z0-9(),.\s%]{1,32}$/.test(String(color || ''))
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
})();
true;
`;

/** JS that asks the page for a snapshot. */
export function requestSnapshotJs(requestId, mode = 'elements') {
  return `window.__navi && window.__navi.snapshot(${JSON.stringify(String(requestId))}, ${JSON.stringify(mode)}); true;`;
}

/**
 * JS that performs one action.
 *
 * The action is serialised whole rather than interpolated field by field, so a
 * label or a search term containing a quote cannot terminate the string early
 * and become code.
 */
export function performActionJs(requestId, action) {
  return `window.__navi && window.__navi.act(${JSON.stringify(String(requestId))}, ${JSON.stringify(action)}); true;`;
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
  return `window.__navi && window.__navi.highlight(${JSON.stringify(String(ref))}, ${JSON.stringify(
    String(color || '')
  )}); true;`;
}

export function clearHighlightJs() {
  return 'window.__navi && window.__navi.clearHighlight(); true;';
}

export const SNAPSHOT_CHANNEL = 'navi_snapshot';
export const ACTION_RESULT_CHANNEL = 'navi_action_result';
