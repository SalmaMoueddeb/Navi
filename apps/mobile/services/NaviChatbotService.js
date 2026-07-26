/**
 * NAVI — Chatbot API Service (Tâche 1, Étape 2)
 *
 * Gère :
 *  • Appel POST vers l'endpoint commun IA
 *  • Session multi-tour (clarifying questions)
 *  • Retry automatique + timeout
 *  • Parsing de la réponse structurée
 */

// ── Modèles ────────────────────────────────

export class ChatbotResponse {
  constructor({ type, intent, clarifyingQuestion, errorMessage, sessionId }) {
    this.type = type;
    this.intent = intent;
    this.clarifyingQuestion = clarifyingQuestion;
    this.errorMessage = errorMessage;
    this.sessionId = sessionId;
  }

  get isSuccess() { return this.type === 'intent' && this.intent; }
  get needsClarification() { return this.type === 'clarification' && this.clarifyingQuestion; }
  get isError() { return !!this.errorMessage; }

  static fromJson(json) {
    if (json.type === 'clarification') {
      return new ChatbotResponse({
        type: 'clarification',
        clarifyingQuestion: json.clarification,
        sessionId: json.session_id,
      });
    }
    if (json.type === 'intent') {
      return new ChatbotResponse({
        type: 'intent',
        intent: json.intent,
        sessionId: json.session_id,
      });
    }
    return ChatbotResponse.error('Réponse inattendue du chatbot');
  }

  static error(message) {
    return new ChatbotResponse({ type: 'error', errorMessage: message });
  }
}

// ── Service principal ──────────────────────

export class NaviChatbotService {
  constructor({ baseUrl, authToken, timeout = 15000, maxRetries = 2, onStateChanged }) {
    this.baseUrl = baseUrl;
    this.authToken = authToken;
    this.timeout = timeout;
    this.maxRetries = maxRetries;
    this.onStateChanged = onStateChanged;

    this.sessionId = null;
    this.history = [];
  }

  // ── Envoi de message ─────────────────────

  async sendMessage(text, { pageContext } = {}) {
    this.history.push({ role: 'user', content: text, timestamp: new Date().toISOString() });
    this.onStateChanged?.('sending');

    try {
      const response = await this._postWithRetry({
        text,
        session_id: this.sessionId,
        history: this.history,
        ...(pageContext && { page_context: pageContext }),
      });

      const parsed = ChatbotResponse.fromJson(response);

      if (response.session_id) {
        this.sessionId = response.session_id;
      }

      if (parsed.needsClarification) {
        this.history.push({
          role: 'assistant',
          content: parsed.clarifyingQuestion.question,
          timestamp: new Date().toISOString(),
        });
        this.onStateChanged?.('clarifying');
      } else if (parsed.isSuccess) {
        this.history.push({
          role: 'assistant',
          content: `Intent: ${parsed.intent.intent}`,
          timestamp: new Date().toISOString(),
        });
        this.onStateChanged?.('done');
      }

      return parsed;
    } catch (e) {
      this.onStateChanged?.('error');
      return ChatbotResponse.error(this._humanReadableError(e));
    }
  }

  // ── Répondre à une clarification ─────────

  async answerClarification(answer, { pageContext } = {}) {
    return this.sendMessage(answer, { pageContext });
  }

  // ── Reset ────────────────────────────────

  reset() {
    this.sessionId = null;
    this.history = [];
    this.onStateChanged?.('idle');
  }

  // ── HTTP avec retry ──────────────────────

  async _postWithRetry(body) {
    let lastError = null;

    for (let attempt = 1; attempt <= this.maxRetries + 1; attempt++) {
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), this.timeout);

        const response = await fetch(`${this.baseUrl}/api/v1/chat`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(this.authToken && { Authorization: `Bearer ${this.authToken}` }),
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        });

        clearTimeout(timeoutId);

        if (response.ok) {
          return await response.json();
        }

        if ([400, 401, 403, 422].includes(response.status)) {
          const err = await response.json().catch(() => ({}));
          throw new Error(err.error || err.message || 'Requête invalide');
        }

        lastError = `Serveur ${response.status}`;
      } catch (e) {
        if (e.name === 'AbortError') {
          lastError = 'Timeout';
        } else if (e.message && !e.message.includes('Serveur')) {
          throw e; // Erreur client, pas de retry
        }
      }

      if (attempt <= this.maxRetries) {
        await new Promise(r => setTimeout(r, attempt * 1000));
      }
    }

    throw new Error(lastError || 'Le service est indisponible');
  }

  _humanReadableError(error) {
    if (error.name === 'AbortError') return 'La requête a expiré. Réessaie.';
    return error.message || 'Une erreur inattendue est survenue.';
  }
}
