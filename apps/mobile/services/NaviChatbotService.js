/**
 * NAVI — Chatbot API Service
 *
 * Talks to the unified backend's `POST /api/v1/chat`, which runs Agent 3
 * (conversation analysis) and, when a web intent is detected, Agent 5 (need
 * understanding).
 *
 * WHAT CHANGED AND WHY. The chat screen used to call api.mistral.ai directly,
 * with the API key hardcoded in the source — which means it shipped inside
 * every installed app bundle and could be read out of any of them. Beyond that,
 * calling the model directly meant Agents 3, 4 and 5 had no caller at all: the
 * profile this whole app is built around was never being updated by the one
 * surface where the user says, in words, what they are struggling with.
 *
 * WHY IT STREAMS. The server-side pipeline is several model calls deep. Waiting
 * for all of it before showing anything would leave the user watching a typing
 * indicator for the sum of every stage. Tokens are rendered as they arrive, and
 * the web-task offer follows once the reply is already on screen.
 *
 * WHY THE HISTORY IS TRIMMED. An unbounded history is re-uploaded on every
 * turn — on a metered connection that is the user paying, repeatedly, for
 * everything they have ever said.
 */

import { NaviApiError, humanReadable, naviStream } from '@/lib/naviApi';
import { getVoiceLanguage } from '@/services/voice/voiceLocale';
import { claimBusy } from '@/lib/naviBusy';

const CHAT_PATH = '/api/v1/chat';

// Enough for the model to follow a multi-turn clarification, bounded so the
// upload does not grow all session.
const MAX_HISTORY_TURNS = 20;

export class ChatbotResponse {
  constructor({ type, text, webTask, errorMessage, sessionId }) {
    this.type = type;
    this.text = text;
    this.webTask = webTask;
    this.errorMessage = errorMessage;
    this.sessionId = sessionId;
  }

  get isSuccess() {
    return this.type === 'reply' && !!this.text;
  }

  /** Agent 5 found a feasible web task the client can open in the WebView. */
  get hasWebTask() {
    return !!this.webTask && this.webTask.status === 'feasible';
  }

  /** Agent 5 needs more from the user before it can act. */
  get needsClarification() {
    return !!this.webTask && this.webTask.status === 'needs_clarification';
  }

  get isError() {
    return !!this.errorMessage;
  }

  static error(message) {
    return new ChatbotResponse({ type: 'error', errorMessage: message });
  }
}

export class NaviChatbotService {
  constructor({ onStateChanged } = {}) {
    this.onStateChanged = onStateChanged;
    this.sessionId = null;
    this.history = [];
    this._abortController = null;
  }

  /**
   * Send a message and stream the reply.
   *
   * `onToken` is called with the accumulated text each time more arrives, so a
   * caller can render straight into a message bubble without accumulating it
   * themselves.
   */
  async sendMessage(
    text,
    {
      image = null,
      pageContext = null,
      sessionContext = null,
      interactionMode = 'text',
      onToken,
    } = {}
  ) {
    const trimmed = (text || '').trim();
    if (!trimmed && !image) return ChatbotResponse.error('Message vide');

    this.history.push({ role: 'user', content: trimmed, timestamp: new Date().toISOString() });
    this._trimHistory();
    this.onStateChanged?.('sending');

    // Marks the app busy so an adaptation proposal cannot land on top of a
    // reply that is still arriving.
    const releaseBusy = claimBusy('chat');
    this._abortController = new AbortController();

    let reply = '';
    let webTask = null;
    let sessionId = this.sessionId;

    try {
      await naviStream(CHAT_PATH, {
        signal: this._abortController.signal,
        body: {
          message: trimmed,
          session_id: this.sessionId,
          conversation_history: this.history,
          // Reaches Agent 5 as `output_modality`, which is how it decides
          // between a short spoken answer and a slightly fuller written one.
          // This was hardcoded to 'text', so the voice branch of Agent 5's
          // prompt was unreachable and voice users got text-shaped replies.
          interaction_mode: interactionMode,
          // THE ANSWER HAS TO MATCH THE SCREEN IT LANDS ON. Navi's replies are
          // written by the server, so translating the interface does nothing to
          // them on its own — an English user got English menus around French
          // answers, which is the half that actually matters to them.
          //
          // Read from `voiceLocale` rather than a hook: this is a module-scope
          // service with no component around it, and that store is already the
          // one the speech engines follow, so the written and spoken answers
          // cannot end up in different languages.
          language: getVoiceLanguage(),
          ...(image && { image_base64: image }),
          ...(pageContext && { page_context: pageContext }),
          ...(sessionContext && { session_context: sessionContext }),
        },
        onEvent: ({ event, data }) => {
          if (event === 'token') {
            reply += typeof data === 'string' ? data : data?.text || '';
            onToken?.(reply);
          } else if (event === 'web_task') {
            webTask = data;
          } else if (event === 'done') {
            if (data?.session_id) sessionId = data.session_id;
          } else if (event === 'error') {
            throw new NaviApiError(data?.message || 'Erreur du serveur', { retryable: false });
          }
        },
      });

      this.sessionId = sessionId;

      // A clarification from Agent 5 IS the reply when the model produced none.
      if (!reply && webTask?.message_for_user) {
        reply = webTask.message_for_user;
        onToken?.(reply);
      }

      // Never store a navigation denial when Agent 5 already marked a feasible
      // web task — that sentence poisons Agent 3/5 on the next turn.
      let historyText = reply;
      if (
        webTask?.status === 'feasible' &&
        historyText &&
        /je ne peux pas naviguer|pas accès (à|au) (internet|web)|pas capable d['']acc/i.test(
          historyText
        )
      ) {
        const site = webTask.target_site || 'le site';
        historyText = `Je vais essayer d'ouvrir ${site}.`;
      }

      if (historyText) {
        this.history.push({
          role: 'assistant',
          content: historyText,
          timestamp: new Date().toISOString(),
        });
        this._trimHistory();
      }

      this.onStateChanged?.(webTask?.status === 'needs_clarification' ? 'clarifying' : 'done');
      return new ChatbotResponse({ type: 'reply', text: reply, webTask, sessionId });
    } catch (e) {
      this.onStateChanged?.('error');
      // Whatever arrived before the failure is still the model's answer, and
      // still useful — throwing it away to show an error would be worse.
      if (reply) {
        return new ChatbotResponse({ type: 'reply', text: reply, webTask, sessionId });
      }
      return ChatbotResponse.error(humanReadable(e));
    } finally {
      releaseBusy();
      this._abortController = null;
    }
  }

  /**
   * Record something that happened outside the conversation.
   *
   * The browser agent's outcome has to enter the history, or the next turn has
   * no referent: "ça n'a pas marché, essaie autrement" refers to an attempt the
   * model was never told about. Written as an assistant turn because that is
   * what it is — Navi reporting on its own action.
   *
   * A method rather than letting callers push onto `.history` directly, so the
   * trimming stays in one place and the shape cannot drift.
   */
  appendAssistantNote(text) {
    const trimmed = (text || '').trim();
    if (!trimmed) return;
    this.history.push({
      role: 'assistant',
      content: trimmed,
      timestamp: new Date().toISOString(),
    });
    this._trimHistory();
  }

  /**
   * Rewrite denial turns already in history after the agent has started.
   * Keeps the same length; only rewrites matching assistant contents.
   */
  replaceDenialHistory(confirmText) {
    const confirm = (confirmText || '').trim();
    if (!confirm) return;
    const denial =
      /je ne peux pas naviguer|pas accès (à|au) (internet|web)|pas capable d['']acc/i;
    this.history = this.history.map((entry) => {
      if (entry.role === 'assistant' && denial.test(entry.content || '')) {
        return { ...entry, content: confirm };
      }
      return entry;
    });
  }

  /** Stop an in-flight reply. The partial text stays on screen. */
  cancel() {
    this._abortController?.abort();
  }

  reset() {
    this.cancel();
    this.sessionId = null;
    this.history = [];
    this.onStateChanged?.('idle');
  }

  _trimHistory() {
    if (this.history.length > MAX_HISTORY_TURNS) {
      this.history = this.history.slice(-MAX_HISTORY_TURNS);
    }
  }
}

export { CHAT_PATH, MAX_HISTORY_TURNS };
