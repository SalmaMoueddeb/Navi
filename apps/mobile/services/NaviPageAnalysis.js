/**
 * NAVI — ask Agent 6 what the page in front of the user actually is.
 *
 * WHY THE PAGE COMES FROM HERE INSTEAD OF THE SERVER FETCHING IT. The pages worth
 * explaining are behind a login: the booking that is half-finished, the account
 * page with the confusing button, the form that rejected them twice. A
 * server-side browser sees a sign-in wall on every one of them. The WebView on
 * the user's phone is already past it.
 *
 * WHY IT IS NEVER AUTOMATIC. Analysis sends page markup off the device. Doing
 * that quietly on every navigation would mean the app was continuously
 * transmitting everything the user browsed, which is not a thing to switch on
 * without being asked. It runs when the user asks for help with this page, and
 * `describeWhatWillBeSent` exists so they can be told what that means first.
 *
 * THE ORDER HERE IS THE SECURITY PROPERTY. Snapshot, then redact, then check the
 * redaction, then send. `containsSensitiveMarkup` is not belt-and-braces — it is
 * an independent read on the output of a string transform, and the transform is
 * the kind of code that fails quietly when a site does something unusual. If it
 * still finds something, the request does not go out at all.
 */

import { naviRequest } from '@/lib/naviApi';
import {
  containsSensitiveMarkup,
  hasAnalysableContent,
  redactPageHtml,
} from '@/services/calculations/pageRedaction';

/**
 * Redact a raw snapshot and describe what survived.
 *
 * Split out from `analyzePage` so the UI can show the user what is about to be
 * sent before anything is sent, and so this half is testable without a network.
 */
export function prepareSnapshot(snapshot) {
  if (!snapshot || typeof snapshot.html !== 'string' || !snapshot.html) {
    return { ok: false, reason: 'no_html' };
  }

  const { html, truncated, counts } = redactPageHtml(snapshot.html);

  if (!html) return { ok: false, reason: 'empty_after_redaction' };

  if (containsSensitiveMarkup(html)) {
    // Deliberately fatal. A page that defeats the redaction is exactly the page
    // whose markup must not be transmitted, and the honest outcome is to decline
    // rather than to send a little bit of it.
    return { ok: false, reason: 'redaction_incomplete' };
  }

  // NOT FATAL, UNLIKE EVERYTHING ABOVE IT. A page with nothing in it is a page
  // that has not finished loading, and the answer is to ask again in a moment —
  // so this reason is marked retryable and, crucially, must not be charged
  // against the session's analysis budget. Sending it anyway is what produced
  // three 502s and left one analysis for the rest of the run.
  if (!hasAnalysableContent(html)) {
    return { ok: false, reason: 'page_empty', retryable: true };
  }

  return { ok: true, html, truncated, counts, url: snapshot.url, title: snapshot.title };
}

/**
 * A sentence the user can actually act on, in French, describing the trade.
 *
 * "We removed 3 elements" means nothing to someone deciding whether to allow
 * this. What they need to know is that the page's text is going and their
 * typing is not.
 */
export function describeWhatWillBeSent(prepared) {
  if (!prepared || !prepared.ok) return null;

  const parts = ['le texte et la structure de cette page'];
  if (prepared.counts.droppedFields > 0) {
    parts.push('sans les champs sensibles, qui ont été retirés');
  }
  if (prepared.counts.strippedValues > 0) {
    parts.push('sans ce que vous avez saisi');
  }
  if (prepared.truncated) {
    parts.push('la page étant longue, seul le début est envoyé');
  }
  return `Navi va envoyer ${parts.join(', ')}.`;
}

/**
 * Snapshot -> Agent 6's analysis, or null.
 *
 * Never throws. A failed analysis means the user gets a plainer answer, not an
 * error dialog about a service they did not ask about by name.
 */
export async function analyzePage(snapshot, { userIntent = null } = {}) {
  const prepared = prepareSnapshot(snapshot);
  if (!prepared.ok) {
    console.debug('[NaviPageAnalysis] not sending:', prepared.reason);
    // `retryable` travels with the reason so the caller can tell "this page will
    // never be analysable" from "this page is not ready yet" — the second must
    // not spend one of the session's four analyses.
    return { ok: false, reason: prepared.reason, retryable: prepared.retryable === true };
  }

  try {
    const analysis = await naviRequest('/api/v1/web/analyze', {
      method: 'POST',
      body: {
        url: prepared.url || '',
        html: prepared.html,
        user_intent: userIntent,
      },
    });
    return { ok: true, analysis };
  } catch (error) {
    // 503 means Agent 6 is not deployed here; anything else is transient. Either
    // way the user-facing fallback is the same, so the distinction is only
    // logged — except for 422, which the server now uses to say the page it was
    // sent had nothing in it. That one the caller must not be charged for.
    console.debug('[NaviPageAnalysis] analysis unavailable:', error?.status, error?.message);
    if (error?.status === 422) {
      return { ok: false, reason: 'page_empty', status: 422, retryable: true };
    }
    return { ok: false, reason: 'unavailable', status: error?.status ?? null };
  }
}
