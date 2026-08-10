import {
  browserPlan,
  chatMessage,
  extensionResume,
  extensionSearch,
  webAnalyze
} from "~lib/api"
import type { ActionResult, PageSnapshot } from "~lib/pageBridge"

export type ChatTurn = { role: "user" | "bot"; text: string; kind?: "step" | "system" }

export type AgentTask = {
  status: string
  intent_type: string
  target_site?: string
  task_description: string
  parameters: Record<string, string>
  confidence: number
  message_for_user?: string
}

export type PendingTask = {
  message: string
  task: AgentTask
  webTask: Record<string, unknown> | null
  snapshot: PageSnapshot
  analysis: Record<string, unknown> | null
}

export type RunPhase =
  | "reply"
  | "needs_confirm"
  | "clarification"
  | "infeasible"
  | "acting"
  | "done"

export type RunResult = {
  turns: ChatTurn[]
  done: boolean
  phase: RunPhase
  pending?: PendingTask
}

const MAX_STEPS = 16
const MAX_HISTORY_TURNS = 24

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
): AgentTask {
  const status = String(webTask?.status || "feasible")
  return {
    status,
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
      customHost: !!r.customHost,
      options: r.options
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

function narrateAction(action: Record<string, unknown>): string {
  const type = String(action.type || action.action || "").toLowerCase()
  const why = typeof action.why === "string" ? action.why : ""
  const labels: Record<string, string> = {
    click: "Je clique…",
    type: "Je remplis…",
    fill: "Je remplis…",
    select: "Je sélectionne…",
    submit: "J’envoie…",
    scroll: "Je fais défiler…",
    scrollto: "Je fais défiler jusqu’à l’élément…",
    openandpick: "J’ouvre la liste…",
    navigate: "Je change de page…",
    goto: "Je change de page…",
    wait: "J’attends…"
  }
  const base = labels[type] || `Action « ${type} »…`
  return why ? `${base} ${why}` : base
}

function isPaymentOrIrreversible(action: Record<string, unknown>, label: string): boolean {
  const blob = `${action.type || ""} ${action.why || ""} ${label}`.toLowerCase()
  return /payer|payment|checkout|acheter|supprim|delete|irrévers|irrevers/.test(blob)
}

export type AgentLoopOpts = {
  voice?: boolean
  onToken?: (t: string) => void
  onStep?: (text: string) => void
  getSnapshot: () => Promise<PageSnapshot> | PageSnapshot
  execute: (action: Record<string, unknown>) => Promise<ActionResult>
  /** When true, start acting without confirm card (user already confirmed). */
  confirmed?: boolean
  pending?: PendingTask
  adaptationActive?: boolean
  hiddenSelectors?: string[]
  conversationHistory?: ChatTurn[]
  persistState?: (state: AgentSessionState | null) => Promise<void> | void
}

export type AgentSessionState = {
  message: string
  task: AgentTask
  history: Array<Record<string, unknown>>
  analysis: Record<string, unknown> | null
  step: number
  turns: ChatTurn[]
  url?: string
}

async function waitForNavigation(
  getSnapshot: () => Promise<PageSnapshot> | PageSnapshot,
  prevUrl: string,
  timeoutMs = 12000
): Promise<PageSnapshot> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    await sleep(400)
    try {
      const snap = await getSnapshot()
      if (snap.url !== prevUrl || (typeof document !== "undefined" && document.readyState === "complete")) {
        await sleep(500)
        return await getSnapshot()
      }
    } catch {
      /* page unloading */
    }
  }
  return await getSnapshot()
}

async function runAgentLoop(
  pending: PendingTask,
  opts: AgentLoopOpts,
  seedTurns: ChatTurn[]
): Promise<RunResult> {
  const turns = [...seedTurns]
  const resnap = async () => await opts.getSnapshot()
  let current = pending.snapshot
  let analysis = pending.analysis
  const task: AgentTask = { ...pending.task, status: "feasible" }
  const history: Array<Record<string, unknown>> = []
  let typeFailures = 0
  let noEffectStreak = 0

  opts.onStep?.("Agent en cours…")
  await opts.persistState?.({
    message: pending.message,
    task,
    history,
    analysis,
    step: 0,
    turns,
    url: current.url
  })

  for (let step = 0; step < MAX_STEPS; step++) {
    try {
      current = await resnap()
    } catch {
      await sleep(600)
      current = await resnap()
    }

    const bindings = fieldBindings(current, task.parameters)
    const plan = (await browserPlan({
      task,
      page: pagePayload(current),
      history,
      analysis: analysis || undefined,
      user_input: step === 0 ? pending.message : undefined,
      field_bindings: bindings,
      conversation: turns.slice(-MAX_HISTORY_TURNS).map((t) => ({
        role: t.role === "bot" ? "assistant" : "user",
        text: t.text
      })),
      adaptation_active: !!opts.adaptationActive,
      hidden_selectors: opts.hiddenSelectors || []
    })) as Record<string, unknown>

    if (plan.refused) {
      const msg =
        (typeof plan.message === "string" && plan.message) ||
        (typeof plan.reason === "string" && plan.reason) ||
        "Je ne peux pas continuer cette action."
      turns.push({ role: "bot", text: msg })
      await opts.persistState?.(null)
      return { turns, done: true, phase: "done" }
    }

    const action =
      (plan.action as Record<string, unknown>) ||
      (plan.next_action as Record<string, unknown>) ||
      plan
    const type = String(action.type || action.action || "").toLowerCase()
    const label =
      current.refs.find((r) => r.ref === action.ref)?.label ||
      String(action.ref || "")

    if (isPaymentOrIrreversible(action, label)) {
      turns.push({
        role: "bot",
        text: "Je m’arrête avant une action sensible (paiement / irréversible). Confirme manuellement sur la page."
      })
      await opts.persistState?.(null)
      return { turns, done: true, phase: "done" }
    }

    if (type === "done" || type === "ask") {
      history.push({ action, step, url: current.url, fingerprint: current.fingerprint })
      const say =
        (typeof action.message === "string" && action.message) ||
        (typeof plan.message === "string" && plan.message) ||
        (type === "ask" ? "J’ai besoin d’une précision." : "C’est fait.")
      turns.push({ role: "bot", text: say })
      await opts.persistState?.(null)
      return { turns, done: true, phase: "done" }
    }

    const stepText = narrateAction(action)
    turns.push({ role: "bot", text: stepText, kind: "step" })
    opts.onStep?.(stepText)

    const prevUrl = current.url
    const result = await opts.execute(action)

    // Single merged entry per step — the planner's history normalizer reads
    // action.{type,ref,text} + result.{ok,error,changed,effect,...} together;
    // splitting these across separate pushes made every action look like it
    // failed (no ok/result on the action entry) and caused repeat-same-step loops.
    history.push({
      action,
      result: {
        ok: result.ok,
        error: result.detail,
        effect: result.effect,
        changed: result.changed
      },
      step,
      url: current.url,
      fingerprint: current.fingerprint
    })

    await opts.persistState?.({
      message: pending.message,
      task,
      history,
      analysis,
      step: step + 1,
      turns,
      url: current.url
    })

    if (!result.ok) {
      if ((type === "type" || type === "fill") && typeFailures < 1) {
        typeFailures += 1
        continue
      }
      if (type === "type" || type === "fill") {
        turns.push({
          role: "bot",
          text: "Je ne trouve pas le champ sur cette page — clique dessus, puis redonne-moi la requête."
        })
        await opts.persistState?.(null)
        return { turns, done: false, phase: "done" }
      }
      turns.push({
        role: "bot",
        text: `Action « ${type} » échouée: ${result.detail || "erreur"}`
      })
      await opts.persistState?.(null)
      return { turns, done: false, phase: "done" }
    }

    if (result.effect === "no_effect" || result.changed === false) {
      noEffectStreak += 1
      if (noEffectStreak >= 2) {
        turns.push({
          role: "bot",
          text: "L’action n’a pas modifié la page. Je m’arrête pour éviter une boucle."
        })
        await opts.persistState?.(null)
        return { turns, done: false, phase: "done" }
      }
      await sleep(200)
      continue
    }
    noEffectStreak = 0

    if (type === "navigate" || type === "goto" || result.effect === "navigation") {
      turns.push({ role: "bot", text: "Je change de page…", kind: "step" })
      current = await waitForNavigation(resnap, prevUrl)
      try {
        analysis = (await webAnalyze({
          url: current.url,
          user_intent: pending.message,
          html: current.html || `<html><body>${current.text}</body></html>`
        })) as Record<string, unknown>
      } catch {
        /* keep prior */
      }
      continue
    }

    await sleep(250)
  }

  turns.push({ role: "bot", text: "Je m’arrête ici pour cette tâche." })
  await opts.persistState?.(null)
  return { turns, done: true, phase: "done" }
}

/** Chat + optional confirm gate + Agent8 loop. */
export async function runUserMessage(
  message: string,
  snapshot: PageSnapshot | null,
  execute: (action: Record<string, unknown>) => Promise<ActionResult>,
  opts: Omit<AgentLoopOpts, "getSnapshot" | "execute"> & {
    getSnapshot?: () => Promise<PageSnapshot> | PageSnapshot
  } = {}
): Promise<RunResult> {
  const getSnapshot = opts.getSnapshot || (() => snapshot as PageSnapshot)
  const loopOpts: AgentLoopOpts = {
    ...opts,
    getSnapshot,
    execute
  }

  if (opts.confirmed && opts.pending) {
    return runAgentLoop(opts.pending, loopOpts, opts.conversationHistory || [])
  }

  const turns: ChatTurn[] = [{ role: "user", text: message }]

  if (looksLikeSearch(message)) {
    const q = message.replace(/^(search:|recherche:)\s*/i, "").trim()
    const res = (await extensionSearch(q)) as {
      ok?: boolean
      results?: Array<{ title: string; url: string }>
      error?: string
    }
    if (!res.ok) {
      turns.push({ role: "bot", text: res.error || "Recherche indisponible." })
      return { turns, done: true, phase: "reply" }
    }
    const lines = (res.results || [])
      .slice(0, 5)
      .map((r, i) => `${i + 1}. ${r.title}\n${r.url}`)
      .join("\n\n")
    turns.push({ role: "bot", text: lines || "Aucun résultat." })
    return { turns, done: true, phase: "reply" }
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
    return { turns, done: true, phase: "reply" }
  }

  const chat = await chatMessage(message, {
    interaction_mode: opts.voice ? "voice" : "text",
    page_context: snapshot
      ? { url: snapshot.url, title: snapshot.title, excerpt: snapshot.text.slice(0, 1500) }
      : undefined,
    conversation_history: (opts.conversationHistory || []).slice(-12).map((t) => ({
      role: t.role === "bot" ? "assistant" : "user",
      content: t.text
    })),
    onToken: opts.onToken
  })

  const reply =
    chat.text ||
    (chat.webTask && typeof chat.webTask.message_for_user === "string"
      ? chat.webTask.message_for_user
      : "") ||
    "D’accord."
  turns.push({ role: "bot", text: reply })

  const status = chat.webTask ? String(chat.webTask.status || "") : ""
  if (status === "infeasible") {
    return { turns, done: true, phase: "infeasible" }
  }
  if (status === "needs_clarification") {
    return { turns, done: true, phase: "clarification" }
  }

  const webFeasible = status === "feasible"
  const browse =
    !!snapshot && (webFeasible || (!chat.webTask && looksLikeBrowse(message)))

  if (!browse || !snapshot) {
    return { turns, done: true, phase: "reply" }
  }

  const task = taskFromWebTask(chat.webTask, message, snapshot.url)
  if (task.confidence < 0.6 && !opts.confirmed) {
    turns.push({
      role: "bot",
      text: "Je ne suis pas assez sûr pour agir — peux-tu préciser la tâche ?"
    })
    return { turns, done: true, phase: "clarification" }
  }

  let analysis: Record<string, unknown> | null = null
  try {
    analysis = (await webAnalyze({
      url: snapshot.url,
      user_intent: message,
      html: snapshot.html || `<html><body>${snapshot.text}</body></html>`
    })) as Record<string, unknown>
  } catch (e) {
    console.warn("[navi] analyze skipped", e)
  }

  const pending: PendingTask = {
    message,
    task,
    webTask: chat.webTask,
    snapshot,
    analysis
  }

  // Confirm-first unless voice (hands-free) or already confirmed.
  if (!opts.confirmed && !opts.voice) {
    const site = String(task.target_site || snapshot.url || "")
    const desc = String(task.task_description || message)
    turns.push({
      role: "bot",
      text: `Je peux le faire sur cette page.\nSite: ${site}\nTâche: ${desc}\nConfirme pour que j’agisse.`,
      kind: "system"
    })
    return { turns, done: false, phase: "needs_confirm", pending }
  }

  return runAgentLoop(pending, loopOpts, turns)
}

export async function confirmAndRun(
  pending: PendingTask,
  opts: AgentLoopOpts
): Promise<RunResult> {
  return runAgentLoop(pending, { ...opts, confirmed: true, pending }, opts.conversationHistory || [])
}
