import cssText from "data-text:~style.css"
import type { PlasmoCSConfig } from "plasmo"
import { useCallback, useEffect, useRef, useState } from "react"

import { runUserMessage, type ChatTurn } from "~lib/agentLoop"
import { fetchProfile, respondAdaptation, speakText, transcribeAudio } from "~lib/api"
import { applyPageAdaptation, executeAction, snapshotPage } from "~lib/pageBridge"
import { storage } from "~lib/storage"

export const config: PlasmoCSConfig = {
  matches: ["<all_urls>"],
  exclude_matches: ["*://chrome.google.com/*", "*://chromewebstore.google.com/*"]
}

export const getStyle = () => {
  const style = document.createElement("style")
  style.textContent = cssText + WIDGET_CSS
  return style
}

type BubbleMode = "off" | "armed" | "triggered"
type PanelMode = "collapsed" | "open" | "voice"
type StatusKind = "online" | "listening" | "thinking" | "speaking"

const STOP_PHRASE = /^(stop|arrête|arrete|merci|ça suffit|ca suffit)\b/i

function NaviWidget() {
  const [panel, setPanel] = useState<PanelMode>("collapsed")
  const [bubble, setBubble] = useState<BubbleMode>("off")
  const [turns, setTurns] = useState<ChatTurn[]>([
    {
      role: "bot",
      text: "Salut ! J’ai analysé cette page. Tu veux un résumé du chapitre ou je réponds à une question précise ?"
    }
  ])
  const [input, setInput] = useState("")
  const [busy, setBusy] = useState(false)
  const [streaming, setStreaming] = useState("")
  const [voiceStatus, setVoiceStatus] = useState("Écoute en cours…")
  const [transcript, setTranscript] = useState("")
  const [statusKind, setStatusKind] = useState<StatusKind>("online")
  const [voiceLoop, setVoiceLoop] = useState(false)
  const [proposal, setProposal] = useState<{
    profile_id: string
    reason?: string
    suggestions?: Array<{ label: string }>
    page_adaptation?: Record<string, unknown>
  } | null>(null)
  const mediaRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const threadRef = useRef<HTMLDivElement | null>(null)
  const voiceLoopRef = useRef(false)
  const emptyTurnsRef = useRef(0)
  const panelRef = useRef<PanelMode>("collapsed")
  const lastAdaptationRef = useRef<Record<string, unknown> | null>(null)

  useEffect(() => {
    voiceLoopRef.current = voiceLoop
  }, [voiceLoop])

  useEffect(() => {
    panelRef.current = panel
  }, [panel])

  useEffect(() => {
    const el = threadRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [turns, streaming, busy])

  const refreshWake = useCallback(async () => {
    const on = (await storage.get("navi_wake_on")) === true
    const mic = (await storage.get("navi_mic_granted")) === true
    setBubble(on && mic ? "armed" : "off")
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
        applyPageAdaptation(profile.adaptation)
      }
      const mode = profile.preferences?.adaptationMode || "ask"
      const pending = profile.metadata?.proposed_adaptation as
        | {
            status?: string
            profile_id?: string
            reason?: string
            suggestions?: Array<{ label: string }>
            page_adaptation?: Record<string, unknown>
          }
        | undefined
      if (mode === "ask" && pending?.status === "pending" && pending.profile_id) {
        setProposal({
          profile_id: pending.profile_id,
          reason: pending.reason,
          suggestions: pending.suggestions,
          page_adaptation: pending.page_adaptation
        })
      } else {
        setProposal(null)
      }
    } catch {
      /* not signed in */
    }
  }, [])

  useEffect(() => {
    refreshWake()
    const id = setInterval(refreshWake, 4000)
    return () => clearInterval(id)
  }, [refreshWake])

  useEffect(() => {
    void refreshAdaptation()
  }, [refreshAdaptation])

  // Re-apply adaptation after SPA remounts wipe injected styles.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const reapply = () => {
      if (lastAdaptationRef.current) applyPageAdaptation(lastAdaptationRef.current)
    }
    const onPageShow = () => reapply()
    const obs = new MutationObserver(() => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        if (!document.getElementById("navi-page-adaptation") && lastAdaptationRef.current) {
          reapply()
        }
      }, 800)
    })
    obs.observe(document.documentElement, { childList: true, subtree: true })
    window.addEventListener("pageshow", onPageShow)
    return () => {
      obs.disconnect()
      window.removeEventListener("pageshow", onPageShow)
      if (timer) clearTimeout(timer)
    }
  }, [])

  const playTts = useCallback(async (text: string) => {
    setStatusKind("speaking")
    setVoiceStatus("Navi parle…")
    const audioBuf = await speakText(text)
    if (!audioBuf) {
      setStatusKind(voiceLoopRef.current ? "listening" : "online")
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
  }, [])

  const sendText = useCallback(
    async (text: string, voice = false) => {
      const trimmed = text.trim()
      if (!trimmed || busy) return

      if (voice && STOP_PHRASE.test(trimmed)) {
        setVoiceLoop(false)
        voiceLoopRef.current = false
        setPanel("open")
        setVoiceStatus("Écoute arrêtée")
        setStatusKind("online")
        setTurns((prev) => [
          ...prev,
          { role: "user", text: trimmed },
          { role: "bot", text: "D’accord, je repasse au chat." }
        ])
        return
      }

      setBusy(true)
      setStreaming("")
      setInput("")
      setStatusKind("thinking")
      if (voice) {
        setVoiceStatus("Réfléchit…")
        // Stay in voice panel during the turn.
        setPanel("voice")
      } else {
        setPanel("open")
      }
      setTurns((prev) => [...prev, { role: "user", text: trimmed }])
      try {
        const { turns: next } = await runUserMessage(
          trimmed,
          snapshotPage(),
          async (action) => executeAction(action),
          {
            voice,
            onToken: (acc) => setStreaming(acc),
            getSnapshot: () => snapshotPage()
          }
        )
        setStreaming("")
        const bots = next.filter((t) => t.role === "bot")
        setTurns((prev) => [...prev, ...bots])
        const lastBot = [...bots].reverse()[0]
        if (voice && lastBot?.text) {
          await playTts(lastBot.text)
          if (voiceLoopRef.current && panelRef.current === "voice") {
            emptyTurnsRef.current = 0
            // Continue conversation after TTS.
            setTimeout(() => {
              if (voiceLoopRef.current) void startVoiceRef.current?.(false)
            }, 200)
          } else {
            setStatusKind("online")
          }
        } else {
          setStatusKind("online")
        }
      } catch (e) {
        setStreaming("")
        setTurns((prev) => [
          ...prev,
          { role: "bot", text: e instanceof Error ? e.message : String(e) }
        ])
        setStatusKind("online")
        if (voice && voiceLoopRef.current) {
          setTimeout(() => {
            if (voiceLoopRef.current) void startVoiceRef.current?.(false)
          }, 400)
        }
      } finally {
        setBusy(false)
      }
    },
    [busy, playTts]
  )

  const startVoiceRef = useRef<(keepLoop?: boolean) => Promise<void>>()

  const startVoice = useCallback(
    async (enterLoop = true) => {
      if (busy && mediaRef.current) return
      if (enterLoop) {
        setVoiceLoop(true)
        voiceLoopRef.current = true
        emptyTurnsRef.current = 0
      }
      setPanel("voice")
      setStatusKind("listening")
      setVoiceStatus("Écoute en cours…")
      setTranscript("")
      try {
        mediaRef.current?.stop()
      } catch {
        /* ignore */
      }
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
            emptyTurnsRef.current += 1
            if (emptyTurnsRef.current >= 2) {
              setVoiceLoop(false)
              voiceLoopRef.current = false
              setPanel("open")
              setVoiceStatus("Retour au chat")
              setStatusKind("online")
              return
            }
            setVoiceStatus("Rien entendu — réessaie…")
            if (voiceLoopRef.current) {
              setTimeout(() => void startVoiceRef.current?.(false), 500)
            }
            return
          }
          setVoiceStatus("Transcription…")
          setStatusKind("thinking")
          try {
            const text = await transcribeAudio(blob)
            setTranscript(text)
            if (text) {
              emptyTurnsRef.current = 0
              await sendText(text, true)
            } else {
              emptyTurnsRef.current += 1
              setVoiceStatus("Rien entendu")
              if (emptyTurnsRef.current >= 2) {
                setVoiceLoop(false)
                voiceLoopRef.current = false
                setPanel("open")
                setStatusKind("online")
              } else if (voiceLoopRef.current) {
                setTimeout(() => void startVoiceRef.current?.(false), 500)
              }
            }
          } catch (e) {
            setVoiceStatus(e instanceof Error ? e.message : "Erreur STT")
            setStatusKind("online")
          }
        }
        mediaRef.current = rec
        // Auto-stop after ~6s of speech capture (user can also hit Stop).
        rec.start()
        setTimeout(() => {
          if (mediaRef.current === rec && rec.state === "recording") {
            try {
              rec.stop()
            } catch {
              /* ignore */
            }
          }
        }, 6000)
      } catch {
        setVoiceStatus("Micro indisponible")
        setStatusKind("online")
      }
    },
    [busy, sendText]
  )

  startVoiceRef.current = startVoice

  function stopVoice() {
    setVoiceLoop(false)
    voiceLoopRef.current = false
    try {
      mediaRef.current?.stop()
    } catch {
      /* ignore */
    }
    mediaRef.current = null
    setPanel("open")
    setVoiceStatus("Écoute arrêtée")
    setStatusKind("online")
  }

  function toKeyboard() {
    setVoiceLoop(false)
    voiceLoopRef.current = false
    try {
      mediaRef.current?.stop()
    } catch {
      /* ignore */
    }
    mediaRef.current = null
    setPanel("open")
    setStatusKind("online")
  }

  useEffect(() => {
    let recognition: SpeechRecognition | null = null

    async function syncWakeListener() {
      const on = (await storage.get("navi_wake_on")) === true
      const mic = (await storage.get("navi_mic_granted")) === true
      setBubble(on && mic ? "armed" : "off")
      try {
        recognition?.stop()
      } catch {
        /* ignore */
      }
      recognition = null
      if (!on || !mic) return
      const w = window as unknown as {
        SpeechRecognition?: typeof SpeechRecognition
        webkitSpeechRecognition?: typeof SpeechRecognition
      }
      const SR = w.SpeechRecognition || w.webkitSpeechRecognition
      if (!SR) return
      const rec = new SR()
      recognition = rec
      rec.lang = "fr-FR"
      rec.continuous = true
      rec.interimResults = true
      rec.onresult = (event) => {
        let text = ""
        for (let i = event.resultIndex; i < event.results.length; i++) {
          text += event.results[i][0].transcript
        }
        if (/hey\s*navi|salut\s*navi|ok\s*navi/i.test(text)) {
          setBubble("triggered")
          setPanel("voice")
          setTimeout(() => setBubble("armed"), 800)
          void startVoiceRef.current?.(true)
        }
      }
      rec.onend = () => {
        if (recognition === rec) {
          try {
            rec.start()
          } catch {
            /* ignore */
          }
        }
      }
      try {
        rec.start()
      } catch {
        /* ignore */
      }
    }

    void syncWakeListener()

    const onMsg = (msg: { action?: string; enabled?: boolean }) => {
      if (msg?.action === "NAVI_TOGGLE_WIDGET") {
        setPanel((p) => (p === "collapsed" ? "open" : "collapsed"))
      }
      if (msg?.action === "NAVI_OPEN_WIDGET") {
        setPanel("open")
      }
      if (msg?.action === "NAVI_WAKE_SET") {
        void syncWakeListener()
      }
      if (msg?.action === "NAVI_ADAPTATION_REFRESH") {
        void refreshAdaptation()
      }
    }
    chrome.runtime.onMessage.addListener(onMsg)
    return () => {
      chrome.runtime.onMessage.removeListener(onMsg)
      try {
        recognition?.stop()
      } catch {
        /* ignore */
      }
    }
  }, [refreshAdaptation])

  const open = panel !== "collapsed"
  const voice = panel === "voice"
  const statusLabel =
    statusKind === "listening"
      ? "écoute…"
      : statusKind === "thinking"
        ? "réfléchit…"
        : statusKind === "speaking"
          ? "parle…"
          : busy
            ? "réfléchit…"
            : "en ligne"

  return (
    <div className={`navi-anchor ${open ? "open" : ""} ${voice ? "voice" : ""}`}>
      {proposal && (
        <div className="navi-proposal">
          <div className="navi-proposal-title">Adaptation proposée</div>
          <div className="navi-proposal-body">
            {proposal.reason ||
              proposal.suggestions?.map((s) => s.label).join(" · ") ||
              "Adapter l’affichage"}
          </div>
          <div className="navi-proposal-actions">
            <button
              type="button"
              onClick={async () => {
                await respondAdaptation(proposal.profile_id, "accepted")
                setProposal(null)
                try {
                  const profile = (await fetchProfile()) as {
                    adaptation?: Record<string, unknown>
                  }
                  const merged = {
                    ...(profile.adaptation || {}),
                    ...(proposal.page_adaptation
                      ? { page_adaptation: proposal.page_adaptation }
                      : {})
                  }
                  lastAdaptationRef.current = merged
                  applyPageAdaptation(merged)
                } catch {
                  /* ignore */
                }
              }}>
              Accepter
            </button>
            <button
              type="button"
              className="ghost"
              onClick={async () => {
                await respondAdaptation(proposal.profile_id, "refused")
                setProposal(null)
              }}>
              Non
            </button>
          </div>
        </div>
      )}

      <div className="panel">
        <div className="panel-head">
          <div className="avatar-orb" />
          <div className="titles">
            <div className="name">Navi</div>
            <div className="sub">
              <span className="d" />
              {statusLabel}
            </div>
          </div>
          <button
            type="button"
            className="head-btn"
            onClick={() => {
              stopVoice()
              setPanel("collapsed")
            }}
            title="Réduire"
            aria-label="Réduire">
            <ChevronIcon />
          </button>
        </div>

        {!voice && (
          <>
            <div className="thread" ref={threadRef}>
              {turns.map((t, i) => (
                <div key={i} className={`msg ${t.role === "user" ? "user" : "bot"}`}>
                  {t.text}
                </div>
              ))}
              {!!streaming && <div className="msg bot streaming">{streaming}</div>}
              {busy && !streaming && (
                <div className="typing" aria-hidden>
                  <span />
                  <span />
                  <span />
                </div>
              )}
            </div>
            <div className="suggestions">
              {[
                { label: "✦ Résumer la page", value: "Résume cette page" },
                {
                  label: "✦ Traduire",
                  value: "Traduis le contenu principal en français simple"
                },
                { label: "✦ Points clés", value: "Donne-moi les 3 points clés" }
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
            <div className="composer">
              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && sendText(input)}
                placeholder="Demande quelque chose à Navi…"
                disabled={busy}
              />
              <button
                type="button"
                className="icon-btn mic"
                onClick={() => startVoice(true)}
                title="Interaction vocale"
                aria-label="Voix">
                <MicIcon />
              </button>
              <button
                type="button"
                className="icon-btn send"
                onClick={() => sendText(input)}
                title="Envoyer"
                aria-label="Envoyer">
                <SendIcon />
              </button>
            </div>
          </>
        )}

        {voice && (
          <div className="voice-mode">
            <div className="orb-wrap">
              <div className="orb-wave" />
              <div className="orb-wave w2" />
              <div className="orb-wave w3" />
              <div className="orb-core" />
            </div>
            <div className="voice-status">{voiceStatus}</div>
            <div className="voice-transcript">
              {transcript ? `« ${transcript} »` : "Parlez naturellement…"}
            </div>
            <div className="voice-bars">
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <span key={i} />
              ))}
            </div>
            <div className="voice-controls">
              <button
                type="button"
                className="vbtn keyboard"
                onClick={toKeyboard}
                title="Repasser au clavier">
                <KeyboardIcon />
              </button>
              <button type="button" className="vbtn stop" onClick={stopVoice} title="Arrêter">
                <StopIcon />
              </button>
            </div>
          </div>
        )}
      </div>

      <button
        type="button"
        className={`bubble ${bubble}`}
        onClick={() => setPanel(open ? "collapsed" : "open")}
        aria-label="Ouvrir Navi">
        <span className="ring" />
        <ChatIcon />
        {(bubble === "armed" || bubble === "triggered") && <span className="status-dot" />}
      </button>
    </div>
  )
}

function ChatIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2">
      <path d="M21 11.5a8.38 8.38 0 01-.9 3.8 8.5 8.5 0 01-7.6 4.7 8.38 8.38 0 01-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 01-.9-3.8 8.5 8.5 0 014.7-7.6 8.38 8.38 0 013.8-.9h.5a8.48 8.48 0 018 8v.5z" />
    </svg>
  )
}

function MicIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M12 1a3 3 0 00-3 3v8a3 3 0 006 0V4a3 3 0 00-3-3z" />
      <path d="M19 10v2a7 7 0 01-14 0v-2M12 19v4M8 23h8" />
    </svg>
  )
}

function SendIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4">
      <path d="M22 2L11 13" />
      <path d="M22 2l-7 20-4-9-9-4 20-7z" />
    </svg>
  )
}

function ChevronIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
      <path d="M6 9l6 6 6-6" />
    </svg>
  )
}

function KeyboardIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="2" y="6" width="20" height="12" rx="2" />
      <path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M6 14h12" />
    </svg>
  )
}

function StopIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
      <rect x="6" y="6" width="12" height="12" rx="2" />
    </svg>
  )
}

const WIDGET_CSS = `
.navi-anchor {
  position: fixed; right: 26px; bottom: 26px; z-index: 2147483646;
  display: flex; flex-direction: column; align-items: flex-end;
  font-family: var(--font-body); color: var(--ink);
}
.bubble {
  width: 60px; height: 60px; border-radius: 50%; border: none; cursor: pointer;
  background:
    radial-gradient(circle at 32% 28%, rgba(255,255,255,.9), rgba(255,255,255,0) 40%),
    linear-gradient(150deg, var(--c2), var(--c3) 55%, var(--c4));
  display: flex; align-items: center; justify-content: center; position: relative;
  box-shadow:
    inset -3px -4px 8px rgba(60,30,90,.18),
    inset 2px 3px 6px rgba(255,255,255,.5),
    0 12px 26px -6px rgba(139,156,240,.55);
  transition: transform .25s cubic-bezier(.34,1.56,.64,1), box-shadow .25s, opacity .25s, width .25s, height .25s;
}
.bubble:hover { transform: translateY(-3px) scale(1.04); }
.bubble .ring {
  position: absolute; inset: -6px; border-radius: 50%;
  border: 1.5px solid rgba(185,143,232,.45); animation: pulse-ring 2.6s ease-out infinite;
  pointer-events: none;
}
.bubble.armed::before {
  content: ""; position: absolute; inset: -7px; border-radius: 50%;
  border: 1.5px solid rgba(111,227,201,.55); animation: armed-breathe 3.2s ease-in-out infinite;
}
.bubble.triggered::after {
  content: ""; position: absolute; inset: -4px; border-radius: 50%;
  border: 2px solid var(--c4); animation: trigger-ring .6s ease-out 2;
}
.bubble .status-dot {
  position: absolute; bottom: 2px; right: 2px; width: 13px; height: 13px; border-radius: 50%;
  background: var(--teal); border: 2.5px solid #fdfbff;
}
.navi-anchor.open .bubble { transform: scale(0); width: 0; height: 0; opacity: 0; margin: 0; }
.panel {
  width: 340px; max-height: 0; opacity: 0; overflow: hidden; pointer-events: none;
  background: var(--glass); backdrop-filter: blur(18px) saturate(140%);
  -webkit-backdrop-filter: blur(18px) saturate(140%);
  border-radius: 26px;
  border: 1px solid var(--glass-border); box-shadow: 0 24px 60px -12px rgba(90,70,160,.35);
  margin-bottom: 0;
  transition: max-height .38s cubic-bezier(.4,0,.2,1), opacity .28s ease,
    transform .38s cubic-bezier(.4,0,.2,1), margin-bottom .38s cubic-bezier(.4,0,.2,1);
  transform-origin: bottom right;
}
.navi-anchor:not(.open) .panel { transform: scale(.92) translateY(10px); }
.navi-anchor.open .panel {
  max-height: 490px; opacity: 1; pointer-events: auto; margin-bottom: 14px; transform: scale(1);
}
.panel-head {
  display: flex; align-items: center; gap: 10px; padding: 14px 14px 12px 16px;
  border-bottom: 1px solid rgba(185,143,232,.2); background: var(--glass-strong);
}
.avatar-orb {
  width: 32px; height: 32px; border-radius: 50%; flex-shrink: 0;
  background:
    radial-gradient(circle at 32% 28%, rgba(255,255,255,.95), rgba(255,255,255,0) 40%),
    conic-gradient(from 180deg, var(--c2), var(--c4), var(--c3), var(--c2));
  box-shadow: 0 0 0 3px var(--glass-strong), inset -2px -2px 5px rgba(60,30,90,.15);
}
.titles { flex: 1; min-width: 0; }
.titles .name { font-family: var(--font-display); font-size: 14.5px; font-weight: 600; color: var(--ink); }
.titles .sub {
  font-family: var(--font-mono); font-size: 10.5px; color: #4bb89e;
  display: flex; align-items: center; gap: 5px; margin-top: 1px;
}
.titles .sub .d { width: 5px; height: 5px; border-radius: 50%; background: var(--teal); }
.head-btn {
  width: 28px; height: 28px; border: none; border-radius: 10px; background: transparent;
  cursor: pointer; color: var(--ink-soft); display: flex; align-items: center; justify-content: center;
  transition: background .18s, color .18s;
}
.head-btn:hover { background: rgba(185,143,232,.18); color: var(--ink); }
.thread {
  padding: 16px 14px; display: flex; flex-direction: column; gap: 12px;
  max-height: 300px; overflow-y: auto;
}
.thread::-webkit-scrollbar { width: 5px; }
.thread::-webkit-scrollbar-thumb { background: rgba(185,143,232,.35); border-radius: 6px; }
.msg {
  max-width: 82%; font-size: 13px; line-height: 1.5; padding: 10px 13px; border-radius: 16px;
  animation: rise .35s cubic-bezier(.2,.8,.2,1) both;
}
.msg.bot {
  background: var(--glass-strong); color: var(--ink); border: 1px solid rgba(185,143,232,.18);
  align-self: flex-start; border-bottom-left-radius: 5px;
}
.msg.user {
  background: linear-gradient(135deg, var(--c2), var(--c3)); color: #fff;
  align-self: flex-end; border-bottom-right-radius: 5px;
  box-shadow: 0 6px 16px -4px rgba(139,156,240,.5);
}
.msg.streaming { opacity: .92; }
.typing {
  display: flex; gap: 4px; align-self: flex-start; background: var(--glass-strong);
  border: 1px solid rgba(185,143,232,.18); padding: 11px 14px; border-radius: 16px;
  border-bottom-left-radius: 5px;
}
.typing span {
  width: 6px; height: 6px; border-radius: 50%; background: var(--c3);
  animation: bounce 1.2s infinite ease-in-out;
}
.typing span:nth-child(2) { animation-delay: .15s; }
.typing span:nth-child(3) { animation-delay: .3s; }
.suggestions { display: flex; gap: 7px; flex-wrap: wrap; padding: 0 14px 12px; }
.sugg {
  font-family: var(--font-mono); font-size: 10.5px; color: #6a5aa8;
  background: rgba(185,143,232,.14); border: 1px solid rgba(185,143,232,.35);
  padding: 6px 10px; border-radius: 999px; cursor: pointer;
  transition: background .18s ease, transform .18s ease;
}
.sugg:hover:not(:disabled) { background: rgba(185,143,232,.26); transform: translateY(-1px); }
.sugg:disabled { opacity: .5; cursor: default; }
.composer {
  display: flex; align-items: center; gap: 8px; padding: 10px 12px;
  border-top: 1px solid rgba(185,143,232,.2); background: var(--glass-strong);
}
.composer input {
  flex: 1; background: #fff; border: 1px solid rgba(185,143,232,.3);
  border-radius: 13px; padding: 10px 12px; font-size: 13px; color: var(--ink);
  font-family: var(--font-body); outline: none; transition: border-color .18s ease;
}
.composer input::placeholder { color: #b3a7cf; }
.composer input:focus { border-color: var(--c3); }
.icon-btn {
  width: 36px; height: 36px; border-radius: 12px; border: none; cursor: pointer;
  display: flex; align-items: center; justify-content: center; flex-shrink: 0;
  transition: transform .18s cubic-bezier(.34,1.56,.64,1), background .18s, box-shadow .2s;
}
.icon-btn.mic { background: #fff; border: 1px solid rgba(185,143,232,.3); color: #8478a8; }
.icon-btn.mic:hover { color: var(--c4); border-color: var(--c4); transform: scale(1.06); }
.icon-btn.send {
  background: linear-gradient(135deg, var(--c2), var(--c3)); color: #fff;
  box-shadow: 0 6px 16px -4px rgba(139,156,240,.6);
}
.icon-btn.send:hover { transform: scale(1.06) translateX(1px); }
.voice-mode {
  display: none; flex-direction: column; align-items: center;
  padding: 32px 20px 26px; position: relative;
}
.navi-anchor.voice .voice-mode { display: flex; }
.navi-anchor.voice .thread, .navi-anchor.voice .suggestions, .navi-anchor.voice .composer { display: none; }
.orb-wrap {
  position: relative; width: 120px; height: 120px;
  display: flex; align-items: center; justify-content: center; margin-bottom: 20px;
}
.orb-wave {
  position: absolute; inset: 0; border-radius: 50%;
  border: 1.5px solid rgba(243,166,207,.5); animation: orb-expand 2.2s ease-out infinite;
}
.orb-wave.w2 { animation-delay: .7s; }
.orb-wave.w3 { animation-delay: 1.4s; }
.orb-core {
  width: 76px; height: 76px; border-radius: 50%;
  background:
    radial-gradient(circle at 32% 28%, rgba(255,255,255,.95), rgba(255,255,255,0) 40%),
    linear-gradient(150deg, var(--c2), var(--c3) 55%, var(--c4));
  box-shadow:
    inset -3px -4px 8px rgba(60,30,90,.18),
    inset 2px 3px 6px rgba(255,255,255,.5),
    0 0 40px -4px rgba(243,166,207,.6);
  animation: orb-breathe 2.4s ease-in-out infinite;
  position: relative; z-index: 2;
}
.voice-status {
  font-family: var(--font-mono); font-size: 12px; color: #a4589a;
  letter-spacing: .04em; margin-bottom: 4px;
}
.voice-transcript {
  font-size: 13.5px; color: var(--ink-soft); text-align: center; max-width: 250px;
  line-height: 1.5; margin-bottom: 22px; min-height: 38px;
}
.voice-bars { display: flex; align-items: flex-end; gap: 3px; height: 22px; margin-bottom: 20px; }
.voice-bars span { width: 3px; border-radius: 2px; background: var(--c4); animation: bars 1s ease-in-out infinite; }
.voice-bars span:nth-child(1) { height: 8px; animation-delay: 0s; }
.voice-bars span:nth-child(2) { height: 16px; animation-delay: .1s; }
.voice-bars span:nth-child(3) { height: 22px; animation-delay: .2s; }
.voice-bars span:nth-child(4) { height: 12px; animation-delay: .3s; }
.voice-bars span:nth-child(5) { height: 18px; animation-delay: .4s; }
.voice-bars span:nth-child(6) { height: 9px; animation-delay: .5s; }
.voice-controls { display: flex; gap: 12px; }
.vbtn {
  width: 44px; height: 44px; border-radius: 50%; border: none; cursor: pointer;
  display: flex; align-items: center; justify-content: center;
  transition: transform .18s cubic-bezier(.34,1.56,.64,1);
}
.vbtn:hover { transform: scale(1.08); }
.vbtn.keyboard { background: #fff; border: 1px solid rgba(185,143,232,.3); color: #8478a8; }
.vbtn.stop {
  background: linear-gradient(135deg, var(--c3), var(--c4)); color: #fff;
  box-shadow: 0 8px 18px -4px rgba(243,166,207,.55);
}
.navi-proposal {
  width: 320px; margin-bottom: 12px; padding: 14px 16px; border-radius: 18px; font-size: 13px;
  background: var(--glass); backdrop-filter: blur(16px);
  border: 1px solid var(--glass-border); box-shadow: 0 16px 40px -12px rgba(90,70,160,.3);
  color: var(--ink);
}
.navi-proposal-title {
  font-family: var(--font-display); font-weight: 600; margin-bottom: 6px; font-size: 13.5px;
}
.navi-proposal-body { color: var(--ink-soft); margin-bottom: 12px; line-height: 1.45; }
.navi-proposal-actions { display: flex; gap: 8px; }
.navi-proposal-actions button {
  flex: 1; border: none; border-radius: 999px; padding: 9px 10px; cursor: pointer;
  font-family: var(--font-mono); font-size: 11px; font-weight: 600;
  background: linear-gradient(135deg, var(--c2), var(--c3)); color: #fff;
  box-shadow: 0 6px 14px -4px rgba(139,156,240,.5);
}
.navi-proposal-actions button.ghost {
  background: #fff; color: var(--ink-soft); border: 1px solid rgba(185,143,232,.35);
  box-shadow: none;
}
@keyframes armed-breathe { 0%,100%{ transform: scale(.92); opacity: .35;} 50%{ transform: scale(1.08); opacity: .9;} }
@keyframes trigger-ring { 0%{ transform: scale(.8); opacity: 1;} 100%{ transform: scale(1.6); opacity: 0;} }
@keyframes pulse-ring { 0%{ transform: scale(.85); opacity: .7;} 70%{ transform: scale(1.25); opacity: 0;} 100%{ opacity: 0;} }
@keyframes bounce { 0%,60%,100%{ transform: translateY(0); opacity: .5;} 30%{ transform: translateY(-4px); opacity: 1;} }
@keyframes orb-expand { 0%{ transform: scale(.6); opacity: .8;} 100%{ transform: scale(1.5); opacity: 0;} }
@keyframes orb-breathe { 0%,100%{ transform: scale(1);} 50%{ transform: scale(1.08);} }
@keyframes bars { 0%,100%{ transform: scaleY(.4);} 50%{ transform: scaleY(1);} }
@keyframes rise { from{ opacity: 0; transform: translateY(8px);} to{ opacity: 1; transform: none;} }
@media (max-width: 720px) {
  .panel { width: 88vw; max-width: 340px; }
  .navi-proposal { width: 88vw; max-width: 320px; }
}
`

export default NaviWidget
