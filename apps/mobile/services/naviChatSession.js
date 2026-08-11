/**
 * NAVI — one conversation, however many surfaces are showing it.
 *
 * WHY A SINGLETON, AND WHY IT IS NOT OPTIONAL. The backend keys Agent 5 by
 * `${user_id}:${session_id}` and holds a STATEFUL instance per key —
 * `pending_confirmation` lives in that object. `session_id` is a field of a
 * `NaviChatbotService` instance, so two instances mean two session ids, two
 * Agent 5 objects, and two independent confirmation states.
 *
 * Concretely: Navi asks "je réserve sur booking.com ?" in the chat tab, the user
 * taps "Oui, vas-y" in the dock over the browser. That yes arrives on an Agent 5
 * whose `pending_confirmation` is None, falls through to `_route_or_pick`, and
 * is classified as a brand new request — the word "oui", on its own, understood
 * as a fresh task. The confirmation silently never resolves.
 *
 * WHY IT OWNS THE MESSAGE LIST TOO. `NaviChatbotService.history` is what the
 * SERVER needs: role and content, trimmed to 20 turns. It deliberately drops the
 * attached image, the `webTask` a bubble carries, and the empty placeholder that
 * is being streamed into. Those are what the SCREEN needs. Sharing the service
 * without sharing the rendered list would give two surfaces one server
 * conversation and two different transcripts of it.
 *
 * WHAT STAYS IN THE SCREENS. Navigation. `sendChatMessage` returns the response
 * and takes no view decisions: the chat tab pushes to the Navigator, the dock is
 * already there and starts in place. A service that called `router.push` would
 * make the dock jump to a tab it is drawn on top of.
 */

import { NaviChatbotService } from '@/services/NaviChatbotService';
import { transcriptFor } from '@/constants/naviAgentStatus';
import naviVoice from '@/components/NaviVoice';
import { agentDebug } from '@/services/calculations/naviAgentDebug';
import { frenchTaskLabel } from '@/services/calculations/taskLabels';
import { getNaviContextManager } from '@/services/NaviContextManager';
import { productsFromResultSample } from '@/services/calculations/productFilters';
import { buildDigest } from '@/services/calculations/resultDigest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { naviRequest } from '@/lib/naviApi';

const STORAGE_KEY = '@navi_chat_messages';
const SESSION_STORAGE_KEY = '@navi_chat_session_id';
/** Cap persisted transcript (Phase 11) — unbounded AsyncStorage was a risk. */
const MAX_PERSISTED_MESSAGES = 200;

let service = null;
let messages = [];
let inFlight = false;

/**
 * Load persisted messages asynchronously.
 *
 * THIS IS WRAPPED BECAUSE IT USED TO KILL THE DEV SERVER. These two reads ran
 * bare at module scope, and `AsyncStorage.getItem` does not merely return a
 * rejected promise when there is no storage behind it — on the web build it
 * reaches for `window.localStorage` and throws SYNCHRONOUSLY. A synchronous
 * throw during module evaluation propagates straight out of the factory, so
 * `expo start` (which prerenders the web routes in Node, where there is no
 * `window`) died with `ReferenceError: window is not defined` before it ever
 * finished booting. Nothing could connect to it — the phone's "no apps
 * connected" and the dead QR were both this.
 *
 * The `.catch()` on the second chain was no protection: it catches rejections,
 * and this was never a rejection.
 *
 * An import must not be able to take the process down. Storage hydration is
 * best-effort by nature — a device with no history simply starts empty — so a
 * failure here degrades to exactly that.
 */
function hydrateFromStorage() {
  try {
    AsyncStorage.getItem(STORAGE_KEY)
      .then((data) => {
        if (!data) return;
        try {
          const parsed = JSON.parse(data);
          if (Array.isArray(parsed) && messages.length === 0) {
            messages = parsed;
            notify();
          }
        } catch (e) {
          console.warn('Failed to load chat history', e);
        }
      })
      .catch(() => {});

    AsyncStorage.getItem(SESSION_STORAGE_KEY)
      .then((sid) => {
        if (sid) getSharedChatbotService().sessionId = sid;
      })
      .then(() => resyncAgent5Session())
      .catch(() => {});
  } catch (e) {
    // No storage in this environment — the web prerender pass, mainly. The app
    // starts with an empty history rather than not starting.
    console.debug('[chat] storage unavailable at startup:', e?.message);
  }
}

hydrateFromStorage();

/** Drop stale confirmation chips when the server has no pending_confirmation. */
export async function resyncAgent5Session() {
  const service = getSharedChatbotService();
  const sid = service.sessionId;
  if (!sid) return;
  try {
    // GET, EXPLICITLY. `naviRequest` defaults to POST, and this route is
    // `@router.get` — so every call answered 405 Method Not Allowed and this
    // function has never once done its job. The `catch` below reads an offline
    // device and a 405 identically, which is why it never showed up as an error:
    // the only trace was a line in the server log.
    const data = await naviRequest(
      `/api/v1/chat/session?session_id=${encodeURIComponent(sid)}`,
      { method: 'GET' }
    );
    if (data?.has_pending) return;
    let changed = false;
    const next = messages.map((m) => {
      if (m.webTask?.status === 'needs_clarification') {
        changed = true;
        return { ...m, webTask: { ...m.webTask, status: 'stale', stale: true } };
      }
      return m;
    });
    if (changed) setMessages(next);
  } catch {
    // Offline — keep local UI; user can still type.
  }
}

/** Matches chat replies that falsely claim Navi cannot browse. */
const NAV_DENIAL_RE =
  /je ne peux pas naviguer|je n['’]ai pas accès (à|au) (internet|web)|pas capable d['’]acc[eé]der|je ne peux pas (ouvrir|aller sur|accéder)/i;

export function looksLikeNavDenial(text) {
  return !!text && NAV_DENIAL_RE.test(String(text));
}

/**
 * When the browser agent actually starts, replace a contradictory denial bubble
 * (and the matching history turn) with a short confirm — so the user does not
 * see "I can't navigate" next to a live WebView session.
 */
export function rewriteStaleNavDenial(task) {
  if (!task?.target_site) return false;
  const confirm = `Je vais essayer d’ouvrir ${task.target_site} pour ${frenchTaskLabel(
    task.task_description
  )}.`;

  let changed = false;
  const next = messages.map((m) => {
    if (m.role === 'navi' && looksLikeNavDenial(m.text)) {
      changed = true;
      return { ...m, text: confirm, webTask: m.webTask || task };
    }
    return m;
  });
  if (changed) {
    setMessages(next);
    getSharedChatbotService().replaceDenialHistory(confirm);
    agentDebug('rewrite_denial', { site: task.target_site });
  }
  return changed;
}

/**
 * Hide "Ouvrir et essayer pour toi" once a session is actually running for that
 * task — otherwise the dock still shows a re-admit CTA at step 5.
 */
export function markWebTasksStarted(task) {
  const site = task?.target_site;
  let changed = false;
  const next = messages.map((m) => {
    if (m.role !== 'navi' || !m.webTask || m.webTask.status !== 'feasible') {
      return m;
    }
    if (m.webTask.started) return m;
    if (site && m.webTask.target_site && m.webTask.target_site !== site) {
      return m;
    }
    changed = true;
    return { ...m, webTask: { ...m.webTask, started: true } };
  });
  if (changed) {
    setMessages(next);
    agentDebug('web_task_started', { site: site || null });
  }
  return changed;
}

/** After dismiss, allow the admit CTA again so the user can retry. */
export function clearWebTasksStarted() {
  let changed = false;
  const next = messages.map((m) => {
    if (m.role !== 'navi' || !m.webTask?.started) return m;
    changed = true;
    const { started: _drop, ...webTask } = m.webTask;
    return { ...m, webTask };
  });
  if (changed) setMessages(next);
  return changed;
}

/**
 * How the user last spoke to Navi.
 *
 * WHY IT IS REMEMBERED. Navi says things the user did not directly ask for: the
 * browser agent's question mid-task, and its report when a run ends. Neither is
 * a reply to a turn, so neither has an `interactionMode` of its own — and
 * someone who asked "va sur med.tn" out loud, put the phone down and is
 * listening would otherwise get the follow-up question silently, in a transcript
 * they are not looking at. The conversation would simply stop.
 *
 * DEFAULTS TO TEXT, deliberately. Speaking unprompted at someone who has been
 * typing is the worse error of the two.
 */
let lastInteractionMode = 'text';

export function setInteractionMode(mode) {
  if (mode === 'voice' || mode === 'text') lastInteractionMode = mode;
}

export function isVoiceConversation() {
  return lastInteractionMode === 'voice';
}

const listeners = new Set();

function notify() {
  // A fresh array identity each time, so `useState` in a subscriber actually
  // re-renders — mutating in place would leave the screen showing stale text.
  const snapshot = messages;
  for (const listener of Array.from(listeners)) {
    try {
      listener(snapshot);
    } catch {
      // One subscriber throwing must not stop the others from hearing about it.
    }
  }
}

/** The one chatbot service. Created lazily so importing this costs nothing. */
export function getSharedChatbotService() {
  if (!service) service = new NaviChatbotService({});
  return service;
}

export function getMessages() {
  return messages;
}

/**
 * Last N transcript turns for Agent 5 / Agent 8 session awareness.
 * Role + clipped text only — no images, no webTask blobs.
 */
export function getRecentTurns(limit = 6) {
  const max = Math.max(1, Math.min(12, Number(limit) || 6));
  return messages
    .filter((m) => m && (m.role === 'user' || m.role === 'navi') && m.text)
    .slice(-max)
    .map((m) => ({
      role: m.role === 'navi' ? 'navi' : 'user',
      text: String(m.text).replace(/\s+/g, ' ').trim().slice(0, 200),
    }));
}

/** True while a reply is streaming. Both surfaces must respect it. */
export function isSending() {
  return inFlight;
}

export function subscribeMessages(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function setMessages(next) {
  const capped =
    Array.isArray(next) && next.length > MAX_PERSISTED_MESSAGES
      ? next.slice(-MAX_PERSISTED_MESSAGES)
      : next;
  messages = capped;
  notify();
  // Persist asynchronously without blocking
  AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(capped)).catch(() => {});
}

/** Append a message and return its index, so the caller can update it later. */
export function appendMessage(message) {
  const next = [...messages, message];
  setMessages(next);
  return next.length - 1;
}

const VOICE_READ_QUESTION = 'Voulez-vous que je le lise à voix haute ?';

/**
 * Show a heading outline in the dock and ask before TTS (no auto-read).
 *
 * @param {string} outline formatted multi-line outline
 * @returns {{ outlineIndex: number, promptIndex: number }|null}
 */
export function presentPageOutlineInChat(outline) {
  const text = String(outline || '').trim();
  if (!text) return null;
  const outlineIndex = appendMessage({
    role: 'navi',
    text,
    hideSpeakButton: true,
  });
  const promptIndex = appendMessage({
    role: 'navi',
    text: VOICE_READ_QUESTION,
    voiceReadPrompt: true,
    voiceReadText: text,
  });
  return { outlineIndex, promptIndex };
}

export function dismissVoiceReadPrompt(promptIndex, { spoke = false } = {}) {
  if (promptIndex < 0 || promptIndex >= messages.length) return;
  const patch = { voiceReadPrompt: false };
  if (!spoke) {
    patch.text = 'D’accord — le sommaire reste dans la conversation.';
  }
  updateMessage(promptIndex, patch);
}

export function updateMessage(index, patch) {
  if (index < 0 || index >= messages.length) return;
  const next = [...messages];
  next[index] = { ...next[index], ...patch };
  setMessages(next);
}

/**
 * Send a turn and stream the reply into the transcript.
 *
 * Owns everything that used to live in `NaviIntakeScreen.onSend`, so the dock
 * does not reimplement it and the two cannot drift.
 *
 * Returns the `ChatbotResponse` so the caller can decide about navigation —
 * the one thing that differs between the two surfaces.
 */
export async function sendChatMessage(
  text,
  {
    image = null,
    imageUri = null,
    pageContext = null,
    sessionContext = null,
    interactionMode = 'text',
    speak = true,
  } = {}
) {
  const trimmed = (text || '').trim();
  if (!trimmed && !image) return null;

  // A second voice turn while chat is still streaming used to return null with
  // no bubble and no spoken feedback — mic kept listening, chat stayed empty.
  if (inFlight) {
    if (interactionMode === 'voice') {
      try {
        await naviVoice.speak('Un instant, je termine.');
      } catch {
        /* ignore */
      }
      const started = Date.now();
      while (inFlight && Date.now() - started < 10000) {
        await new Promise((r) => setTimeout(r, 200));
      }
      if (inFlight) return null;
    } else {
      return null;
    }
  }

  const displayText = trimmed || 'Analyse cette image';
  setInteractionMode(interactionMode);

  // THE CONCURRENCY GUARD, moved here on purpose. It used to be the chat tab's
  // local `isTyping`, which protected nothing once a second surface could send:
  // `NaviChatbotService` has ONE `_abortController`, so a second send while the
  // first is streaming aborts it and the user watches a half-written reply stop.
  inFlight = true;

  // The empty Navi bubble is appended up front and filled in place as tokens
  // arrive, so the answer appears to be written rather than to appear all at
  // once after a wait.
  const next = [
    ...messages,
    { role: 'user', text: displayText, image: imageUri || null },
    { role: 'navi', text: '' },
  ];
  const replyIndex = next.length - 1;
  setMessages(next);

  try {
    const response = await getSharedChatbotService().sendMessage(displayText, {
      image,
      pageContext,
      sessionContext,
      interactionMode,
      onToken: (accumulated) => updateMessage(replyIndex, { text: accumulated }),
    });

    if (!response) return null;

    if (response.sessionId) {
      getSharedChatbotService().sessionId = response.sessionId;
      AsyncStorage.setItem(SESSION_STORAGE_KEY, response.sessionId).catch(() => {});
    }

    if (response.isError) {
      updateMessage(replyIndex, { text: response.errorMessage });
      if (speak) naviVoice.speak(response.errorMessage);
      return response;
    }

    const task = response.webTask;

    // AGENT 5'S QUESTION, WHICH USED TO BE DISCARDED.
    //
    // `NaviChatbotService` only substitutes `message_for_user` when the chat
    // model produced no text at all — which essentially never happens, because
    // Agent 3 and the chat model both reply. So a `needs_clarification` from
    // Agent 5 arrived with its question in a field nobody rendered, and the
    // client showed only the chat model's generic answer. The user was asked
    // nothing and given no buttons.
    //
    // A second bubble, carrying the task, is what the confirmation UI hangs off.
    if (task) {
      agentDebug('web_task', {
        status: task.status || null,
        site: task.target_site || null,
        task: task.task_description || null,
        paramKeys: Object.keys(task.parameters || {}),
        hasQuery: !!(task.parameters && task.parameters.query),
      });
    }

    // Prefer a single bubble. The server short-circuit already streams a French
    // confirm for feasible tasks with null message_for_user — attaching webTask
    // to that bubble avoids "Je vais essayer…" twice.
    if (task?.message_for_user && task.message_for_user !== response.text) {
      appendMessage({ role: 'navi', text: task.message_for_user, webTask: task });
    } else if (task && response.text) {
      updateMessage(replyIndex, { webTask: task });
    } else if (task?.status === 'feasible') {
      appendMessage({
        role: 'navi',
        text: `Je vais essayer d’ouvrir ${task.target_site} pour ${frenchTaskLabel(
          task.task_description
        )}.`,
        webTask: task,
      });
    } else if (task) {
      appendMessage({
        role: 'navi',
        text: `À propos de ${task.target_site || 'cette page'} : ${frenchTaskLabel(
          task.task_description
        )}.`,
        webTask: task,
      });
    }

    if (speak && response.text) {
      // Await TTS so conversation mode can listen for the next turn after.
      await naviVoice.chatResponse(response.text);
    }
    return response;
  } finally {
    inFlight = false;
    notify();
  }
}

/**
 * Stop the reply that is being written.
 *
 * WHY THIS IS A FIRST-CLASS ACTION. `NaviChatbotService.cancel()` has always
 * existed and nothing outside this module could reach it, so a user who typed
 * the wrong thing had no way to take it back — the only route to a corrected
 * question was to sit through the answer to the wrong one, or send a second
 * message, which aborts the first as a side effect and leaves a half-written
 * reply stranded on screen.
 *
 * THE PARTIAL REPLY IS REMOVED, NOT KEPT. `cancel()` on the service leaves the
 * text that already arrived, which is right when a send is superseded by
 * another send — the words are still Navi answering the same conversation. It
 * is wrong here: the user is saying "not that", and a severed half-sentence
 * left sitting under their question reads as an answer they now have to
 * mentally discount. An empty bubble is dropped entirely; one with text is
 * marked so the transcript says plainly that it was interrupted.
 *
 * The user's own message stays. They asked it, and it is the thing they are
 * about to edit.
 */
export function cancelChatMessage() {
  if (!inFlight) return false;
  getSharedChatbotService().cancel();
  inFlight = false;

  const last = messages[messages.length - 1];
  if (last && last.role === 'navi') {
    const partial = String(last.text || '').trim();
    if (!partial) {
      messages = messages.slice(0, -1);
    } else {
      messages = [
        ...messages.slice(0, -1),
        { ...last, text: partial, interrupted: true },
      ];
    }
  }
  notify();
  return true;
}

/**
 * Record what the browser agent did, as a message and as history.
 *
 * THE 8 -> 5 RETURN LEG. `NaviBrowserAgent` is a control loop and holds no
 * opinion about the conversation; `BrowserScreen` is a view. This module owns
 * the transcript, so it is where the agent's outcome becomes something the user
 * can read and the next turn can refer to.
 *
 * Deliberately NOT sent as a synthetic turn through `/api/v1/chat`: that would
 * spend a model call to tell the model something we already know, and Navi's own
 * report ("j'ai cherché des billets sur…") reads to `_looks_like_web_task` like
 * a fresh web request.
 */
export function reportAgentOutcome(result, { task = null, pageContext = null, analysis = null } = {}) {
  if (!result) return;

  const site = task?.target_site || '';
  const onSite = site ? ` sur ${site}` : '';

  // Seed session context from the live page sample so follow-ups like
  // "filtre selon le prix" refine results instead of re-searching.
  if (result.status === 'done' && pageContext?.result_sample?.length) {
    const query =
      task?.parameters?.query ||
      task?.parameters?.produit ||
      task?.task_description ||
      '';
    const products = productsFromResultSample(pageContext.result_sample, {
      query,
      site,
    });
    if (products.length) {
      getNaviContextManager().updateAfterSearch(query, products, site);
    }
  }

  // The wording comes from `constants/naviAgentStatus`, shared with the dock's
  // agent-status header,
  // so the floating sheet and the conversation can never describe the same run
  // differently. Null means this status should say nothing — `stopped` is the
  // user having pressed "Reprendre la main".
  // Prefer the agent's history-based flag — step count alone includes failed
  // attempts and would soften a true cold failure.
  const hadProgress = result.hadProgress === true;

  // WHAT THE RUN ACTUALLY FOUND, so a `budget` or `stuck` ending reports the
  // task rather than the step counter. Agent 6's reading of the page is
  // preferred over `result_sample`: it is the model's answer to "what are the
  // results here", where the sample is whatever link labels the snapshot
  // happened to carry. Both are already on hand — neither costs a call.
  const findings =
    result.goalProgress?.result_items?.length
      ? result.goalProgress.result_items
      : (pageContext?.result_sample || []).map((item) =>
          typeof item === 'string' ? { title: item } : item
        );

  const digest =
    result.status === 'done'
      ? buildDigest({
          pageSummary: analysis?.page_summary || pageContext?.page_summary,
          resultItems: result.goalProgress?.result_items,
          task,
          pageContext,
        })
      : '';

  const text = transcriptFor(result.status, {
    site,
    message: result.message,
    hadProgress,
    findings,
    // Names the one step that was left, so "je n'ai pas pu aller plus loin"
    // says what "plus loin" would have been.
    subGoals: result.subGoals || task?.sub_goals || null,
    digest,
  });
  if (!text) return;

  const ctx = getNaviContextManager();
  const searchResults =
    result.status === 'done' && ctx.hasRecentResults() ? ctx.getLastResults() : null;
  const resultSummary =
    !searchResults?.length && pageContext?.result_sample?.length
      ? pageContext.result_sample
      : null;

  appendMessage({
    role: 'navi',
    text,
    ...(searchResults?.length ? { searchResults, action: 'search', query: task?.parameters?.query } : {}),
    ...(resultSummary ? { resultSummary, resultSite: site, resultTask: frenchTaskLabel(task?.task_description) } : {}),
  });

  // Spoken when the conversation is a spoken one. The `done` message ends on
  // "Que voulez-vous faire ensuite ?" — a question a voice user has to HEAR, or
  // the conversational loop ends here with Navi waiting and the user unaware
  // they were asked anything.
  if (isVoiceConversation()) {
    // Pause conversation listen while reporting, then let the loop continue.
    void naviVoice.speakAside(text);
  }

  // Short and value-free: the next turn needs to know an attempt happened and
  // how it ended, not what was typed into the page. French label only — never
  // snake_case enums that Agent 3 would re-read as "search_professional".
  getSharedChatbotService().appendAssistantNote(
    `[Navi a tenté ${frenchTaskLabel(task?.task_description)}${onSite} : ${result.status}]`
  );
  agentDebug('agent_outcome', {
    status: result.status || null,
    steps: typeof result.steps === 'number' ? result.steps : null,
    site: site || null,
    task: task?.task_description || null,
  });
}

/**
 * Clear the conversation on every surface at once.
 *
 * WHY THIS MATTERS FOR BUGS. A past assistant turn that said « Je ne peux pas
 * naviguer… » stays in `NaviChatbotService.history` and is re-sent to Agent 3/5
 * on every later turn — a poison loop. Always start a fresh chat (this function,
 * or the pencil / new-conversation control that calls it) before retesting
 * navigation, or you will diagnose history instead of the current code.
 */
export function resetChatSession() {
  agentDebug('reset_session', {});
  naviVoice.stop();
  service?.reset();
  inFlight = false;
  setMessages([]);
  AsyncStorage.removeItem(STORAGE_KEY).catch(() => {});
}
