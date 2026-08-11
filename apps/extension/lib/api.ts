import { getValidAccessToken, refreshAccessToken } from "~lib/auth"

const API_URL = (
  process.env.PLASMO_PUBLIC_NAVI_API_URL || "http://127.0.0.1:8002"
).replace(/\/$/, "")

export function apiBase(): string {
  return API_URL
}

async function authHeaders(json = true): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    Accept: json ? "application/json" : "text/event-stream",
    "X-Navi-Client": "extension"
  }
  const token = await getValidAccessToken()
  if (!token) throw new Error("Connectez-vous dans le popup Navi.")
  headers.Authorization = `Bearer ${token}`
  if (json) headers["Content-Type"] = "application/json"
  return headers
}

async function buildAuthHeaders(
  auth: boolean,
  extra: Record<string, string> = {}
): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "X-Navi-Client": "extension",
    ...extra
  }
  if (auth === false) return headers
  const token = await getValidAccessToken()
  if (!token) throw new Error("Connectez-vous dans le popup Navi.")
  headers.Authorization = `Bearer ${token}`
  return headers
}

export async function naviFetch<T = unknown>(
  path: string,
  options: {
    method?: string
    body?: unknown
    formData?: FormData
    auth?: boolean
  } = {}
): Promise<T> {
  const auth = options.auth !== false
  let headers = await buildAuthHeaders(auth)
  let body: BodyInit | undefined
  if (options.formData) {
    body = options.formData
  } else if (options.body !== undefined) {
    headers["Content-Type"] = "application/json"
    body = JSON.stringify(options.body)
  }

  const doFetch = () =>
    fetch(`${API_URL}${path}`, {
      method: options.method || "GET",
      headers,
      body
    })

  let res = await doFetch()

  // One retry after refresh when the stored JWT expired mid-session.
  if (auth && res.status === 401) {
    const refreshed = await refreshAccessToken()
    if (refreshed) {
      headers = await buildAuthHeaders(true, {
        ...(headers["Content-Type"] ? { "Content-Type": headers["Content-Type"] } : {})
      })
      res = await doFetch()
    }
  }

  if (!res.ok) {
    const text = await res.text().catch(() => "")
    if (auth && res.status === 401) {
      throw new Error("Session expirée — reconnectez-vous dans le popup Navi.")
    }
    throw new Error(`API ${res.status}: ${text.slice(0, 180)}`)
  }
  const ct = res.headers.get("content-type") || ""
  if (ct.includes("application/json")) return (await res.json()) as T
  return (await res.arrayBuffer()) as unknown as T
}

export async function transcribeAudio(blob: Blob, language = "fr"): Promise<string> {
  const fd = new FormData()
  fd.append("file", blob, "utterance.webm")
  fd.append("language", language)
  fd.append("purpose", "utterance")
  const data = await naviFetch<{ text: string; ok: boolean }>("/api/v1/voice/transcribe", {
    method: "POST",
    formData: fd
  })
  return data?.text || ""
}

export async function speakText(text: string): Promise<ArrayBuffer | null> {
  try {
    const buf = await naviFetch<ArrayBuffer>("/api/v1/voice/speak", {
      method: "POST",
      body: { text }
    })
    return buf
  } catch {
    return null
  }
}

export type ChatResult = {
  text: string
  webTask: Record<string, unknown> | null
  sessionId?: string
}

/** Parse SSE from POST /api/v1/chat (same events as mobile). */
export async function chatMessage(
  message: string,
  opts: {
    interaction_mode?: string
    page_context?: unknown
    conversation_history?: Array<{ role: string; content: string }>
    onToken?: (accumulated: string) => void
    /** Lets the caller cancel an in-flight reply (the "Stop" button). */
    signal?: AbortSignal
  } = {}
): Promise<ChatResult> {
  const body = JSON.stringify({
    message,
    interaction_mode: opts.interaction_mode || "text",
    page_context: opts.page_context,
    conversation_history: opts.conversation_history || []
  })

  const postChat = async (headers: Record<string, string>) =>
    fetch(`${API_URL}/api/v1/chat`, { method: "POST", headers, body, signal: opts.signal })

  let headers = await authHeaders(false)
  headers["Content-Type"] = "application/json"
  let res = await postChat(headers)

  if (res.status === 401) {
    const refreshed = await refreshAccessToken()
    if (refreshed) {
      headers = await authHeaders(false)
      headers["Content-Type"] = "application/json"
      res = await postChat(headers)
    }
  }

  if (!res.ok || !res.body) {
    const text = await res.text().catch(() => "")
    if (res.status === 401) {
      throw new Error("Session expirée — reconnectez-vous dans le popup Navi.")
    }
    throw new Error(`Chat ${res.status}: ${text.slice(0, 180)}`)
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""
  let reply = ""
  let webTask: Record<string, unknown> | null = null
  let sessionId: string | undefined

  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const chunks = buffer.split("\n\n")
    buffer = chunks.pop() || ""
    for (const chunk of chunks) {
      const lines = chunk.split("\n")
      let event = "message"
      let data = ""
      for (const line of lines) {
        if (line.startsWith("event:")) event = line.slice(6).trim()
        if (line.startsWith("data:")) data += line.slice(5).trim()
      }
      if (!data) continue
      let parsed: Record<string, unknown> = {}
      try {
        parsed = JSON.parse(data)
      } catch {
        continue
      }
      if (event === "token" && typeof parsed.text === "string") {
        reply += parsed.text
        opts.onToken?.(reply)
      }
      if (event === "web_task") webTask = parsed
      if (event === "done" && typeof parsed.session_id === "string") {
        sessionId = parsed.session_id
      }
      if (event === "error" && typeof parsed.message === "string") {
        throw new Error(parsed.message)
      }
    }
  }

  return { text: reply.trim(), webTask, sessionId }
}

export async function browserPlan(payload: Record<string, unknown>) {
  return naviFetch("/api/v1/browser/plan", {
    method: "POST",
    body: payload
  })
}

export async function webAnalyze(payload: Record<string, unknown>) {
  return naviFetch("/api/v1/web/analyze", {
    method: "POST",
    body: payload
  })
}

export async function extensionSearch(query: string, limit = 5) {
  return naviFetch("/api/v1/extension/search", {
    method: "POST",
    body: { query, limit }
  })
}

export async function extensionResume(payload: {
  url?: string
  title?: string
  text: string
}) {
  return naviFetch("/api/v1/extension/resume", {
    method: "POST",
    body: payload
  })
}

export async function syncCapabilities(
  capabilities: Array<{ name: string; value: number; trend?: string }>,
  page_extract?: {
    url?: string
    title?: string
    main_content_text?: string
    headings?: string[]
  },
  source = "extension_autodetect"
) {
  return naviFetch("/api/v1/capabilities/sync", {
    method: "POST",
    body: {
      source,
      capabilities,
      ...(page_extract ? { page_extract } : {})
    }
  })
}

export async function fetchProfile() {
  return naviFetch("/api/v1/profile/me")
}

export async function respondAdaptation(profile_id: string, decision: "accepted" | "refused") {
  return naviFetch("/api/v1/adaptation/respond", {
    method: "POST",
    body: { profile_id, decision }
  })
}

export type AgentLiveStartResult = {
  ok: boolean
  session_id?: string
  refused?: boolean
  reason?: string
  message?: string
  error?: string
}

export async function startAgentLive(task_description: string): Promise<AgentLiveStartResult> {
  return naviFetch<AgentLiveStartResult>("/api/v1/agent-live/start", {
    method: "POST",
    body: { task_description }
  })
}

/** Persists explicit live-browser consent server-side — the actual gate `start_session` checks. */
export async function setAgentLiveConsentServer(granted: boolean) {
  return naviFetch<{ ok: boolean; agentLiveConsent: boolean }>("/api/v1/agent-live/consent", {
    method: "POST",
    body: { granted }
  })
}

export async function stopAgentLive(session_id: string) {
  return naviFetch(`/api/v1/agent-live/stop/${session_id}`, { method: "POST" })
}

export async function agentLiveStatus(session_id: string) {
  return naviFetch<{ ok: boolean; status?: string; task?: string }>(
    `/api/v1/agent-live/status/${session_id}`
  )
}

/**
 * How long to wait without receiving ANY event (including the server's
 * keepalive "ping", sent every 30s while idle — see `agent_live.stream_events`)
 * before treating the connection as dead. A few missed pings' worth of margin
 * absorbs network jitter without letting a truly wedged stream hang the
 * sidepanel forever if the backend crashes or the connection silently drops.
 */
const AGENT_LIVE_STREAM_IDLE_TIMEOUT_MS = 75_000

/** SSE stream for a live-browser agent session. */
export async function streamAgentLive(
  session_id: string,
  onEvent: (event: string, data: Record<string, unknown>) => void
): Promise<void> {
  const headers = await authHeaders(false)
  const controller = new AbortController()
  let idleTimer: ReturnType<typeof setTimeout> | null = null
  const armIdleTimer = () => {
    if (idleTimer) clearTimeout(idleTimer)
    idleTimer = setTimeout(() => controller.abort(), AGENT_LIVE_STREAM_IDLE_TIMEOUT_MS)
  }

  let res: Response
  try {
    armIdleTimer()
    res = await fetch(`${API_URL}/api/v1/agent-live/stream/${session_id}`, {
      headers,
      signal: controller.signal
    })
  } catch (e) {
    if (idleTimer) clearTimeout(idleTimer)
    if (e instanceof DOMException && e.name === "AbortError") {
      throw new Error("Connexion au navigateur automatisé perdue (délai dépassé).")
    }
    throw e
  }

  if (!res.ok || !res.body) {
    if (idleTimer) clearTimeout(idleTimer)
    const text = await res.text().catch(() => "")
    throw new Error(`Agent live ${res.status}: ${text.slice(0, 180)}`)
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""

  try {
    while (true) {
      let chunk: ReadableStreamReadResult<Uint8Array>
      try {
        chunk = await reader.read()
      } catch (e) {
        if (controller.signal.aborted) {
          throw new Error("Connexion au navigateur automatisé perdue (délai dépassé).")
        }
        throw e
      }
      const { done, value } = chunk
      if (done) break
      armIdleTimer()
      buffer += decoder.decode(value, { stream: true })
      const parts = buffer.split("\n\n")
      buffer = parts.pop() || ""
      for (const part of parts) {
        const lines = part.split("\n")
        let event = "message"
        let data = ""
        for (const line of lines) {
          if (line.startsWith("event:")) event = line.slice(6).trim()
          if (line.startsWith("data:")) data += line.slice(5).trim()
        }
        if (!data) continue
        try {
          onEvent(event, JSON.parse(data) as Record<string, unknown>)
        } catch {
          /* ignore */
        }
        if (event === "done") return
      }
    }
  } finally {
    if (idleTimer) clearTimeout(idleTimer)
  }
}
