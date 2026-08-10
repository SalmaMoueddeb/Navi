/**
 * Messaging bridge: sidepanel / background ↔ content script (DOM eyes/hands).
 */

import type { ActionResult, AdaptationMode, PageSnapshot } from "~lib/pageBridge"

export type TabAgentMessage =
  | { action: "NAVI_SNAPSHOT" }
  | { action: "NAVI_EXECUTE"; payload: Record<string, unknown> }
  | { action: "NAVI_HIGHLIGHT"; ref?: string }
  | { action: "NAVI_ADAPT_SET_MODE"; mode: AdaptationMode }
  | { action: "NAVI_ADAPT_APPLY"; adaptation: Record<string, unknown> | null }
  | { action: "NAVI_ADAPT_CLEAR" }
  | { action: "NAVI_GET_HIDDEN" }
  | { action: "NAVI_PAGE_EXTRACT" }
  | { action: "NAVI_OPEN_SIDE_PANEL" }
  | { action: "NAVI_TOGGLE_WIDGET" }
  | { action: "NAVI_OPEN_WIDGET" }

async function activeTabId(): Promise<number | null> {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true })
  return tabs[0]?.id ?? null
}

export function isRestrictedUrl(url?: string): boolean {
  if (!url) return true
  return /^(chrome|chrome-extension|edge|about|devtools|chrome-search|view-source|https:\/\/chrome\.google\.com)/i.test(
    url
  )
}

async function ensureContentScript(tabId: number): Promise<void> {
  // Warm ping — if it fails, inject the agent content script bundle if possible.
  try {
    await chrome.tabs.sendMessage(tabId, { action: "NAVI_GET_HIDDEN" })
    return
  } catch {
    /* not loaded yet */
  }
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["contents/widget.tsx-loader.js"]
    })
  } catch {
    // Plasmo hashes filenames — fall through; caller will show a clear error.
  }
}

export async function sendToActiveTab<T = unknown>(
  message: TabAgentMessage,
  tabId?: number | null
): Promise<T> {
  const id = tabId ?? (await activeTabId())
  if (id == null) {
    throw new Error("Aucun onglet actif. Ouvre une page http(s) (pas chrome://).")
  }

  const tab = await chrome.tabs.get(id)
  if (isRestrictedUrl(tab.url)) {
    throw new Error(
      "Navi ne peut pas agir sur cette page (chrome://, Web Store, nouvel onglet). Ouvre google.com ou un site http(s)."
    )
  }

  const trySend = () =>
    new Promise<T>((resolve, reject) => {
      chrome.tabs.sendMessage(id, message, (response) => {
        const err = chrome.runtime.lastError
        if (err) {
          reject(new Error(err.message))
          return
        }
        if (response?.ok === false) {
          reject(new Error(response.error || "Échec onglet"))
          return
        }
        resolve((response?.data ?? response) as T)
      })
    })

  try {
    return await trySend()
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    if (/Receiving end does not exist|Could not establish connection/i.test(msg)) {
      await ensureContentScript(id)
      try {
        return await trySend()
      } catch {
        throw new Error(
          "Pas de connexion avec la page. Recharge l’onglet (F5), puis rouvre le panneau Navi. Évite chrome:// et le nouvel onglet."
        )
      }
    }
    throw e instanceof Error ? e : new Error(msg)
  }
}

export async function getActiveTab(): Promise<chrome.tabs.Tab | null> {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true })
  return tabs[0] ?? null
}

/** Guess a destination URL from a French/English user message (same tab, no new window). */
export function guessSiteUrlFromMessage(message: string): string | null {
  const m = message.trim()
  const explicit = m.match(/https?:\/\/[^\s]+/i)
  if (explicit) return explicit[0].replace(/[.,);]+$/, "")

  const known: Array<[RegExp, string]> = [
    [/\bboulanger\b/i, "https://www.boulanger.com/"],
    [/\bdarty\b/i, "https://www.darty.com/"],
    [/\bfnac\b/i, "https://www.fnac.com/"],
    [/\bamazon\b/i, "https://www.amazon.fr/"],
    [/\bcdiscount\b/i, "https://www.cdiscount.com/"],
    [/\bleclerc\b|\be\.leclerc\b/i, "https://www.e.leclerc/"],
    [/\bgoogle\b/i, "https://www.google.com/"],
    [/\bwikipedia\b/i, "https://fr.wikipedia.org/"],
    [/\byoutube\b/i, "https://www.youtube.com/"],
    [/\btunisiebooking\b/i, "https://www.tunisiebooking.com/"]
  ]
  for (const [re, url] of known) {
    if (re.test(m)) return url
  }

  const domain = m.match(
    /(?:sur|sur le site|sur le site de|va sur|ouvre|open)\s+(?:le site\s+)?([a-z0-9-]+(?:\.[a-z]{2,})+)/i
  )
  if (domain?.[1]) {
    const host = domain[1].toLowerCase()
    if (!host.includes(".")) return `https://www.${host}.com/`
    return `https://${host}/`
  }
  return null
}

export async function navigateActiveTab(url: string, timeoutMs = 20000): Promise<number> {
  const tab = await getActiveTab()
  if (tab?.id == null) throw new Error("Aucun onglet actif.")
  const tabId = tab.id
  await chrome.tabs.update(tabId, { url })
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    await new Promise((r) => setTimeout(r, 400))
    const t = await chrome.tabs.get(tabId)
    if (t.status === "complete" && t.url && !isRestrictedUrl(t.url)) {
      // Give the content script a moment to inject.
      await new Promise((r) => setTimeout(r, 600))
      return tabId
    }
  }
  return tabId
}

/**
 * If the active tab is restricted (new tab / chrome://) but the user named a site,
 * navigate that same tab to the site first.
 */
export async function ensureBrowsableTab(message: string): Promise<{
  navigated: boolean
  url: string | null
}> {
  const tab = await getActiveTab()
  if (!tab) return { navigated: false, url: null }
  if (!isRestrictedUrl(tab.url)) return { navigated: false, url: tab.url || null }

  const dest = guessSiteUrlFromMessage(message)
  if (!dest) {
    throw new Error(
      "Tu es sur le nouvel onglet Chrome. Ouvre un site (ex. boulanger.com), ou dis « va sur boulanger.com et cherche… »."
    )
  }
  await navigateActiveTab(dest)
  return { navigated: true, url: dest }
}

export async function tabSnapshot(tabId?: number | null): Promise<PageSnapshot> {
  return sendToActiveTab<PageSnapshot>({ action: "NAVI_SNAPSHOT" }, tabId)
}

export async function tabExecute(
  payload: Record<string, unknown>,
  tabId?: number | null
): Promise<ActionResult> {
  return sendToActiveTab<ActionResult>({ action: "NAVI_EXECUTE", payload }, tabId)
}

export async function tabSetAdaptMode(mode: AdaptationMode, tabId?: number | null) {
  return sendToActiveTab({ action: "NAVI_ADAPT_SET_MODE", mode }, tabId)
}

export async function tabApplyAdapt(
  adaptation: Record<string, unknown> | null,
  tabId?: number | null
) {
  return sendToActiveTab({ action: "NAVI_ADAPT_APPLY", adaptation }, tabId)
}

export async function tabHiddenSelectors(tabId?: number | null): Promise<string[]> {
  return sendToActiveTab<string[]>({ action: "NAVI_GET_HIDDEN" }, tabId)
}

export async function persistAgentSession(state: unknown) {
  try {
    await chrome.storage.session.set({ navi_agent_session: state })
  } catch {
    await chrome.storage.local.set({ navi_agent_session: state })
  }
}

export async function loadAgentSession<T = unknown>(): Promise<T | null> {
  try {
    const s = await chrome.storage.session.get("navi_agent_session")
    if (s.navi_agent_session != null) return s.navi_agent_session as T
  } catch {
    /* session may be unavailable */
  }
  const l = await chrome.storage.local.get("navi_agent_session")
  return (l.navi_agent_session as T) || null
}

export async function clearAgentSession() {
  try {
    await chrome.storage.session.remove("navi_agent_session")
  } catch {
    /* ignore */
  }
  await chrome.storage.local.remove("navi_agent_session")
}
