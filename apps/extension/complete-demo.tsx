/**
 * Navi Extension - Complete Demo
 * Equivalent to backends/Agent8/last.py for web extension
 * 
 * Features:
 * - Voice Input (STT) via Mistral Voxtral
 * - Voice Output (TTS) via Mistral Voxtral
 * - Web Search via Firecrawl
 * - Browser automation in current tab
 * - Chat history
 * - Status display
 * 
 * Usage: Can be used as sidepanel.tsx replacement or standalone demo page
 */

import { useCallback, useEffect, useRef, useState } from "react"
import { fetchProfile, respondAdaptation, speakText, transcribeAudio } from "~lib/api"
import {
  confirmAndRun,
  runUserMessage,
  type ChatTurn,
  type PendingTask
} from "~lib/agentLoop"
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
  getVoiceConsent,
  setAdaptationModePref,
  setVoiceConsent,
  storage,
  type VoiceConsent
} from "~lib/storage"

import "~design-tokens.css"
import "~style.css"

// ============================================================================
// TYPES & CONSTANTS
// ============================================================================

type StatusKind = "idle" | "listening" | "thinking" | "speaking" | "acting" | "searching"

interface Config {
  maxAgentSteps: number
  defaultSearchLimit: number
  enableTTS: boolean
  maxTurns: number
  autoScrollChat: boolean
}

const DEFAULT_CONFIG: Config = {
  maxAgentSteps: 6,
  defaultSearchLimit: 5,
  enableTTS: true,
  maxTurns: 40,
  autoScrollChat: true
}

const STOP_PHRASES = /^(stop|arrête|arrete|merci|ça suffit|ca suffit)\b/i
const SEARCH_COMMAND = /^(search:|recherche:)\s*/i

// ============================================================================
// VOICE MANAGER (STT & TTS via Mistral Voxtral)
// ============================================================================

class VoiceManager {
  private ttsMute: boolean = false

  constructor(ttsMute: boolean = false) {
    this.ttsMute = ttsMute
  }

  setTTSMute(mute: boolean) {
    this.ttsMute = mute
  }

  /**
   * Converts user audio to text using Mistral STT (Voxtral)
   */
  async transcribeAudio(audioBlob: Blob): Promise<string> {
    try {
      const text = await transcribeAudio(audioBlob)
      return text.trim()
    } catch (error) {
      console.error("❌ STT Error:", error)
      throw error
    }
  }

  /**
   * Converts text to audio using Mistral TTS (Voxtral)
   * Returns audio bytes as Blob for playback
   */
  async generateSpeech(text: string): Promise<Blob | null> {
    if (this.ttsMute || !text.trim()) return null

    try {
      // Clean markdown before TTS
      const cleanText = text
        .replace(/\*\*/g, "")
        .replace(/\*/g, "")
        .replace(/`/g, "")
        .replace(/#/g, "")
        .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1") // Remove markdown links

      const audioBuf = await speakText(cleanText)
      if (!audioBuf) return null

      return new Blob([audioBuf], { type: "audio/mpeg" })
    } catch (error) {
      console.error("❌ TTS Error:", error)
      return null
    }
  }

  /**
   * Play audio blob via Audio API
   */
  async playAudio(audioBlob: Blob): Promise<void> {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(audioBlob)
      const audio = new Audio(url)

      audio.onended = () => {
        URL.revokeObjectURL(url)
        resolve()
      }

      audio.onerror = () => {
        URL.revokeObjectURL(url)
        reject(new Error("Audio playback failed"))
      }

      audio.play().catch(reject)
    })
  }
}

// ============================================================================
// SEARCH PARSER
// ============================================================================

function parseSearchCommand(prompt: string): { query: string; limit: number } | null {
  const match = prompt.trim().match(SEARCH_COMMAND)
  if (!match) return null

  const rest = prompt.slice(match[0].length).trim()
  if (!rest) return null

  // Check for limit: "query | 10"
  if (rest.includes("|")) {
    const [query, limitStr] = rest.split("|").map((s) => s.trim())
    const limit = parseInt(limitStr, 10)
    return {
      query,
      limit: isNaN(limit) ? DEFAULT_CONFIG.defaultSearchLimit : Math.max(1, limit)
    }
  }

  return { query: rest, limit: DEFAULT_CONFIG.defaultSearchLimit }
}

// ============================================================================
// BROWSER STATUS HELPER
// ============================================================================

async function getBrowserStatus(): Promise<{ url: string; title: string }> {
  try {
    const snapshot = await tabSnapshot()
    return {
      url: snapshot.url || "N/A",
      title: snapshot.title || "N/A"
    }
  } catch {
    return { url: "Page non chargée", title: "N/A" }
  }
}

// ============================================================================
// MAIN COMPONENT
// ============================================================================

function CompleteDemo() {
  // ========== STATE ==========
  const [turns, setTurns] = useState<ChatTurn[]>([
    {
      role: "bot",
      text: "🤖 Bonjour ! Je suis Navi, votre assistant vocal et web. Tapez ou parlez-moi !"
    }
  ])
  const [input, setInput] = useState("")
  const [status, setStatus] = useState<StatusKind>("idle")
  const [busy, setBusy] = useState(false)
  const [streaming, setStreaming] = useState("")
  const [pending, setPending] = useState<PendingTask | null>(null)
  
  // Voice
  const [isRecording, setIsRecording] = useState(false)
  const [transcript, setTranscript] = useState("")
  const [ttsMute, setTtsMute] = useState(false)
  const [consent, setConsent] = useState<VoiceConsent>("unknown")
  
  // Browser status
  const [browserUrl, setBrowserUrl] = useState("N/A")
  const [browserTitle, setBrowserTitle] = useState("N/A")
  
  // Config
  const [config, setConfig] = useState<Config>(DEFAULT_CONFIG)
  
  // Adaptation
  const [adaptMode, setAdaptMode] = useState<"off" | "assist" | "agent_safe">("assist")
  const [proposal, setProposal] = useState<{
    profile_id: string
    reason?: string
  } | null>(null)

  // ========== REFS ==========
  const threadRef = useRef<HTMLDivElement | null>(null)
  const mediaRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const voiceManager = useRef(new VoiceManager(ttsMute))
