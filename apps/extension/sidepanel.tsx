import { useCallback, useEffect, useRef, useState } from "react"

import { ProfileOnboarding } from "~components/ProfileOnboarding"
import {
  confirmAndRun,
  runUserMessage,
  type ChatTurn,
  type PendingTask
} from "~lib/agentLoop"
import {
  agentLiveStatus,
  fetchProfile,
  respondAdaptation,
  speakText,
  startAgentLive,
  stopAgentLive,
  streamAgentLive,
  transcribeAudio
} from "~lib/api"
import { accessibilityIntentFromMessage } from "~lib/pageBridge"
import {
  clearAgentSession,
  ensureBrowsableTab,
  loadAgentSession,
  persistAgentSession,
  tabApplyAdapt,
  tabExecute,
  tabHiddenSelectors,
  tabSetAdaptMode,
  tabSnapshot
} from "~lib/tabBridge"
import {
  getAdaptationModePref,
  getAgentLiveConsent,
  getOnboardingDone,
  getVoiceConsent,
  setAdaptationModePref,
  setAgentLiveConsent,
  setVoiceConsent,
  storage,
  type AgentLiveConsent,
  type VoiceConsent
} from "~lib/storage"

import "~design-tokens.css"
import "~style.css"

type TabId = "chat" | "voice" | "adapt" | "agent"
type StatusKind = "online" | "listening" | "thinking" | "speaking" | "acting"
type AgentMode = "dom" | "live"

const STOP_PHRASE = /^(stop|arrête|arrete|merci|ça suffit|ca suffit)\b/i
const MAX_TURNS = 40

function SidePanel() {
  const [tab, setTab] = useState<TabId>("chat")
  const [turns, setTurns] = useState<ChatTurn[]>([
    {
      role: "bot",
      text: "Salut ! Je peux répondre, adapter la page, ou agir dans cet onglet — sans ouvrir un autre navigateur."
    }
  ])
  const [input, setInput] = useState("")
  const [busy, setBusy] = useState(false)
  const [streaming, setStreaming] = useState("")
  const [statusKind, setStatusKind] = useState<StatusKind>("online")
  const [pending, setPending] = useState<PendingTask | null>(null)
  const [voiceStatus, setVoiceStatus] = useState("Maintenir pour parler")
  const [transcript, setTranscript] = useState("")
  const [holding, setHolding] = useState(false)
  const [consent, setConsent] = useState<VoiceConsent>("unknown")
  const [adaptMode, setAdaptMode] = useState<"off" | "assist" | "agent_safe">("assist")
  const [agentLog, setAgentLog] = useState<string[]>([])
  const [proposal, setProposal] = useState<{
    profile_id: string
    reason?: string
  } | null>(null)
  const [ttsMute, setTtsMute] = useState(false)
  const [showOnboarding, setShowOnboarding] = useState(false)
  const [onboardingDone, setOnboardingDone] = useState(true)
  const [agentMode, setAgentMode] = useState<AgentMode>("dom")
  const [liveConsent, setLiveConsent] = useState<AgentLiveConsent>("unknown")
  const [liveTask, setLiveTask] = useState("")
  const [liveSessionId, setLiveSessionId] = useState<string | null>(null)
  const [liveRunning, setLiveRunning] = useState(false)
  const [liveLog, setLiveLog] = useState<string[]>([])

  const liveAbortRef = useRef(false)

  const mediaRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const threadRef = useRef<HTMLDivElement | null>(null)
  const holdingRef = useRef(false)

  const turnsRef = useRef<ChatTurn[]>(turns)
  useEffect(() => {
    turnsRef.current = turns
  }, [turns])
  const lastAdaptationRef = useRef<Record<string, unknown> | null>(null)

  useEffect(() => {
    const el = threadRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [turns, streaming, busy])

  useEffect(() => {
    ;(async () => {
      setConsent(await getVoiceConsent())
      setAdaptMode(await getAdaptationModePref())
      setTtsMute((await storage.get("navi_tts_mute")) === true)
      setLiveConsent(await getAgentLiveConsent())
      setOnboardingDone(await getOnboardingDone())
      if ((await storage.get("navi_open_onboarding")) === true) {
        await storage.remove("navi_open_onboarding")
        setShowOnboarding(true)
        setTab("adapt")
      }
      const session = await loadAgentSession<{ turns?: ChatTurn[]; url?: string }>()
      if (session?.turns?.length) {
        setAgentLog((prev) => [
          ...prev,
          `Session reprise (${session.url || "onglet"})`
        ])
      }
    })()

    const onStorage = (
      changes: Record<string, chrome.storage.StorageChange>,
      area: string
    ) => {
      if (area === "local" && changes.navi_open_onboarding?.newValue === true) {
        void storage.remove("navi_open_onboarding")
        setShowOnboarding(true)
        setTab("adapt")
      }
    }
    chrome.storage.onChanged.addListener(onStorage)

    const onMsg = (message: { action?: string }) => {
      if (message?.action === "NAVI_OPEN_ONBOARDING") {
        setShowOnboarding(true)
        setTab("adapt")
      }
    }
    chrome.runtime.onMessage.addListener(onMsg)

    return () => {
      chrome.storage.onChanged.removeListener(onStorage)
      chrome.runtime.onMessage.removeListener(onMsg)
    }
  }, [])

  const refreshAdaptation = useCallback(async () => {
    try {
      const profile = (await fetchProfile()) as {
        adaptation?: Record<string, unknown>
        metadata?: { proposed_adaptation?: Record<string, unknown> }
        preferences?: { adaptationMode?: string }
      }
      if (profile.adaptation) {
        lastAdaptationRef.current = profile.adaptation
        await tabApplyAdapt(profile.adaptation)
      }
      const mode = await getAdaptationModePref()
      await tabSetAdaptMode(mode)
      const pendingAd = profile.metadata?.proposed_adaptation as
        | { status?: string; profile_id?: string; reason?: string }
        | undefined
      if (pendingAd?.status === "pending" && pendingAd.profile_id) {
        setProposal({ profile_id: pendingAd.profile_id, reason: pendingAd.reason })
      } else {
        setProposal(null)
      }
    } catch {
      /* not signed in */
    }
  }, [])

  useEffect(() => {
    void refreshAdaptation()
  }, [refreshAdaptation])

  const grantLiveConsent = useCallback(async () => {
    await setAgentLiveConsent("granted")
    setLiveConsent("granted")
  }, [])

  const denyLiveConsent = useCallback(async () => {
    await setAgentLiveConsent("denied")
    setLiveConsent("denied")
  }, [])

  const stopLive = useCallback(async () => {
    liveAbortRef.current = true
    if (liveSessionId) {
      try {
        await stopAgentLive(liveSessionId)
      } catch {
        /* ignore */
      }
    }
    setLiveRunning(false)
    setLiveSessionId(null)
    setAgentLog((prev) => [...prev, "Navigateur automatisé arrêté."])
  }, [liveSessionId])

  const runLiveAgent = useCallback(async () => {
    const task = liveTask.trim()
    if (!task || liveRunning) return
    if (liveConsent !== "granted") {
      setAgentLog((prev) => [...prev, "Consentement requis pour le navigateur automatisé."])
      return
    }

    setLiveRunning(true)
    liveAbortRef.current = false
    setTab("agent")
    setAgentMode("live")
    setLiveLog([])
    setAgentLog((prev) => [...prev, `Live: ${task}`])

    try {
      const start = await startAgentLive(task)
      if (!start.ok || start.refused) {
        setAgentLog((prev) => [
          ...prev,
          start.message || start.error || "Tâche refusée par le serveur."
        ])
        setLiveRunning(false)
        return
      }
      const sid = start.session_id
      if (!sid) throw new Error("Pas de session_id")
      setLiveSessionId(sid)

      await streamAgentLive(sid, (event, data) => {
        if (liveAbortRef.current) return
        if (event === "step" && typeof data.message === "string") {
          setLiveLog((prev) => [...prev, data.message as string])
          setAgentLog((prev) => [...prev, data.message as string])
        }
        if (event === "status" && typeof data.message === "string") {
          setLiveLog((prev) => [...prev, data.message as string])
        }
        if (event === "plan" && Array.isArray(data.subtasks)) {
          const steps = data.subtasks as Array<{ instruction?: string }>
          setAgentLog((prev) => [
            ...prev,
            `Plan (${steps.length} étape${steps.length > 1 ? "s" : ""}): ${steps
              .map((s, i) => `${i + 1}. ${s.instruction ?? ""}`)
              .join(" ")}`
          ])
        }
        if (event === "subtask" && typeof data.instruction === "string") {
          const idx = (typeof data.index === "number" ? data.index : 0) + 1
          const total = typeof data.total === "number" ? data.total : idx
          const label =
            data.status === "running"
              ? `Étape ${idx}/${total}: ${data.instruction}`
              : data.status === "retrying"
                ? `Étape ${idx}/${total}: nouvelle tentative…`
                : data.status === "skipped"
                  ? `Étape ${idx}/${total}: ignorée (échec)`
                  : `Étape ${idx}/${total} terminée${typeof data.output === "string" && data.output ? `: ${data.output}` : ""}`
          setLiveLog((prev) => [...prev, label])
          if (data.status === "done" || data.status === "skipped") {
            setAgentLog((prev) => [...prev, label])
          }
        }
        if (event === "final" && typeof data.output === "string") {
          setAgentLog((prev) => [...prev, `Résultat: ${data.output}`])
        }
        if (event === "summary" && typeof data.text === "string") {
          setAgentLog((prev) => [...prev, `Résumé de la page: ${data.text}`])
        }
        if (event === "error" && typeof data.message === "string") {
          setAgentLog((prev) => [...prev, `Erreur: ${data.message}`])
        }
      })

      const status = await agentLiveStatus(sid)
      if (status.status) {
        setAgentLog((prev) => [...prev, `Session terminée (${status.status}).`])
      }
    } catch (e) {
      setAgentLog((prev) => [
        ...prev,
        e instanceof Error ? e.message : String(e)
      ])
    } finally {
      setLiveRunning(false)
      setLiveSessionId(null)
    }
  }, [liveConsent, liveRunning, liveTask])

  const playTts = useCallback(
    async (text: string) => {
      if (ttsMute || !text.trim()) return
      setStatusKind("speaking")
      setVoiceStatus("Navi parle…")
      const audioBuf = await speakText(text)
      if (!audioBuf) {
        setStatusKind("online")
        return
      }
      const blob = new Blob([audioBuf], { type: "audio/mpeg" })
      const url = URL.createObjectURL(blob)
      await new Promise<void>((resolve) => {
        const audio = new Audio(url)
        audio.onended = () => {
          URL.revokeObjectURL(url)
          resolve()
        }
        audio.onerror = () => {
          URL.revokeObjectURL(url)
          resolve()
        }
        audio.play().catch(() => resolve())
      })
      setStatusKind("online")
    },
    [ttsMute]
  )

  const appendTurns = useCallback((next: ChatTurn[]) => {
    setTurns((prev) => {
      const merged = [...prev, ...next]
      return merged.length > MAX_TURNS ? merged.slice(-MAX_TURNS) : merged
    })
  }, [])

  const runConfirmed = useCallback(
    async (task: PendingTask, seed: ChatTurn[]) => {
      setBusy(true)
      setStatusKind("acting")
      setTab("agent")
      try {
        const nav = await ensureBrowsableTab(
          `${task.message} ${String(task.task.target_site || "")}`
        )
        if (nav.navigated) {
          setAgentLog((prev) => [...prev.slice(-40), `Navigation → ${nav.url}`])
        }
        await tabSetAdaptMode("agent_safe")
        const hidden = await tabHiddenSelectors().catch(() => [])
        const { turns: next } = await confirmAndRun(task, {
          getSnapshot: () => tabSnapshot(),
          execute: (action) => tabExecute(action),
          conversationHistory: seed,
          adaptationActive: true,
          hiddenSelectors: hidden,
          onStep: (t) => setAgentLog((prev) => [...prev.slice(-40), t]),
          persistState: (s) => persistAgentSession(s)
        })
        const bots = next.filter((t) => t.role === "bot")
        appendTurns(bots)
        await clearAgentSession()
        await tabSetAdaptMode(await getAdaptationModePref())
        const last = [...bots].reverse().find((t) => t.kind !== "step")
        if (last?.text) await playTts(last.text)
      } catch (e) {
        appendTurns([{ role: "bot", text: e instanceof Error ? e.message : String(e) }])
        await tabSetAdaptMode(await getAdaptationModePref())
      } finally {
        setPending(null)
        setBusy(false)
        setStatusKind("online")
        setTab("chat")
      }
    },
    [appendTurns, playTts]
  )

  const sendText = useCallback(
    async (text: string, voice = false) => {
      const trimmed = text.trim()
      if (!trimmed || busy) return

      if (voice && STOP_PHRASE.test(trimmed)) {
        setVoiceStatus("Écoute arrêtée")
        setStatusKind("online")
        appendTurns([
          { role: "user", text: trimmed },
          { role: "bot", text: "D’accord, je repasse au chat." }
        ])
        setTab("chat")
        return
      }

      const a11yIntent = accessibilityIntentFromMessage(trimmed)
      if (a11yIntent && !voice) {
        setInput("")
        if (a11yIntent === "reset") {
          lastAdaptationRef.current = null
          await tabApplyAdapt(null)
        } else {
          const merged = { ...(lastAdaptationRef.current || {}), ...a11yIntent }
          lastAdaptationRef.current = merged
          await tabApplyAdapt(merged)
        }
        setTab("chat")
        appendTurns([
          { role: "user", text: trimmed },
          {
            role: "bot",
            text:
              a11yIntent === "reset"
                ? "Adaptation réinitialisée."
                : "Adaptation appliquée à cette page."
          }
        ])
        return
      }

      setBusy(true)
      setStreaming("")
      setInput("")
      setStatusKind("thinking")
      if (voice) setTab("voice")
      else setTab("chat")
      appendTurns([{ role: "user", text: trimmed }])

      try {
        const nav = await ensureBrowsableTab(trimmed)
        if (nav.navigated) {
          appendTurns([
            {
              role: "bot",
              text: `J’ouvre ${nav.url} dans cet onglet…`,
              kind: "step"
            }
          ])
          setAgentLog((prev) => [...prev.slice(-40), `Navigation → ${nav.url}`])
        }
        const snap = await tabSnapshot()
        const result = await runUserMessage(trimmed, snap, (action) => tabExecute(action), {
          voice,
          onToken: (acc) => setStreaming(acc),
          getSnapshot: () => tabSnapshot(),
          conversationHistory: turnsRef.current,
          onStep: (t) => setAgentLog((prev) => [...prev.slice(-40), t]),
          persistState: (s) => persistAgentSession(s)
        })
        setStreaming("")
        const bots = result.turns.filter((t) => t.role === "bot")
        appendTurns(bots)

        if (result.phase === "needs_confirm" && result.pending) {
          setPending(result.pending)
          setTab("chat")
        } else if (result.phase === "acting" || result.phase === "done") {
          /* already narrated */
        }

        const lastBot = [...bots].reverse().find((t) => t.kind !== "step")
        if (voice && lastBot?.text) await playTts(lastBot.text)
        setStatusKind("online")
      } catch (e) {
        setStreaming("")
        appendTurns([{ role: "bot", text: e instanceof Error ? e.message : String(e) }])
        setStatusKind("online")
      } finally {
        setBusy(false)
      }
    },
    [appendTurns, busy, playTts]
  )

  async function ensureConsent(): Promise<boolean> {
    const current = await getVoiceConsent()
    if (current === "granted") return true
    if (current === "denied") {
      setConsent("denied")
      setVoiceStatus("Micro refusé — activez le consentement dans Voix.")
      return false
    }
    setConsent("prompted")
    await setVoiceConsent("prompted")
    setTab("voice")
    return false
  }

  async function grantConsent() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      stream.getTracks().forEach((t) => t.stop())
      await setVoiceConsent("granted")
      setConsent("granted")
      setVoiceStatus("Micro autorisé — maintenez pour parler")
    } catch {
      await setVoiceConsent("denied")
      setConsent("denied")
      setVoiceStatus("Micro refusé")
    }
  }

  async function denyConsent() {
    await setVoiceConsent("denied")
    setConsent("denied")
    await storage.set("navi_wake_on", false)
  }

  const startHold = useCallback(async () => {
    if (busy) return
    if (!(await ensureConsent())) return
    holdingRef.current = true
    setHolding(true)
    setTab("voice")
    setStatusKind("listening")
    setVoiceStatus("Écoute… relâchez pour envoyer")
    setTranscript("")
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const rec = new MediaRecorder(stream)
      chunksRef.current = []
      rec.ondataavailable = (ev) => {
        if (ev.data.size) chunksRef.current.push(ev.data)
      }
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop())
        mediaRef.current = null
        const blob = new Blob(chunksRef.current, { type: "audio/webm" })
        if (blob.size < 64) {
          setVoiceStatus("Rien entendu")
          setStatusKind("online")
          return
        }
        setVoiceStatus("Transcription…")
        setStatusKind("thinking")
        try {
          const text = await transcribeAudio(blob)
          setTranscript(text)
          if (text) await sendText(text, true)
          else {
            setVoiceStatus("Rien entendu")
            setStatusKind("online")
          }
        } catch (e) {
          setVoiceStatus(e instanceof Error ? e.message : "Erreur STT")
          setStatusKind("online")
        }
      }
      mediaRef.current = rec
      rec.start()
    } catch {
      setVoiceStatus("Micro indisponible")
      setStatusKind("online")
      setHolding(false)
      holdingRef.current = false
    }
  }, [busy, sendText])

  const endHold = useCallback(() => {
    holdingRef.current = false
    setHolding(false)
    try {
      if (mediaRef.current?.state === "recording") mediaRef.current.stop()
    } catch {
      /* ignore */
    }
  }, [])

  const statusLabel =
    statusKind === "listening"
      ? "écoute…"
      : statusKind === "thinking"
        ? "réfléchit…"
        : statusKind === "speaking"
          ? "parle…"
          : statusKind === "acting"
            ? "agit…"
            : busy
              ? "réfléchit…"
              : "en ligne"

  return (
    <div className="sp-root">
      <header className="sp-head">
        <div
          style={{
            width: 36,
            height: 36,
            borderRadius: 12,
            background: "linear-gradient(135deg, var(--c2), var(--c3))"
          }}
          aria-hidden
        />
        <div style={{ flex: 1 }}>
          <div className="sp-brand">Navi</div>
          <div className="sp-sub">
            <span
              className={`status-dot ${statusKind !== "online" || busy ? "live" : ""}`}
            />
            {statusLabel}
          </div>
        </div>
      </header>

      <nav className="sp-tabs" aria-label="Modes">
        {(
          [
            ["chat", "Chat"],
            ["voice", "Voix"],
            ["adapt", "Adapt"],
            ["agent", "Agent"]
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={`sp-tab ${tab === id ? "active" : ""}`}
            onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </nav>

      <div className="sp-body">
        {proposal && (
          <div className="confirm-card adapt-proposal">
            <h3>Adaptation proposée</h3>
            <p>{proposal.reason || "Adapter l’affichage de cette page"}</p>
            <div className="confirm-actions">
              <button
                type="button"
                className="ok"
                onClick={async () => {
                  await respondAdaptation(proposal.profile_id, "accepted")
                  setProposal(null)
                  await refreshAdaptation()
                }}>
                Accepter
              </button>
              <button
                type="button"
                onClick={async () => {
                  await respondAdaptation(proposal.profile_id, "refused")
                  setProposal(null)
                }}>
                Non
              </button>
            </div>
          </div>
        )}

        {tab === "chat" && (
          <>
            <div className="sp-thread" ref={threadRef}>
              {turns.map((t, i) => (
                <div
                  key={i}
                  className={`msg ${t.role === "user" ? "user" : "bot"} ${
                    t.kind === "step" ? "step" : ""
                  }`}>
                  {t.text}
                </div>
              ))}
              {!!streaming && <div className="msg bot">{streaming}</div>}
              {busy && !streaming && (
                <div className="typing" aria-hidden>
                  <span />
                  <span />
                  <span />
                </div>
              )}
            </div>

            {pending && (
              <div className="confirm-card">
                <h3>Confirmer l’action</h3>
                <p>
                  {String(pending.task.task_description || pending.message)}
                  {"\n"}
                  {String(pending.task.target_site || pending.snapshot.url || "")}
                </p>
                <div className="confirm-actions">
                  <button
                    type="button"
                    className="ok"
                    disabled={busy}
                    onClick={() => void runConfirmed(pending, turns)}>
                    Confirmer
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setPending(null)
                      appendTurns([{ role: "bot", text: "D’accord, j’annule." }])
                    }}>
                    Annuler
                  </button>
                </div>
              </div>
            )}

            <div className="sugg-row">
              {[
                { label: "Résumer", value: "Résume cette page" },
                { label: "Points clés", value: "Donne-moi les 3 points clés" }
              ].map((s) => (
                <button
                  key={s.value}
                  type="button"
                  className="sugg"
                  disabled={busy}
                  onClick={() => sendText(s.value)}>
                  {s.label}
                </button>
              ))}
            </div>
          </>
        )}

        {tab === "voice" && (
          <div className="voice-panel">
            {(consent === "unknown" || consent === "prompted") && (
              <div className="consent-banner">
                Navi a besoin du micro pour la voix (STT). Le wake word est optionnel.
                <div>
                  <button type="button" className="ok" onClick={() => void grantConsent()}>
                    Autoriser
                  </button>
                  <button type="button" onClick={() => void denyConsent()}>
                    Refuser
                  </button>
                </div>
              </div>
            )}
            {consent === "denied" && (
              <div className="consent-banner">
                Micro refusé. Vous pouvez réautoriser ici.
                <div>
                  <button type="button" className="ok" onClick={() => void grantConsent()}>
                    Réessayer
                  </button>
                </div>
              </div>
            )}
            <div className="voice-status-bar">{voiceStatus}</div>
            <button
              type="button"
              className={`voice-mic-big ${holding ? "holding" : ""}`}
              aria-label="Maintenir pour parler"
              disabled={busy || consent === "denied"}
              onPointerDown={(e) => {
                e.preventDefault()
                void startHold()
              }}
              onPointerUp={() => endHold()}
              onPointerLeave={() => {
                if (holdingRef.current) endHold()
              }}
              onPointerCancel={() => endHold()}>
              <MicIcon large />
            </button>
            <div style={{ fontSize: 13, color: "var(--ink-soft)" }}>
              {transcript ? `« ${transcript} »` : "Maintenir → parler → relâcher"}
            </div>
            <label style={{ fontSize: 13, display: "flex", gap: 8, alignItems: "center" }}>
              <input
                type="checkbox"
                checked={ttsMute}
                onChange={async (e) => {
                  setTtsMute(e.target.checked)
                  await storage.set("navi_tts_mute", e.target.checked)
                }}
              />
              Couper la synthèse vocale
            </label>
            <button type="button" className="ghost" onClick={() => setTab("chat")}>
              Clavier
            </button>
          </div>
        )}

        {tab === "adapt" && (
          <div className="adapt-panel">
            {!onboardingDone && (
              <div className="confirm-card adapt-proposal" style={{ marginBottom: 12 }}>
                <h3>Profil non configuré</h3>
                <p>Complétez l&apos;onboarding pour des adaptations personnalisées.</p>
                <button type="button" className="primary-btn" onClick={() => setShowOnboarding(true)}>
                  Configurer mon profil
                </button>
              </div>
            )}
            <label>
              Mode adaptation
              <select
                value={adaptMode}
                onChange={async (e) => {
                  const mode = e.target.value as "off" | "assist" | "agent_safe"
                  setAdaptMode(mode)
                  await setAdaptationModePref(mode)
                  await tabSetAdaptMode(mode)
                }}>
                <option value="off">Off</option>
                <option value="assist">Assist (plein)</option>
                <option value="agent_safe">Agent-safe (sans hide)</option>
              </select>
            </label>
            <p style={{ fontSize: 13, color: "var(--ink-soft)", lineHeight: 1.5 }}>
              Pendant qu’Agent 8 agit, le mode passe automatiquement en agent-safe pour ne
              pas masquer les éléments à cliquer. Ensuite, le mode Assist est rétabli.
            </p>
            <button type="button" className="primary-btn" onClick={() => void refreshAdaptation()}>
              Recharger le profil
            </button>
            <button type="button" className="ghost" onClick={() => setShowOnboarding(true)}>
              {onboardingDone ? "Refaire l'onboarding" : "Configurer mon profil"}
            </button>
            <button
              type="button"
              className="ghost"
              onClick={async () => {
                await tabApplyAdapt(null)
                await tabSetAdaptMode("off")
                setAdaptMode("off")
                await setAdaptationModePref("off")
              }}>
              Annuler l’adaptation page
            </button>
          </div>
        )}

        {tab === "agent" && (
          <div>
            <label style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 12 }}>
              <span style={{ fontSize: 13, fontWeight: 600 }}>Mode agent</span>
              <select
                value={agentMode}
                disabled={liveRunning}
                onChange={(e) => setAgentMode(e.target.value as AgentMode)}>
                <option value="dom">Agent (page actuelle)</option>
                <option value="live">Navigateur automatisé (bêta)</option>
              </select>
            </label>

            {agentMode === "dom" && (
              <p style={{ fontSize: 13, color: "var(--ink-soft)" }}>
                Actions dans l&apos;onglet courant (DOM) — pas de second navigateur.
              </p>
            )}

            {agentMode === "live" && liveConsent !== "granted" && (
              <div className="confirm-card live-agent-banner">
                <h3>Navigateur automatisé (bêta)</h3>
                <p>
                  Ouvre un Chrome isolé (déconnecté de vos sessions). Visible par défaut.
                  Utilise OpenRouter (google/gemini-2.5-flash). Clé OPENROUTER_API_KEY requise côté serveur.
                </p>
                <div className="confirm-actions">
                  <button type="button" className="ok" onClick={() => void grantLiveConsent()}>
                    J&apos;accepte
                  </button>
                  <button type="button" onClick={() => void denyLiveConsent()}>
                    Refuser
                  </button>
                </div>
              </div>
            )}

            {agentMode === "live" && liveConsent === "granted" && (
              <>
                {liveRunning && (
                  <div className="confirm-card live-agent-banner">
                    <h3>Navigateur automatisé actif</h3>
                    <p>Navi contrôle un navigateur séparé. Vous pouvez l&apos;arrêter à tout moment.</p>
                    <button type="button" className="primary-btn" onClick={() => void stopLive()}>
                      Arrêter
                    </button>
                  </div>
                )}
                <input
                  className="field"
                  value={liveTask}
                  onChange={(e) => setLiveTask(e.target.value)}
                  placeholder="Ex: cherche des avis sur Wikipedia…"
                  disabled={liveRunning}
                  style={{ marginBottom: 8 }}
                />
                <button
                  type="button"
                  className="primary-btn"
                  disabled={liveRunning || !liveTask.trim()}
                  onClick={() => void runLiveAgent()}>
                  {liveRunning ? "En cours…" : "Lancer"}
                </button>
              </>
            )}

            <div className="sp-thread" style={{ maxHeight: "50vh", marginTop: 12 }}>
              {(agentMode === "live" ? liveLog : agentLog).length === 0 && (
                <div className="msg bot step">Aucune étape pour l&apos;instant.</div>
              )}
              {(agentMode === "live" ? liveLog : agentLog).map((line, i) => (
                <div key={i} className="msg bot step">
                  {line}
                </div>
              ))}
            </div>
            <button
              type="button"
              className="ghost"
              onClick={() => {
                if (agentMode === "live") setLiveLog([])
                else {
                  setAgentLog([])
                  void clearAgentSession()
                }
              }}>
              Effacer le journal
            </button>
          </div>
        )}
      </div>

      {tab === "chat" && (
        <div className="sp-composer">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && sendText(input)}
            placeholder="Demande quelque chose à Navi…"
            disabled={busy}
            aria-label="Message"
          />
          <button
            type="button"
            className="icon-btn mic"
            title="Voix"
            aria-label="Voix"
            disabled={busy}
            onClick={() => setTab("voice")}>
            <MicIcon />
          </button>
          <button
            type="button"
            className={`icon-btn send${busy ? " busy" : ""}`}
            title="Envoyer"
            aria-label="Envoyer"
            disabled={busy}
            onClick={() => sendText(input)}>
            <SendIcon />
          </button>
        </div>
      )}
      {showOnboarding && (
        <ProfileOnboarding
          onClose={() => setShowOnboarding(false)}
          onComplete={() => {
            setShowOnboarding(false)
            setOnboardingDone(true)
            void refreshAdaptation()
            chrome.tabs.query({}, (tabs) => {
              for (const tab of tabs) {
                if (tab.id != null) {
                  chrome.tabs.sendMessage(
                    tab.id,
                    { action: "NAVI_ADAPTATION_REFRESH" },
                    () => void chrome.runtime.lastError
                  )
                }
              }
            })
          }}
        />
      )}
    </div>
  )
}

function MicIcon({ large }: { large?: boolean }) {
  const s = large ? 36 : 18
  return (
    <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M12 1a3 3 0 00-3 3v8a3 3 0 006 0V4a3 3 0 00-3-3z" />
      <path d="M19 10v2a7 7 0 01-14 0v-2M12 19v4M8 23h8" />
    </svg>
  )
}

function SendIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4">
      <path d="M22 2L11 13" />
      <path d="M22 2l-7 20-4-9-9-4 20-7z" />
    </svg>
  )
}

export default SidePanel
