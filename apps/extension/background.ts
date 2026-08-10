import { syncCapabilities } from "~lib/api"
import { storage } from "~lib/storage"

chrome.runtime.onInstalled.addListener(() => {
  void storage.set("navi_detect_consent", true)
  if (chrome.sidePanel?.setPanelBehavior) {
    // Prefer floating widget; side panel remains available via message.
    void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false })
  }
})

function broadcast(action: string, extra: Record<string, unknown> = {}) {
  chrome.tabs.query({}, (tabs) => {
    for (const tab of tabs) {
      if (tab.id != null) {
        chrome.tabs.sendMessage(tab.id, { action, ...extra }, () => void chrome.runtime.lastError)
      }
    }
  })
}

async function openSidePanel(tabId?: number) {
  try {
    if (tabId != null && chrome.sidePanel?.open) {
      await chrome.sidePanel.open({ tabId })
      return
    }
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true })
    const id = tabs[0]?.id
    if (id != null && chrome.sidePanel?.open) {
      await chrome.sidePanel.open({ tabId: id })
    }
  } catch (e) {
    console.warn("[navi] sidePanel open failed", e)
  }
}

chrome.commands.onCommand.addListener((command) => {
  if (command === "toggle-widget") {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const id = tabs[0]?.id
      if (id != null) chrome.tabs.sendMessage(id, { action: "NAVI_TOGGLE_WIDGET" })
    })
  }
})

chrome.action?.onClicked?.addListener((tab) => {
  if (tab.id != null) {
    chrome.tabs.sendMessage(tab.id, { action: "NAVI_OPEN_WIDGET" }, () => {
      if (chrome.runtime.lastError) void openSidePanel(tab.id)
    })
  }
})

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.action === "NAVI_WAKE_SET") {
    broadcast("NAVI_WAKE_SET", { enabled: !!message.enabled })
    sendResponse({ ok: true })
    return true
  }

  if (message?.action === "NAVI_OPEN_WIDGET" || message?.action === "NAVI_TOGGLE_WIDGET") {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const id = tabs[0]?.id
      if (id != null) {
        chrome.tabs.sendMessage(
          id,
          { action: message.action === "NAVI_TOGGLE_WIDGET" ? "NAVI_TOGGLE_WIDGET" : "NAVI_OPEN_WIDGET" },
          () => void chrome.runtime.lastError
        )
      }
    })
    sendResponse({ ok: true })
    return true
  }

  if (message?.action === "NAVI_OPEN_SIDE_PANEL") {
    void openSidePanel(sender.tab?.id).then(() => sendResponse({ ok: true }))
    return true
  }

  if (message?.action === "NAVI_OPEN_ONBOARDING") {
    void (async () => {
      await storage.set("navi_open_onboarding", true)
      await openSidePanel(sender.tab?.id)
      chrome.runtime.sendMessage({ action: "NAVI_OPEN_ONBOARDING" }, () =>
        void chrome.runtime.lastError
      )
      sendResponse({ ok: true })
    })()
    return true
  }

  if (message?.action === "NAVI_SYNC_CAPABILITIES") {
    void (async () => {
      try {
        const result = (await syncCapabilities(
          message.capabilities || [],
          message.page_extract
        )) as {
          adaptation_proposed?: boolean
          profile_id?: string
        }
        const tabId = sender.tab?.id
        if (tabId != null) {
          chrome.tabs.sendMessage(
            tabId,
            { action: "NAVI_ADAPTATION_REFRESH", result },
            () => void chrome.runtime.lastError
          )
        } else {
          broadcast("NAVI_ADAPTATION_REFRESH", { result })
        }
        sendResponse({ ok: true, result })
      } catch (e) {
        sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e) })
      }
    })()
    return true
  }

  // Persist agent session from sidepanel when SW is alive
  if (message?.action === "NAVI_PERSIST_AGENT") {
    void (async () => {
      try {
        await chrome.storage.session.set({ navi_agent_session: message.state ?? null })
      } catch {
        await chrome.storage.local.set({ navi_agent_session: message.state ?? null })
      }
      sendResponse({ ok: true })
    })()
    return true
  }
})
