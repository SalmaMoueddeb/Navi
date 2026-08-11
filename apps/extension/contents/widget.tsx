import type { PlasmoCSConfig } from "plasmo"
import { useCallback, useEffect, useRef, useState } from "react"
import aiActBadge from "url:~assets/ai-act-badge.png"

import { runUserMessage, type ChatTurn } from "~lib/agentLoop"
import { fetchProfile, respondAdaptation, speakText, transcribeAudio } from "~lib/api"
import {
  accessibilityIntentFromMessage,
  applyPageAdaptation,
  clearPageAdaptation,
  executeAction,
  getHiddenSelectors,
  highlightRef,
  pageExtract,
  setAdaptationMode,
  snapshotPage,
  type AdaptationMode
} from "~lib/pageBridge"
import { buildSelfAdaptCss } from "~lib/selfAdapt"
import { guessSiteUrlFromMessage } from "~lib/tabBridge"
import {
  clearManualAdaptation,
  getManualAdaptation,
  isMicGranted,
  MANUAL_ADAPTATION_KEY,
  storage
} from "~lib/storage"

export const config: PlasmoCSConfig = {
  matches: ["<all_urls>"],
  exclude_matches: ["*://chrome.google.com/*", "*://chromewebstore.google.com/*"]
}

export const getStyle = () => {
  const style = document.createElement("style")
  // Shadow DOM: no style.css @imports (breaks Plasmo data-text: build). WIDGET_CSS is self-contained.
  style.textContent = WIDGET_CSS
  return style
}

type BubbleMode = "off" | "armed" | "triggered"
type PanelMode = "collapsed" | "open" | "voice"
type StatusKind = "online" | "listening" | "thinking" | "speaking" | "acting"

const INITIAL_GREETING: ChatTurn = {
  role: "bot",
  text: "Salut ! J’ai analysé cette page. Tu veux un résumé ou je t’aide à chercher quelque chose ?"
}

const STOP_PHRASE = /^(stop|arrête|arrete|merci|ça suffit|ca suffit)\b/i
const MAX_TURNS = 40

function NaviWidget() {
  const [panel, setPanel] = useState<PanelMode>("collapsed")
  const [bubble, setBubble] = useState<BubbleMode>("off")
  const [turns, setTurns] = useState<ChatTurn[]>([INITIAL_GREETING])
  const [input, setInput] = useState("")
  const [busy, setBusy] = useState(false)
  const [streaming, setStreaming] = useState("")
  const [voiceStatus, setVoiceStatus] = useState("Écoute en cours…")
  const [transcript, setTranscript] = useState("")
  const [statusKind, setStatusKind] = useState<StatusKind>("online")
  const [voiceLoop, setVoiceLoop] = useState(false)
  const [showAdapt, setShowAdapt] = useState(false)
  const [manualAdaptation, setManualAdaptation] = useState<Record<string, unknown>>({})
  // Mirrors lastAdaptationRef as state — the Adapt panel needs to re-render
  // when the profile's own adaptation changes, and a ref update alone
  // wouldn't trigger that.
  const [serverAdaptation, setServerAdaptation] = useState<Record<string, unknown>>({})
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
  const stopRequestedRef = useRef(false)
  const abortControllerRef = useRef<AbortController | null>(null)
  const wakeRecognitionRef = useRef<SpeechRecognition | null>(null)
  const wakePausedRef = useRef(false)
  const wakeBlockedRef = useRef(false)
  const [wakeIssue, setWakeIssue] = useState<string | null>(null)
  // Server-proposed adaptation (from the profile) and the user's own manual
  // toggles in this panel are kept separate and merged on every apply — a
  // manual choice always wins on an overlapping key, and neither overwrites
  // the other when only one of them changes.
  const lastAdaptationRef = useRef<Record<string, unknown> | null>(null)
  const manualAdaptationRef = useRef<Record<string, unknown>>({})
  const turnsRef = useRef<ChatTurn[]>(turns)
  const startVoiceRef = useRef<(keepLoop?: boolean) => Promise<void>>()

  const applyCombinedAdaptation = useCallback(() => {
    const combined = { ...(lastAdaptationRef.current || {}), ...manualAdaptationRef.current }
    applyPageAdaptation(combined)
  }, [])

  useEffect(() => {
    voiceLoopRef.current = voiceLoop
  }, [voiceLoop])
  useEffect(() => {
    panelRef.current = panel
  }, [panel])
  useEffect(() => {
    turnsRef.current = turns
  }, [turns])
  useEffect(() => {
    const el = threadRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [turns, streaming, busy])

  const refreshWake = useCallback(async () => {
    const on = (await storage.get("navi_wake_on")) === true
    setBubble(on && (await isMicGranted()) ? "armed" : "off")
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
        setServerAdaptation(profile.adaptation)
        applyCombinedAdaptation()
      }
      const mode = profile.preferences?.adaptationMode || "ask"
      const pendingAd = profile.metadata?.proposed_adaptation as
        | {
            status?: string
            profile_id?: string
            reason?: string
            suggestions?: Array<{ label: string }>
            page_adaptation?: Record<string, unknown>
          }
        | undefined
      if (mode === "ask" && pendingAd?.status === "pending" && pendingAd.profile_id) {
        setProposal({
          profile_id: pendingAd.profile_id,
          reason: pendingAd.reason,
          suggestions: pendingAd.suggestions,
          page_adaptation: pendingAd.page_adaptation
        })
      } else {
        setProposal(null)
      }
    } catch {
      /* not signed in */
    }
  }, [applyCombinedAdaptation])

  useEffect(() => {
    void refreshWake()
    const id = setInterval(refreshWake, 4000)
    return () => clearInterval(id)
  }, [refreshWake])

  useEffect(() => {
    void refreshAdaptation()
  }, [refreshAdaptation])

  // Manual toggles persist across pages AND across surfaces — the popup
  // writes the same storage key (see lib/storage.ts), so a change made there
  // must apply here live, not just on the next page load.
  useEffect(() => {
    ;(async () => {
      const saved = await getManualAdaptation()
      manualAdaptationRef.current = saved
      setManualAdaptation(saved)
      applyCombinedAdaptation()
    })()

    const onStorageChange = (
      changes: Record<string, chrome.storage.StorageChange>,
      area: string
    ) => {
      if (area !== "local" || !changes[MANUAL_ADAPTATION_KEY]) return
      const next = (changes[MANUAL_ADAPTATION_KEY].newValue as Record<string, unknown>) || {}
      manualAdaptationRef.current = next
      setManualAdaptation(next)
      applyCombinedAdaptation()
    }
    chrome.storage.onChanged.addListener(onStorageChange)
    return () => chrome.storage.onChanged.removeListener(onStorageChange)
  }, [applyCombinedAdaptation])

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const reapply = () => {
      if (lastAdaptationRef.current || Object.keys(manualAdaptationRef.current).length) {
        applyCombinedAdaptation()
      }
    }
    const obs = new MutationObserver(() => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        if (!document.getElementById("navi-page-adaptation")) reapply()
      }, 800)
    })
    obs.observe(document.documentElement, { childList: true, subtree: true })
    window.addEventListener("pageshow", reapply)
    return () => {
      obs.disconnect()
      window.removeEventListener("pageshow", reapply)
      if (timer) clearTimeout(timer)
    }
  }, [])

  // DOM bridge for sidepanel / background
  useEffect(() => {
    const onMsg = (
      msg: {
        action?: string
        payload?: Record<string, unknown>
        ref?: string
        mode?: AdaptationMode
        adaptation?: Record<string, unknown> | null
      },
      _s: chrome.runtime.MessageSender,
      sendResponse: (r: unknown) => void
    ) => {
      void (async () => {
        try {
          switch (msg?.action) {
            case "NAVI_SNAPSHOT":
              sendResponse({ ok: true, data: snapshotPage() })
              return
            case "NAVI_EXECUTE":
              sendResponse({ ok: true, data: await executeAction(msg.payload || {}) })
              return
            case "NAVI_HIGHLIGHT":
              highlightRef(msg.ref)
              sendResponse({ ok: true })
              return
            case "NAVI_ADAPT_SET_MODE":
              if (msg.mode) setAdaptationMode(msg.mode)
              sendResponse({ ok: true })
              return
            case "NAVI_ADAPT_APPLY":
              if (msg.adaptation) applyPageAdaptation(msg.adaptation)
              else clearPageAdaptation()
              sendResponse({ ok: true })
              return
            case "NAVI_ADAPT_CLEAR":
              clearPageAdaptation()
              sendResponse({ ok: true })
              return
            case "NAVI_GET_HIDDEN":
              sendResponse({ ok: true, data: getHiddenSelectors() })
              return
            case "NAVI_PAGE_EXTRACT":
              sendResponse({ ok: true, data: pageExtract() })
              return
            case "NAVI_TOGGLE_WIDGET":
              setPanel((p) => (p === "collapsed" ? "open" : "collapsed"))
              sendResponse({ ok: true })
              return
            case "NAVI_OPEN_WIDGET":
              setPanel("open")
              sendResponse({ ok: true })
              return
            case "NAVI_WAKE_SET":
              void refreshWake()
              sendResponse({ ok: true })
              return
            case "NAVI_ADAPTATION_REFRESH":
              void refreshAdaptation()
              sendResponse({ ok: true })
              return
            default:
              sendResponse({ ok: false, error: "unknown" })
          }
        } catch (e) {
          sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e) })
        }
      })()
      return true
    }
    chrome.runtime.onMessage.addListener(onMsg)
    return () => chrome.runtime.onMessage.removeListener(onMsg)
  }, [refreshAdaptation, refreshWake])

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

  const appendBots = useCallback((bots: ChatTurn[]) => {
    setTurns((prev) => {
      const merged = [...prev, ...bots]
      return merged.length > MAX_TURNS ? merged.slice(-MAX_TURNS) : merged
    })
  }, [])

  const clearHistory = useCallback(() => {
    setTurns([INITIAL_GREETING])
  }, [])

  const stopGenerating = useCallback(() => {
    stopRequestedRef.current = true
    abortControllerRef.current?.abort()
  }, [])

  const setManualAdapt = useCallback(
    (patch: Record<string, unknown>) => {
      const next = { ...manualAdaptationRef.current, ...patch }
      manualAdaptationRef.current = next
      setManualAdaptation(next)
      applyCombinedAdaptation()
      // Full value, not the patch — avoids a second read-merge race in
      // persistManualAdaptation against the in-memory `next` just computed.
      void storage.set(MANUAL_ADAPTATION_KEY, next)
    },
    [applyCombinedAdaptation]
  )

  const toggleManualAdapt = useCallback(
    (key: string, currentlyOn: boolean) => {
      // Flips the EFFECTIVE (server + manual) state, not just the manual
      // override — otherwise a toggle already on via the profile's own
      // adaptation would visibly do nothing on the first click.
      setManualAdapt({ [key]: !currentlyOn })
    },
    [setManualAdapt]
  )

  const setFontScale = useCallback(
    (scale: number | undefined) => {
      setManualAdapt({ fontScale: scale })
    },
    [setManualAdapt]
  )

  const setContrastTheme = useCallback(
    (theme: "bw" | "yellow" | undefined) => {
      setManualAdapt({ contrastTheme: theme })
    },
    [setManualAdapt]
  )

  const resetManualAdapt = useCallback(() => {
    manualAdaptationRef.current = {}
    setManualAdaptation({})
    if (lastAdaptationRef.current) applyPageAdaptation(lastAdaptationRef.current)
    else clearPageAdaptation()
    void clearManualAdaptation()
  }, [])

  async function maybeNavigateForSite(message: string) {
    const dest = guessSiteUrlFromMessage(message)
    if (!dest) return
    try {
      const host = new URL(dest).hostname.replace(/^www\./, "")
      if (location.hostname.replace(/^www\./, "").includes(host.split(".")[0] || host)) return
    } catch {
      /* ignore */
    }
    appendBots([{ role: "bot", text: `J’ouvre ${dest}…`, kind: "step" }])
    location.href = dest
  }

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

      const a11yIntent = accessibilityIntentFromMessage(trimmed)
      if (a11yIntent && !voice) {
        setInput("")
        if (a11yIntent === "reset") {
          clearPageAdaptation()
          lastAdaptationRef.current = null
        } else {
          const merged = { ...(lastAdaptationRef.current || {}), ...a11yIntent }
          lastAdaptationRef.current = merged
          applyPageAdaptation(merged)
        }
        setTurns((prev) => [
          ...prev,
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
      setPanel(voice ? "voice" : "open")
      setTurns((prev) => [...prev, { role: "user", text: trimmed }])

      stopRequestedRef.current = false
      const controller = new AbortController()
      abortControllerRef.current = controller

      // Agent-safe mode (elements hidden by adaptation stay reachable to the
      // agent) turns on only once the loop actually acts on the page — not
      // pre-emptively for every message, which would flicker hidden elements
      // back into view for a plain chat reply that never touches the DOM.
      let actedOnPage = false
      const executeWithAdaptation = async (action: Record<string, unknown>) => {
        if (!actedOnPage) {
          actedOnPage = true
          setStatusKind("acting")
          setAdaptationMode("agent_safe")
        }
        return executeAction(action)
      }

      try {
        await maybeNavigateForSite(trimmed)
        const { turns: next } = await runUserMessage(
          trimmed,
          snapshotPage(),
          executeWithAdaptation,
          {
            voice,
            onToken: (acc) => setStreaming(acc),
            getSnapshot: () => snapshotPage(),
            conversationHistory: turnsRef.current,
            adaptationActive: true,
            hiddenSelectors: getHiddenSelectors(),
            shouldStop: () => stopRequestedRef.current,
            signal: controller.signal
          }
        )
        setStreaming("")
        appendBots(next.filter((t) => t.role === "bot"))

        const lastBot = [...next].reverse().find((t) => t.role === "bot" && t.kind !== "step")
        if (voice && lastBot?.text) {
          await playTts(lastBot.text)
          if (voiceLoopRef.current && panelRef.current === "voice") {
            emptyTurnsRef.current = 0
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
        const stopped = e instanceof DOMException && e.name === "AbortError"
        appendBots([
          { role: "bot", text: stopped ? "Arrêté." : e instanceof Error ? e.message : String(e) }
        ])
        setStatusKind("online")
        if (!stopped && voice && voiceLoopRef.current) {
          setTimeout(() => {
            if (voiceLoopRef.current) void startVoiceRef.current?.(false)
          }, 400)
        }
      } finally {
        abortControllerRef.current = null
        if (actedOnPage) {
          setAdaptationMode("assist")
          if (lastAdaptationRef.current) applyPageAdaptation(lastAdaptationRef.current)
        }
        setBusy(false)
      }
    },
    [appendBots, busy, playTts]
  )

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
    stopVoice()
  }

  useEffect(() => {
    let recognition: SpeechRecognition | null = null
    async function syncWakeListener() {
      const on = (await storage.get("navi_wake_on")) === true
      const granted = await isMicGranted()
      setBubble(on && granted ? "armed" : "off")
      try {
        recognition?.stop()
      } catch {
        /* ignore */
      }
      recognition = null
      wakeRecognitionRef.current = null
      wakeBlockedRef.current = false
      setWakeIssue(null)
      if (!on || !granted) return
      const w = window as unknown as {
        SpeechRecognition?: typeof SpeechRecognition
        webkitSpeechRecognition?: typeof SpeechRecognition
      }
      const SR = w.SpeechRecognition || w.webkitSpeechRecognition
      if (!SR) return
      const rec = new SR()
      recognition = rec
      wakeRecognitionRef.current = rec
      rec.lang = "fr-FR"
      rec.continuous = true
      rec.interimResults = true
      rec.onresult = (event) => {
        let text = ""
        for (let i = event.resultIndex; i < event.results.length; i++) {
          text += event.results[i][0].transcript
        }
        // \bnavi\b alone (not just "hey navi") so a bare "Navi" — as asked for,
        // mirroring how mobile assistants react to their name alone — also
        // triggers. \b keeps it from matching inside "navigateur"/"navigation".
        if (/\bnavi\b/i.test(text)) {
          setBubble("triggered")
          setPanel("voice")
          setTimeout(() => setBubble("armed"), 800)
          void startVoiceRef.current?.(true)
        }
      }
      // Mic permission is per-page-origin, separate from the extension's own
      // popup — granting it once in the popup does NOT grant it on every
      // website. The browser prompts for it here, on the site itself, the
      // first time this runs on that origin. If it's denied (or there's no
      // mic at all), stop retrying and say why instead of failing silently
      // forever — previously these errors were swallowed with no feedback,
      // which is indistinguishable from "the wake word feature is broken."
      rec.onerror = (event) => {
        const err = event.error
        if (err === "not-allowed" || err === "service-not-allowed") {
          wakeBlockedRef.current = true
          setBubble("off")
          setWakeIssue(
            "Micro refusé pour ce site — autorisez-le (icône micro dans la barre d’adresse) pour que « Navi » fonctionne ici."
          )
        } else if (err === "audio-capture") {
          wakeBlockedRef.current = true
          setBubble("off")
          setWakeIssue("Aucun micro détecté.")
        }
        // "no-speech" / "aborted" / "network" are expected noise in continuous
        // mode (silence, pause/resume, brief connectivity blips) — onend's
        // auto-restart already handles recovering from those.
      }
      // Auto-restart keeps continuous wake listening alive across the browser's
      // periodic session timeouts — EXCEPT while `wakePausedRef` is set, which
      // means a wake word just fired and voice capture (a separate mic stream,
      // via startVoice's own getUserMedia) is now in progress. Without this
      // gate, this recognizer kept listening throughout that capture and could
      // hear the tail of the user's own utterance, re-match the wake phrase,
      // and re-trigger startVoice on top of the recording already underway.
      // Also stops for good once `wakeBlockedRef` is set (permission denied /
      // no mic) — restarting a recognizer that will just fail again the same
      // way spins forever and can retrigger the permission prompt repeatedly.
      rec.onend = () => {
        if (recognition === rec && !wakePausedRef.current && !wakeBlockedRef.current) {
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

    // Turning the wake toggle on/off happens in the popup, a separate
    // extension context — this effect only ran once at content-script
    // mount, so a toggle flipped afterwards never (re)built the recognizer:
    // the bubble icon updated (via the NAVI_WAKE_SET message → refreshWake)
    // but no SpeechRecognition instance actually existed. storage.onChanged
    // fires in every context, so re-sync here whenever the flag changes.
    const onStorageChange = (
      changes: Record<string, chrome.storage.StorageChange>,
      area: string
    ) => {
      if (area === "local" && changes["navi_wake_on"]) void syncWakeListener()
    }
    chrome.storage.onChanged.addListener(onStorageChange)

    return () => {
      chrome.storage.onChanged.removeListener(onStorageChange)
      try {
        recognition?.stop()
      } catch {
        /* ignore */
      }
      wakeRecognitionRef.current = null
    }
  }, [])

  // Pauses wake-word listening for the duration of an active voice capture
  // (see the comment on rec.onend above) and resumes it once the hands-free
  // session ends, whichever way it ends — silence timeout, STOP_PHRASE, or
  // the user pressing Stop. Driven by `voiceLoop` state rather than threaded
  // through every one of those exit paths individually.
  useEffect(() => {
    if (voiceLoop) {
      wakePausedRef.current = true
      try {
        wakeRecognitionRef.current?.stop()
      } catch {
        /* ignore */
      }
    } else {
      wakePausedRef.current = false
      try {
        wakeRecognitionRef.current?.start()
      } catch {
        /* already running, or no recognizer active — both fine */
      }
    }
  }, [voiceLoop])

  const open = panel !== "collapsed"
  const voice = panel === "voice"
  const displayAdaptation = { ...serverAdaptation, ...manualAdaptation }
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
    <div className={`navi-anchor ${open ? "open" : ""} ${voice ? "voice" : ""}`}>
      <style>{buildSelfAdaptCss(".navi-anchor", displayAdaptation)}</style>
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
                  setServerAdaptation(merged)
                  applyCombinedAdaptation()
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
          <span
            className="ai-badge"
            title="Vous interagissez avec un système d'intelligence artificielle — les réponses sont générées automatiquement.">
            <img src={aiActBadge} alt="" aria-hidden="true" />
            IA
            <span className="sr-only">
              {" "}
              — vous interagissez avec un système d'intelligence artificielle, les réponses sont
              générées automatiquement.
            </span>
          </span>
          {!voice && (
            <button
              type="button"
              className={`head-btn ${showAdapt ? "active" : ""}`}
              onClick={() => setShowAdapt((v) => !v)}
              title="Adapter l’affichage"
              aria-label="Adapter l’affichage"
              aria-pressed={showAdapt}>
              <SlidersIcon />
            </button>
          )}
          {!voice && !showAdapt && turns.length > 1 && (
            <button
              type="button"
              className="head-btn"
              onClick={clearHistory}
              title="Effacer l’historique"
              aria-label="Effacer l’historique">
              <TrashIcon />
            </button>
          )}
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

        {!voice && showAdapt && (
          <div className="adapt-panel">
            <div className="adapt-section">
              <div className="adapt-label">Taille du texte</div>
              <div className="adapt-row">
                <button
                  type="button"
                  className={`adapt-btn ${displayAdaptation.fontScale === 0.85 ? "on" : ""}`}
                  onClick={() => setFontScale(0.85)}>
                  A-
                </button>
                <button
                  type="button"
                  className={`adapt-btn ${!displayAdaptation.fontScale ? "on" : ""}`}
                  onClick={() => setFontScale(undefined)}>
                  A
                </button>
                <button
                  type="button"
                  className={`adapt-btn ${displayAdaptation.fontScale === 1.25 ? "on" : ""}`}
                  onClick={() => setFontScale(1.25)}>
                  A+
                </button>
                <button
                  type="button"
                  className={`adapt-btn ${displayAdaptation.fontScale === 1.5 ? "on" : ""}`}
                  onClick={() => setFontScale(1.5)}>
                  A++
                </button>
              </div>
            </div>

            <div className="adapt-section">
              <div className="adapt-label">Couleurs</div>
              <div className="adapt-row">
                <button
                  type="button"
                  className={`adapt-btn ${!displayAdaptation.contrastTheme ? "on" : ""}`}
                  onClick={() => setContrastTheme(undefined)}>
                  Normal
                </button>
                <button
                  type="button"
                  className={`adapt-btn ${displayAdaptation.contrastTheme === "bw" ? "on" : ""}`}
                  onClick={() => setContrastTheme("bw")}>
                  Noir/blanc
                </button>
                <button
                  type="button"
                  className={`adapt-btn ${displayAdaptation.contrastTheme === "yellow" ? "on" : ""}`}
                  onClick={() => setContrastTheme("yellow")}>
                  Jaune/noir
                </button>
              </div>
            </div>

            <label className="adapt-toggle">
              <input
                type="checkbox"
                checked={!!displayAdaptation.dyslexiaFont}
                onChange={() => toggleManualAdapt("dyslexiaFont", !!displayAdaptation.dyslexiaFont)}
              />
              Police lecture facile (dyslexie)
            </label>
            <label className="adapt-toggle">
              <input
                type="checkbox"
                checked={!!displayAdaptation.bigTargets}
                onChange={() => toggleManualAdapt("bigTargets", !!displayAdaptation.bigTargets)}
              />
              Boutons et liens plus grands
            </label>
            <label className="adapt-toggle">
              <input
                type="checkbox"
                checked={!!displayAdaptation.reduceMotion}
                onChange={() => toggleManualAdapt("reduceMotion", !!displayAdaptation.reduceMotion)}
              />
              Désactiver animations et transitions
            </label>
            <label className="adapt-toggle">
              <input
                type="checkbox"
                checked={!!displayAdaptation.hideImages}
                onChange={() => toggleManualAdapt("hideImages", !!displayAdaptation.hideImages)}
              />
              Masquer les images
            </label>

            <div className="adapt-actions">
              <button type="button" className="ghost" onClick={resetManualAdapt}>
                Réinitialiser
              </button>
            </div>
            <div className="adapt-hint">
              La configuration complète du profil se fait depuis le popup Navi (icône dans la barre d’outils).
            </div>
          </div>
        )}

        {!voice && !showAdapt && (
          <>
            <div
              className="thread"
              ref={threadRef}
              role="log"
              aria-live="polite"
              aria-relevant="additions"
              aria-label="Conversation avec Navi">
              {turns.map((t, i) => (
                <div
                  key={i}
                  className={`msg ${t.role === "user" ? "user" : "bot"} ${
                    t.kind === "step" ? "step" : ""
                  }`}>
                  {t.text}
                </div>
              ))}
              {/* Not announced live — only the finished message pushed into `turns`
                  above is, so a screen reader hears one complete sentence instead
                  of a token-by-token stream. */}
              {!!streaming && (
                <div className="msg bot streaming" aria-hidden="true">
                  {streaming}
                </div>
              )}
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
              {busy ? (
                <button
                  type="button"
                  className="icon-btn send stop"
                  onClick={stopGenerating}
                  title="Arrêter"
                  aria-label="Arrêter la réponse">
                  <StopIcon />
                </button>
              ) : (
                <button
                  type="button"
                  className="icon-btn send"
                  onClick={() => sendText(input)}
                  title="Envoyer"
                  aria-label="Envoyer">
                  <SendIcon />
                </button>
              )}
            </div>
            <div className="ai-disclaimer">Navi peut faire des erreurs. Contenu généré par une IA.</div>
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
              <button type="button" className="vbtn keyboard" onClick={toKeyboard} title="Clavier">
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
        title={wakeIssue || undefined}
        aria-label={wakeIssue ? `Ouvrir Navi — ${wakeIssue}` : "Ouvrir Navi"}>
        <span className="ring" />
        <ChatIcon />
        {(bubble === "armed" || bubble === "triggered") && <span className="status-dot" />}
      </button>
    </div>
  )
}

function ChatIcon() {
  return (
    <svg width="27" height="27" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2">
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
function TrashIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 6h18M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2m3 0-1 14a2 2 0 01-2 2H7a2 2 0 01-2-2L4 6h16z" />
    </svg>
  )
}
function SlidersIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6" />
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
:host {
  --c1: #cfe8ff;
  --c2: #8b9cf0;
  --c3: #b98fe8;
  --c4: #f3a6cf;
  --ink: #0F172A;
  --ink-soft: #334155;
  --teal-deep: #2f9a84;
  --font-display: "Space Grotesk", "Segoe UI", system-ui, sans-serif;
  --font-body: "Atkinson Hyperlegible", "Inter", "Segoe UI", system-ui, sans-serif;
  --font-mono: "JetBrains Mono", "Consolas", "Courier New", monospace;
}
.navi-anchor {
  position: fixed; right: 26px; bottom: 26px; z-index: 2147483646;
  display: flex; flex-direction: column; align-items: flex-end;
  font-family: "Atkinson Hyperlegible", "Inter", "Segoe UI", system-ui, sans-serif;
  color: #0F172A;
}
.bubble {
  width: 64px; height: 64px; border-radius: 50%; border: none; cursor: pointer;
  background:
    radial-gradient(circle at 32% 28%, rgba(255,255,255,.9), rgba(255,255,255,0) 40%),
    linear-gradient(150deg, #8b9cf0, #b98fe8 55%, #f3a6cf);
  box-shadow:
    inset -3px -4px 8px rgba(60,30,90,.18),
    inset 2px 3px 6px rgba(255,255,255,.5),
    0 12px 26px -6px rgba(139,156,240,.55);
  display: flex; align-items: center; justify-content: center; position: relative;
  transition: transform .2s ease;
}
.bubble:hover { transform: translateY(-2px); }
.bubble .ring {
  position: absolute; inset: -4px; border-radius: 50%;
  border: 1.5px solid rgba(185,143,232,.45); animation: pulse-ring 2.6s ease-out infinite;
  pointer-events: none;
}
.bubble.armed .ring {
  border: 1.5px solid rgba(111,227,201,.55); animation: armed-breathe 3.2s ease-in-out infinite;
}
.bubble .status-dot {
  position: absolute; top: 6px; right: 6px; width: 10px; height: 10px; border-radius: 50%;
  background: #2f9a84; border: 2px solid #fff;
}
@keyframes pulse-ring {
  0% { transform: scale(.92); opacity: .7; }
  100% { transform: scale(1.25); opacity: 0; }
}
@keyframes armed-breathe {
  0%, 100% { transform: scale(1); opacity: .55; }
  50% { transform: scale(1.08); opacity: .9; }
}
.panel {
  display: none; width: 420px; max-height: min(700px, 82vh);
  background: rgba(255, 255, 255, 0.98);
  border-radius: 22px; margin-bottom: 14px;
  border: 1px solid #e2e8f0; box-shadow: 0 18px 40px -12px rgba(90,70,160,.28);
  overflow: hidden; flex-direction: column;
}
.navi-anchor.open .panel { display: flex; }
.panel-head {
  display: flex; align-items: center; gap: 10px; padding: 14px 14px 12px;
  border-bottom: 1px solid #e2e8f0; background: rgba(250, 247, 252, 0.95);
}
.avatar-orb {
  width: 34px; height: 34px; border-radius: 50%;
  background:
    radial-gradient(circle at 32% 28%, rgba(255,255,255,.95), rgba(255,255,255,0) 40%),
    linear-gradient(150deg, #8b9cf0, #b98fe8);
  box-shadow: 0 0 0 3px #faf7fc, inset -2px -2px 5px rgba(60,30,90,.15);
  flex-shrink: 0;
}
.titles { flex: 1; min-width: 0; }
.titles .name { font-family: "Space Grotesk", "Segoe UI", system-ui, sans-serif; font-weight: 700; font-size: 15px; color: #0F172A; }
.titles .sub {
  font-family: "JetBrains Mono", "Consolas", monospace; font-size: 11px; color: #334155;
  display: flex; align-items: center; gap: 6px;
}
.titles .d { width: 6px; height: 6px; border-radius: 50%; background: #2f9a84; }
.ai-badge {
  display: flex; align-items: center; gap: 4px; flex-shrink: 0;
  padding: 3px 8px 3px 6px; border-radius: 999px; background: #f1f5f9;
  border: 1px solid #e2e8f0; font-size: 10.5px; font-weight: 700; color: #475569;
  letter-spacing: 0.02em; cursor: default;
}
.ai-badge img { width: 14px; height: 14px; display: block; }
.ai-disclaimer {
  text-align: center; font-size: 10.5px; color: #94a3b8; padding: 6px 14px 10px;
}
.sr-only {
  position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px;
  overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0;
}
.head-btn {
  width: 28px; height: 28px; border: none; border-radius: 10px; background: transparent;
  color: #64748b; cursor: pointer; display: flex; align-items: center; justify-content: center;
  transition: all 150ms ease-in-out;
}
.head-btn:hover { background: rgba(37, 99, 235, 0.1); color: #2563EB; }
.head-btn.active { background: rgba(37, 99, 235, 0.15); color: #2563EB; }
.adapt-panel {
  flex: 1; overflow-y: auto; padding: 16px 14px; display: flex; flex-direction: column; gap: 14px;
  background: rgba(250, 247, 252, 0.9);
}
.adapt-section { display: flex; flex-direction: column; gap: 6px; }
.adapt-label { font-size: 12.5px; font-weight: 700; color: #334155; }
.adapt-row { display: flex; gap: 6px; flex-wrap: wrap; }
.adapt-btn {
  flex: 1; min-width: 64px; min-height: 44px; border-radius: 10px; cursor: pointer;
  border: 1px solid #cbd5e1; background: #fff; color: #0F172A; font-weight: 600; font-size: 13px;
  transition: all 150ms ease-in-out;
}
.adapt-btn:hover { background: rgba(37, 99, 235, 0.08); border-color: #2563EB; }
.adapt-btn.on {
  background: linear-gradient(135deg, #2563EB, #3B82F6); border-color: transparent; color: #fff;
}
.adapt-toggle {
  display: flex; align-items: center; gap: 10px; font-size: 13px; color: #0F172A;
  padding: 10px 12px; border-radius: 12px; background: #fff; border: 1px solid #e2e8f0;
  cursor: pointer; min-height: 44px;
}
.adapt-toggle input { width: 20px; height: 20px; accent-color: #2563EB; cursor: pointer; flex-shrink: 0; }
.adapt-actions { display: flex; gap: 8px; margin-top: 4px; }
.adapt-actions button {
  flex: 1; min-height: 44px; border-radius: 10px; font-weight: 700; cursor: pointer;
  border: 1px solid #cbd5e1; background: #fff; color: #0F172A; transition: all 150ms ease-in-out;
}
.adapt-actions button:hover { background: rgba(248, 250, 252, 0.9); }
.adapt-actions button.ok {
  background: linear-gradient(135deg, #2f9a84, #3fb99e); border: none; color: #fff;
}
.adapt-actions button.ok:hover { opacity: 0.9; }
.adapt-hint { font-size: 12px; color: #64748b; line-height: 1.5; text-align: center; }
/* Shadow DOM doesn't inherit the page's global :focus-visible rule (design-tokens.css) —
   without this, keyboard focus inside the widget has no visible indicator at all. */
button:focus-visible, input:focus-visible, a:focus-visible {
  outline: 2px solid #2563EB; outline-offset: 2px;
}
.thread {
  flex: 1; overflow-y: auto; padding: 14px; display: flex; flex-direction: column; gap: 8px;
  background: rgba(250, 247, 252, 0.9);
}
.thread::-webkit-scrollbar { width: 6px; }
.thread::-webkit-scrollbar-thumb { background: rgba(37, 99, 235, 0.3); border-radius: 6px; }
.msg {
  max-width: 88%; padding: 10px 12px; border-radius: 16px; font-size: 13.5px; line-height: 1.5;
  white-space: pre-wrap; word-break: break-word;
}
.msg.bot {
  align-self: flex-start;
  background: rgba(255, 255, 255, 0.98); color: #0F172A; border: 1px solid #e2e8f0;
  border-bottom-left-radius: 4px;
}
.msg.user {
  align-self: flex-end; color: #fff;
  background: linear-gradient(135deg, #2563EB, #3B82F6);
  box-shadow: 0 6px 16px -4px rgba(37, 99, 235, 0.5);
  border-bottom-right-radius: 4px;
}
.msg.step {
  align-self: stretch; max-width: 100%; font-size: 12px; color: #334155; opacity: 1;
  background: rgba(47, 154, 132, 0.06); border: none; border-left: 3px solid #2f9a84;
  border-radius: 4px 12px 12px 4px; padding: 8px 10px 8px 9px;
}
.typing {
  display: flex; gap: 4px; align-self: flex-start; background: rgba(255, 255, 255, 0.98);
  border: 1px solid #e2e8f0; padding: 11px 14px; border-radius: 16px;
  border-bottom-left-radius: 4px;
}
.typing span {
  width: 6px; height: 6px; border-radius: 50%; background: #2563EB;
  animation: blink 1.2s ease-in-out infinite;
}
.typing span:nth-child(2) { animation-delay: .15s; }
.typing span:nth-child(3) { animation-delay: .3s; }
@keyframes blink {
  0%, 80%, 100% { opacity: .35; }
  40% { opacity: 1; }
}
.suggestions { display: flex; flex-wrap: wrap; gap: 6px; padding: 0 14px 10px; }
.sugg {
  background: rgba(37, 99, 235, 0.1); border: 1px solid rgba(37, 99, 235, 0.3);
  border-radius: 999px; padding: 6px 10px; font-size: 11.5px; font-weight: 600;
  color: #2563EB; cursor: pointer; transition: all 150ms ease-in-out;
}
.sugg:hover:not(:disabled) { 
  background: rgba(37, 99, 235, 0.2); 
  border-color: #2563EB;
  transform: translateY(-1px); 
}
.sugg:disabled { opacity: .5; cursor: not-allowed; }
.composer {
  display: flex; gap: 8px; padding: 12px 14px 14px;
  border-top: 1px solid #e2e8f0; background: rgba(250, 247, 252, 0.95);
}
.composer input {
  flex: 1; background: #fff; border: 1px solid #cbd5e1;
  border-radius: 12px; padding: 10px 12px; font-size: 13px; color: #0F172A; min-height: 40px;
  transition: all 150ms ease-in-out;
}
.composer input:focus {
  border-color: #2563EB;
  outline: none;
  box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.1);
}
.icon-btn {
  width: 40px; height: 40px; border-radius: 12px; border: none; cursor: pointer;
  display: flex; align-items: center; justify-content: center;
  transition: all 150ms ease-in-out;
}
.icon-btn.mic { 
  background: #fff; 
  border: 1px solid #cbd5e1; 
  color: #64748b; 
}
.icon-btn.mic:hover {
  background: rgba(37, 99, 235, 0.1);
  border-color: #2563EB;
  color: #2563EB;
  transform: translateY(-1px);
}
.icon-btn.send {
  background: linear-gradient(135deg, #2563EB, #3B82F6); color: #fff;
  box-shadow: 0 6px 16px -4px rgba(37, 99, 235, 0.6);
  position: relative;
}
.icon-btn.send:hover {
  opacity: 0.9;
  transform: translateY(-1px);
}
.icon-btn.send.stop {
  background: linear-gradient(135deg, #ef4444, #f97316);
  box-shadow: 0 6px 16px -4px rgba(239, 68, 68, 0.6);
}
.voice-mode {
  padding: 28px 18px 22px; display: flex; flex-direction: column; align-items: center; gap: 12px;
  background: rgba(250, 247, 252, 0.9);
}
.orb-wrap { position: relative; width: 88px; height: 88px; }
.orb-wave {
  position: absolute; inset: 0; border-radius: 50%;
  border: 1.5px solid rgba(37, 99, 235, 0.5); animation: orb-expand 2.2s ease-out infinite;
}
.orb-wave.w2 { animation-delay: .4s; }
.orb-wave.w3 { animation-delay: .8s; }
@keyframes orb-expand {
  0% { transform: scale(.7); opacity: .7; }
  100% { transform: scale(1.35); opacity: 0; }
}
.orb-core {
  position: absolute; inset: 14px; border-radius: 50%;
  background:
    radial-gradient(circle at 32% 28%, rgba(255,255,255,.95), rgba(255,255,255,0) 40%),
    linear-gradient(150deg, #8b9cf0, #b98fe8);
  box-shadow:
    inset -3px -4px 8px rgba(60,30,90,.18),
    inset 2px 3px 6px rgba(255,255,255,.5),
    0 0 40px -4px rgba(37, 99, 235, 0.6);
}
.voice-status { font-weight: 600; font-size: 14px; color: #0F172A; }
.voice-transcript { font-size: 12.5px; color: #334155; text-align: center; min-height: 1.4em; }
.voice-bars { display: flex; gap: 4px; height: 28px; align-items: flex-end; }
.voice-bars span {
  width: 4px; border-radius: 2px; background: #2563EB;
  animation: bar 1s ease-in-out infinite;
}
.voice-bars span:nth-child(2) { animation-delay: .1s; height: 60%; }
.voice-bars span:nth-child(3) { animation-delay: .2s; height: 90%; }
.voice-bars span:nth-child(4) { animation-delay: .15s; height: 50%; }
.voice-bars span:nth-child(5) { animation-delay: .25s; height: 75%; }
.voice-bars span:nth-child(6) { animation-delay: .05s; height: 40%; }
@keyframes bar {
  0%, 100% { transform: scaleY(.4); }
  50% { transform: scaleY(1); }
}
.voice-controls { display: flex; gap: 12px; margin-top: 6px; }
.vbtn {
  width: 48px; height: 48px; border-radius: 50%; border: none; cursor: pointer;
  display: flex; align-items: center; justify-content: center;
  transition: all 150ms ease-in-out;
}
.vbtn.keyboard { 
  background: #fff; 
  border: 1px solid #cbd5e1; 
  color: #64748b; 
}
.vbtn.keyboard:hover {
  background: rgba(37, 99, 235, 0.1);
  border-color: #2563EB;
  color: #2563EB;
  transform: scale(1.05);
}
.vbtn.stop {
  background: linear-gradient(135deg, #8b9cf0, #b98fe8); color: #fff;
  box-shadow: 0 8px 18px -4px rgba(37, 99, 235, 0.55);
}
.vbtn.stop:hover {
  opacity: 0.9;
  transform: scale(1.05);
}
.navi-proposal {
  width: 420px; margin-bottom: 10px; padding: 12px 14px 12px 16px; border-radius: 16px;
  background: rgba(255, 255, 255, 0.98);
  border: 1px solid #e2e8f0;
  border-left: 4px solid #2563EB;
  box-shadow: 0 12px 28px -10px rgba(90,70,160,.25);
}
.navi-proposal-title { font-weight: 700; font-size: 13px; margin-bottom: 4px; color: #0F172A; }
.navi-proposal-body { font-size: 12px; color: #334155; margin-bottom: 10px; }
.navi-proposal-actions { display: flex; gap: 8px; }
.navi-proposal-actions button {
  flex: 1; border: none; border-radius: 10px; padding: 8px; font-weight: 700; cursor: pointer;
  background: linear-gradient(135deg, #2563EB, #3B82F6); color: #fff;
  transition: all 150ms ease-in-out;
}
.navi-proposal-actions button:hover {
  opacity: 0.9;
  transform: translateY(-1px);
}
.navi-proposal-actions button.ghost {
  background: #fff; color: #334155; border: 1px solid #cbd5e1;
}
.navi-proposal-actions button.ghost:hover {
  background: rgba(248, 250, 252, 0.9);
}
@media (prefers-reduced-motion: reduce) {
  .bubble .ring, .orb-wave, .typing span, .voice-bars span { animation: none !important; }
  .head-btn, .icon-btn, .vbtn, .sugg { transition: none !important; }
}
`

export default NaviWidget
