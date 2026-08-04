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
          elements: entries.map(describe)
        };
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

        switch (action.type) {
          case 'click':
            el.scrollIntoView({ block: 'center', behavior: 'instant' });
            el.click();
            result.ok = true;
            break;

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

          case 'scroll':
            window.scrollBy({
              top: typeof action.amount === 'number' ? action.amount : (window.innerHeight * 0.8),
              behavior: 'smooth'
            });
            result.ok = true;
            break;

          case 'scrollTo':
            el.scrollIntoView({ block: 'center', behavior: 'smooth' });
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
          'transition:all 0.2s ease'
        ].join(';');
        document.body.appendChild(box);
        el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      } catch (e) {}
    },

    clearHighlight: function () {
      try {
        var box = document.getElementById('navi-agent-outline');
        if (box) box.remove();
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
