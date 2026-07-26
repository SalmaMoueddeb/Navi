/**
 * NAVI — Profiling & Struggle Detection (Tâche 4)
 *
 * Capture côté React Native :
 *  • Pinch-zoom répétés
 *  • Tap-misses
 *  • Double-taps rapides
 *  • Scroll hesitation
 *
 * Reçoit aussi les events JS du WebView.
 * Envoie au backend → reçoit des adaptations mid-session.
 */

export class NaviProfilingService {
  constructor({
    backendUrl,
    authToken,
    reportIntervalMs = 15000,
    minEventsToReport = 2,
    onAdaptationReceived,
    getCurrentUrl,
  }) {
    this.backendUrl = backendUrl;
    this.authToken = authToken;
    this.reportIntervalMs = reportIntervalMs;
    this.minEventsToReport = minEventsToReport;
    this.onAdaptationReceived = onAdaptationReceived;
    this.getCurrentUrl = getCurrentUrl;

    this.pendingEvents = [];
    this.timer = null;
    this.sessionStart = null;
    this.enabled = false;

    // Détection tap-miss
    this.lastTap = { x: 0, y: 0, time: 0 };
  }

  // ── Lifecycle ────────────────────────────

  start() {
    this.sessionStart = Date.now();
    this.enabled = true;
    this.timer = setInterval(() => this._flush(), this.reportIntervalMs);
  }

  stop() {
    this.enabled = false;
    clearInterval(this.timer);
    this._flush();
  }

  destroy() {
    this.stop();
  }

  // ── Enregistrement d'events ──────────────

  /**
   * Handlers pour PanResponder / GestureHandler côté RN.
   * À brancher dans le composant parent.
   */

  recordPinchZoom(scale, focalX, focalY) {
    if (!this.enabled) return;
    this.pendingEvents.push({
      type: 'pinchZoom',
      timestamp: new Date().toISOString(),
      details: { scale: Math.round(scale * 100) / 100, focal_x: focalX, focal_y: focalY },
    });
  }

  recordTap(x, y) {
    if (!this.enabled) return;
    const now = Date.now();
    const dt = now - this.lastTap.time;
    const dx = x - this.lastTap.x;
    const dy = y - this.lastTap.y;
    const dist = Math.sqrt(dx * dx + dy * dy);

    // Double-tap rapide
    if (dt < 400 && dist < 50) {
      this.pendingEvents.push({
        type: 'rapidDoubleTap',
        timestamp: new Date().toISOString(),
        details: { interval_ms: dt, x, y },
      });
    }

    // Tap-miss : rapide mais éloigné
    if (dt < 600 && dist > 30 && dist < 150) {
      this.pendingEvents.push({
        type: 'tapMiss',
        timestamp: new Date().toISOString(),
        details: { distance: Math.round(dist), interval_ms: dt, x, y },
      });
    }

    this.lastTap = { x, y, time: now };
  }

  recordScrollHesitation(pauseMs) {
    if (!this.enabled) return;
    if (pauseMs > 800 && pauseMs < 5000) {
      this.pendingEvents.push({
        type: 'scrollHesitation',
        timestamp: new Date().toISOString(),
        details: { pause_ms: pauseMs },
      });
    }
  }

  /**
   * Reçoit les events du script JS injecté dans le WebView.
   * Appelé depuis NaviWebView.onStruggleEvent.
   */
  recordFromWebView(data) {
    if (!this.enabled) return;
    this.pendingEvents.push({
      type: data.type || 'unknown',
      timestamp: new Date().toISOString(),
      details: data.details || {},
    });
  }

  // ── Envoi au backend ─────────────────────

  async _flush() {
    if (this.pendingEvents.length < this.minEventsToReport) return;

    const events = [...this.pendingEvents];
    this.pendingEvents = [];

    const score = Math.min(events.length / 10, 1.0);
    const summary = {};
    events.forEach(e => { summary[e.type] = (summary[e.type] || 0) + 1; });

    const report = {
      events,
      current_url: this.getCurrentUrl?.() || null,
      session_duration_ms: Date.now() - (this.sessionStart || Date.now()),
      struggle_score: Math.round(score * 100) / 100,
      summary,
    };

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 8000);

      const response = await fetch(`${this.backendUrl}/api/v1/struggle`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(this.authToken && { Authorization: `Bearer ${this.authToken}` }),
        },
        body: JSON.stringify(report),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (response.ok) {
        const body = await response.json();
        if (body.instructions?.length > 0) {
          this.onAdaptationReceived?.(body.instructions);
        }
      }
    } catch (e) {
      // Silencieux — le profiling ne bloque jamais l'UX
      console.debug('Navi profiling flush error:', e.message);
    }
  }
}
