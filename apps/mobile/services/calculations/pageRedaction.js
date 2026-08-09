/**
 * NAVI — strip a page of secrets before it can leave the device.
 *
 * WHY THIS EXISTS. Agent 6 understands a page far better than anything that can
 * run on a phone, but it runs on a server, so the markup has to travel. The
 * pages worth understanding are the hard ones — a booking flow, a bank
 * statement, a form the user is stuck on — which are exactly the pages that
 * contain things that must never be transmitted. This module is the reason
 * sending markup at all is acceptable, so it is a real module with real
 * assertions rather than a regex inlined at a call site.
 *
 * WHY IT IS STRING WORK AND NOT DOM WORK. It runs in React Native, which has no
 * DOM. Doing it inside the WebView with a real parser would be more precise, but
 * would put the one security-critical transform in an injected script string
 * that no test can reach. A testable approximation that errs toward removing too
 * much is worth more than an elegant one nobody can verify.
 *
 * THE DESIGN RULE THAT FOLLOWS FROM THAT. Every pattern here must fail SAFE. A
 * regex that half-matches must delete more than it meant to, never less. Where
 * there was a choice between preserving structure and dropping a field, the
 * field goes: Agent 6 can analyse a page with a missing input, and cannot unsend
 * a card number.
 *
 * WHAT IS DELIBERATELY KEPT. `data-navi-ref` attributes, because they are how
 * the agent addresses elements, and the visible text of labels and buttons,
 * because that is what the analysis is for.
 */

// Below the server's own limit, so a page is truncated here — where we can say
// so — rather than rejected there with a 413 the user cannot act on.
const MAX_HTML_CHARS = 400000;

// Removed wholesale, content included. None of it describes the page to a
// reader, and script bodies in particular are where inlined session state,
// bearer tokens and bootstrapped user objects live.
const DROPPED_ELEMENTS = ['script', 'style', 'noscript', 'svg', 'iframe', 'template', 'canvas'];

/**
 * Field identifiers that mean "never transmit this".
 *
 * Matched against the whole opening tag, so a hit on `name`, `id`,
 * `placeholder`, `aria-label` or `autocomplete` all count. French and English,
 * because the user's bank is French and the framework it is built with is not.
 */
const SENSITIVE_FIELD_PATTERNS = [
  /type\s*=\s*["']?password/i,
  /autocomplete\s*=\s*["'][^"']*cc-/i,
  /autocomplete\s*=\s*["'][^"']*current-password/i,
  /autocomplete\s*=\s*["'][^"']*new-password/i,
  /autocomplete\s*=\s*["'][^"']*one-time-code/i,
  /\b(card|carte|cardnumber|numero-?carte)\b/i,
  /\b(cvv|cvc|cvn|csc|code-?securite)\b/i,
  /\b(iban|bic|swift|rib)\b/i,
  /\b(ssn|social-?security|securite-?sociale|numero-?secu)\b/i,
  /\b(passport|passeport)\b/i,
  /\b(pin|pincode|code-?pin)\b/i,
  /\b(secret|token|api-?key|apikey)\b/i,
  /\b(expiry|expiration|exp-?date|date-?expiration)\b/i,
];

// 12+ digits, allowing the spaces and dashes people type card numbers with.
// Card numbers are 13-19 digits; this also catches account and policy numbers,
// which is the intended over-reach.
const LONG_DIGIT_RUN = /\b(?:\d[ -]?){12,}\d\b/g;

const REDACTED = '[navi-redacted]';

function dropElements(html, counts) {
  let output = html;
  for (const tag of DROPPED_ELEMENTS) {
    // Non-greedy, case-insensitive, and tolerant of attributes on the open tag.
    const paired = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}\\s*>`, 'gi');
    output = output.replace(paired, () => {
      counts.droppedElements += 1;
      return '';
    });
    // An unclosed <script> would otherwise survive the pass above. Dropping the
    // rest of the document is drastic, but a page whose script tag never closes
    // is malformed and not worth analysing at the price of leaking its body.
    const unclosed = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*$`, 'i');
    if (unclosed.test(output)) {
      output = output.replace(unclosed, () => {
        counts.droppedElements += 1;
        return '';
      });
    }
  }
  return output;
}

function isSensitiveTag(tag) {
  return SENSITIVE_FIELD_PATTERNS.some((pattern) => pattern.test(tag));
}

/**
 * Remove sensitive form controls entirely, and the value of every other one.
 *
 * A password field is not emptied, it is deleted: an empty
 * `<input type="password">` still tells the server this is a login page, but
 * leaving the element also leaves every other attribute on it, and those have a
 * habit of carrying defaults.
 */
function redactFormControls(html, counts) {
  return html.replace(/<(input|textarea|select|option)\b[^>]*>/gi, (tag) => {
    if (isSensitiveTag(tag)) {
      counts.droppedFields += 1;
      return `<!--${REDACTED}-->`;
    }
    // Strip value in all three quoting styles.
    const stripped = tag
      .replace(/\svalue\s*=\s*"[^"]*"/gi, () => {
        counts.strippedValues += 1;
        return '';
      })
      .replace(/\svalue\s*=\s*'[^']*'/gi, () => {
        counts.strippedValues += 1;
        return '';
      })
      .replace(/\svalue\s*=\s*[^\s>]+/gi, () => {
        counts.strippedValues += 1;
        return '';
      });
    return stripped;
  });
}

/**
 * Drop the text content of a textarea.
 *
 * Its value is not an attribute — it is what sits between the tags — so the
 * attribute pass above cannot reach it. This is where a half-written message
 * lives.
 */
function redactTextareaContent(html, counts) {
  return html.replace(/(<textarea\b[^>]*>)([\s\S]*?)(<\/textarea\s*>)/gi, (match, open, body, close) => {
    if (!body.trim()) return match;
    counts.strippedValues += 1;
    return `${open}${close}`;
  });
}

function stripComments(html) {
  // Runs before our own markers are inserted, so it cannot eat them.
  return html.replace(/<!--[\s\S]*?-->/g, '');
}

function redactLongNumbers(html, counts) {
  return html.replace(LONG_DIGIT_RUN, () => {
    counts.redactedNumbers += 1;
    return REDACTED;
  });
}

/**
 * Redact a page for transmission.
 *
 * Returns the redacted markup plus a count of what was removed, so the app can
 * tell the user what it is about to send rather than asking them to trust it.
 */
function redactPageHtml(html, options) {
  const { maxChars = MAX_HTML_CHARS } = options || {};

  const counts = {
    droppedElements: 0,
    droppedFields: 0,
    strippedValues: 0,
    redactedNumbers: 0,
  };

  if (typeof html !== 'string' || !html) {
    return { html: '', truncated: false, counts };
  }

  let output = stripComments(html);
  output = dropElements(output, counts);
  output = redactTextareaContent(output, counts);
  output = redactFormControls(output, counts);
  output = redactLongNumbers(output, counts);

  // Collapse the whitespace the removals left behind. Saves a surprising amount
  // of payload on a real page and costs nothing in meaning.
  output = output.replace(/\s{2,}/g, ' ').trim();

  const truncated = output.length > maxChars;
  if (truncated) output = output.slice(0, maxChars);

  return { html: output, truncated, counts };
}

/**
 * Did anything sensitive survive?
 *
 * Used by the check script as an independent read on the result, and available
 * at runtime as a last gate before the request goes out. Asserting the output
 * rather than trusting the transform is the difference between a safety property
 * and a hope.
 */
function containsSensitiveMarkup(html) {
  if (typeof html !== 'string' || !html) return false;
  if (/<input\b[^>]*type\s*=\s*["']?password/i.test(html)) return true;
  if (/autocomplete\s*=\s*["'][^"']*cc-/i.test(html)) return true;
  if (LONG_DIGIT_RUN.test(html)) {
    LONG_DIGIT_RUN.lastIndex = 0;
    return true;
  }
  LONG_DIGIT_RUN.lastIndex = 0;
  if (/<script\b/i.test(html)) return true;
  return false;
}

/**
 * Is there anything on this page for Agent 6 to read?
 *
 * WHY THE DEVICE ASKS THIS AT ALL. A WebView answers a snapshot the moment its
 * injected script is up, and on a single-page app that is before the DOM has
 * anything in it. An analysis of fnac.com went out carrying a bare
 * `<div id="root">`, was refused, and — because the refusal arrived as a 502,
 * which `naviApi` retries — was re-sent twice more. It still cost one of the
 * four analyses a session gets, so a page that had not loaded yet spent budget
 * belonging to pages that had.
 *
 * MIRRORS Agent 6's `admission_error`, the same way `containsSensitiveMarkup`
 * mirrors a server-side rule: the device must be able to refuse without asking,
 * and the server must refuse without trusting.
 *
 * DELIBERATELY LOOSER THAN THE SERVER. Being stricter here would silently drop
 * pages that are perfectly analysable, and nothing would report it. Being looser
 * costs at worst one 422, which is cheap and visible. So this answers "is there
 * literally nothing here", not "would the analysis be good".
 */
function hasAnalysableContent(html) {
  if (typeof html !== 'string' || !html.trim()) return false;

  // A title with actual characters in it. `<title></title>` is what a shell
  // page has.
  if (/<title\b[^>]*>\s*\S[\s\S]*?<\/title\s*>/i.test(html)) return true;

  // Any heading or paragraph carrying text.
  if (/<(h[1-3]|p)\b[^>]*>\s*\S/i.test(html)) return true;

  // `parse_html` keeps a form only once it has a named field, but a form with
  // any field at all is a page that has rendered something.
  if (/<form\b/i.test(html) && /<(input|select|textarea)\b/i.test(html)) return true;

  // Interactive elements, matching the scraper's own bar: it drops anchors and
  // buttons whose text is 2 characters or shorter.
  const interactive = /<(button|a)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi;
  let match = interactive.exec(html);
  while (match) {
    const text = String(match[2] || '')
      .replace(/<[^>]*>/g, '')
      .trim();
    if (text.length > 2) {
      interactive.lastIndex = 0;
      return true;
    }
    match = interactive.exec(html);
  }

  return false;
}

module.exports = {
  redactPageHtml,
  containsSensitiveMarkup,
  hasAnalysableContent,
  MAX_HTML_CHARS,
  DROPPED_ELEMENTS,
  SENSITIVE_FIELD_PATTERNS,
  REDACTED,
};
