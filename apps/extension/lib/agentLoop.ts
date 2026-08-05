import {
  browserPlan,
  chatMessage,
  extensionResume,
  extensionSearch,
  webAnalyze
} from "~lib/api"
import { snapshotPage, type PageSnapshot } from "~lib/pageBridge"

export type ChatTurn = { role: "user" | "bot"; text: string }

function looksLikeBrowse(message: string): boolean {
  return /ouvre|ouvrir|cherche|recherch|va sur|navigue|clique|remplis|site|http|\.tn|\.com/i.test(
    message
  )
}

function looksLikeSearch(message: string): boolean {
  return /^(search:|recherche:)/i.test(message.trim())
}

function looksLikeResume(message: string): boolean {
  return /^(resume|résumé|resumé)\b/i.test(message.trim())
}

function stringParams(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object") return {}
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (value == null) continue
    const text = String(value).trim()
    if (text) out[String(key).slice(0, 80)] = text.slice(0, 500)
  }
  return out
}

function taskFromWebTask(
  webTask: Record<string, unknown> | null,
  message: string,
  pageUrl: string
) {
  const status = String(webTask?.status || "feasible")
  return {
    status: status === "needs_clarification" ? "feasible" : status,
    intent_type: String(webTask?.intent_type || "specific_task"),
    target_site: (webTask?.target_site as string) || pageUrl || undefined,
    task_description:
      (webTask?.task_description as string) ||
      (webTask?.message_for_user as string) ||
      message,
    parameters: stringParams(webTask?.parameters),
    confidence: Number(webTask?.confidence) || 0.7,
    message_for_user: (webTask?.message_for_user as string) || undefined
  }
}

function pagePayload(snapshot: PageSnapshot) {
  return {
    url: snapshot.url || "",
    title: snapshot.title || "",
    scrollY: Number(snapshot.scrollY) || 0,
    scrollHeight: Number(snapshot.scrollHeight) || 0,
    viewportHeight: Number(snapshot.viewportHeight) || 0,
    elements: snapshot.refs.map((r) => ({
      ref: String(r.ref || ""),
      tag: String(r.tag || "div"),
      type: r.type || undefined,
      role: r.role || undefined,
      label: String(r.label || r.text || "").slice(0, 300),
      href: r.href || undefined,
      customHost: !!r.customHost
    }))
  }
}

function fieldBindings(snapshot: PageSnapshot, parameters: Record<string, string>) {
  const bindings: Array<{ key: string; ref: string; label: string }> = []
  const query =
    parameters.query ||
    parameters.search ||
    parameters.q ||
    parameters.term ||
    parameters.keywords
  if (!query) return bindings

  const scored = snapshot.refs
    .map((r) => {
      const label = `${r.label || ""} ${r.text || ""} ${r.type || ""} ${r.role || ""}`.toLowerCase()
      let score = 0
      if (r.type === "search" || r.role === "searchbox") score += 8
      if (/search|recherch|chercher|query/.test(label)) score += 6
      if (r.customHost) score += 4
      if (r.tag === "input" || r.tag === "textarea") score += 3
      if (/combobox|textbox/.test(r.role || "")) score += 3
      return { r, score }
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)

  if (scored[0]) {
    bindings.push({
      key: parameters.query ? "query" : parameters.search ? "search" : "q",
      ref: scored[0].r.ref,
      label: scored[0].r.label || scored[0].r.text || "search"
    })
  }
  return bindings
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms))
}

async function waitForNavigation(prevUrl: string, timeoutMs = 12000): Promise<PageSnapshot> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    await sleep(400)
    try {
      const snap = snapshotPage()
      if (snap.url !== prevUrl || document.readyState === "complete") {
        await sleep(500)
        return snapshotPage()
      }
    } catch {
      /* page unloading */
    }
  }
  return snapshotPage()
}

export async function runUserMessage(
  message: string,
  snapshot: PageSnapshot | null,
  execute: (action: Record<string, unknown>) => Promise<{ ok: boolean; detail?: string }>,
  opts: {
    voice?: boolean
    onToken?: (t: string) => void
    getSnapshot?: () => PageSnapshot
  } = {}
): Promise<{ turns: ChatTurn[]; done: boolean }> {
  const turns: ChatTurn[] = [{ role: "user", text: message }]
  const resnap = () => (opts.getSnapshot ? opts.getSnapshot() : snapshotPage())

  if (looksLikeSearch(message)) {
    const q = message.replace(/^(search:|recherche:)\s*/i, "").trim()
    const res = (await extensionSearch(q)) as {
      ok?: boolean
      results?: Array<{ title: string; url: string }>
      error?: string
    }
    if (!res.ok) {
      turns.push({ role: "bot", text: res.error || "Recherche indisponible." })
      return { turns, done: true }
    }
    const lines = (res.results || [])
      .slice(0, 5)
      .map((r, i) => `${i + 1}. ${r.title}\n${r.url}`)
      .join("\n\n")
    turns.push({ role: "bot", text: lines || "Aucun résultat." })
    return { turns, done: true }
  }

  if (looksLikeResume(message) && snapshot) {
    const res = (await extensionResume({
      url: snapshot.url,
      title: snapshot.title,
      text: snapshot.text
    })) as { ok?: boolean; summary?: string; error?: string }
    turns.push({
      role: "bot",
      text: res.summary || res.error || "Impossible de résumer cette page."
    })
    return { turns, done: true }
  }

  const chat = await chatMessage(message, {
    interaction_mode: opts.voice ? "voice" : "text",
    page_context: snapshot
      ? { url: snapshot.url, title: snapshot.title, excerpt: snapshot.text.slice(0, 1500) }
      : undefined,
    onToken: opts.onToken
  })
  const reply =
    chat.text ||
    (chat.webTask && typeof chat.webTask.message_for_user === "string"
      ? chat.webTask.message_for_user
      : "") ||
    "D’accord."
  turns.push({ role: "bot", text: reply })

  const browse =
    snapshot &&
    (looksLikeBrowse(message) ||
      (chat.webTask &&
        ["feasible", "needs_clarification"].includes(String(chat.webTask.status))))

  if (!browse || !snapshot) {
    return { turns, done: true }
  }

  if (
    chat.webTask &&
    String(chat.webTask.status) === "needs_clarification" &&
    !looksLikeBrowse(message)
  ) {
    return { turns, done: true }
  }

  let current = snapshot
  let analysis: Record<string, unknown> | null = null
  try {
    analysis = (await webAnalyze({
      url: current.url,
      user_intent: message,
      html: current.html || `<html><body>${current.text}</body></html>`
    })) as Record<string, unknown>
  } catch (e) {
    console.warn("[navi] analyze skipped", e)
  }

  const task = taskFromWebTask(chat.webTask, message, current.url)
  const history: Array<Record<string, unknown>> = []
  let typeFailures = 0

  for (let step = 0; step < 10; step++) {
    try {
      current = resnap()
    } catch {
      await sleep(600)
      current = resnap()
    }

    const bindings = fieldBindings(current, task.parameters)
    const plan = (await browserPlan({
      task,
      page: pagePayload(current),
      history,
      analysis: analysis || undefined,
      user_input: step === 0 ? message : undefined,
      field_bindings: bindings,
      conversation: turns.map((t) => ({
        role: t.role === "bot" ? "assistant" : "user",
        text: t.text
      }))
    })) as Record<string, unknown>

    const action =
      (plan.action as Record<string, unknown>) ||
      (plan.next_action as Record<string, unknown>) ||
      plan
    const type = String(action.type || action.action || "").toLowerCase()
    history.push({ action, step, url: current.url })

    if (type === "done" || type === "ask") {
      const say =
        (typeof action.message === "string" && action.message) ||
        (typeof plan.message === "string" && plan.message) ||
        (type === "ask" ? "J’ai besoin d’une précision." : "C’est fait.")
      turns.push({ role: "bot", text: say })
      return { turns, done: true }
    }

    const prevUrl = current.url
    const result = await execute(action)
    if (!result.ok) {
      if ((type === "type" || type === "fill") && typeFailures < 1) {
        typeFailures += 1
        history.push({ recovery: "type_retry", detail: result.detail })
        continue
      }
      if (type === "type" || type === "fill") {
        turns.push({
          role: "bot",
          text: "Je ne trouve pas le champ de recherche sur cette page — tu peux cliquer dessus, puis me redire la requête ?"
        })
        return { turns, done: false }
      }
      turns.push({
        role: "bot",
        text: `Action « ${type} » échouée: ${result.detail || "erreur"}`
      })
      return { turns, done: false }
    }

    if (type === "navigate" || type === "goto") {
      turns.push({ role: "bot", text: "Je change de page…" })
      current = await waitForNavigation(prevUrl)
      try {
        analysis = (await webAnalyze({
          url: current.url,
          user_intent: message,
          html: current.html || `<html><body>${current.text}</body></html>`
        })) as Record<string, unknown>
      } catch {
        /* keep prior analysis */
      }
      continue
    }

    // Re-observe after DOM-changing actions.
    await sleep(250)
  }
  turns.push({ role: "bot", text: "Je m’arrête ici pour cette tâche." })
  return { turns, done: true }
}
