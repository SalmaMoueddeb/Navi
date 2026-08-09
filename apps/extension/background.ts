import { syncCapabilities } from "~lib/api"
import { storage } from "~lib/storage"

chrome.runtime.onInstalled.addListener(() => {
  void storage.set("navi_detect_consent", true)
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

chrome.commands.onCommand.addListener((command) => {
  if (command === "toggle-widget") {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const id = tabs[0]?.id
      if (id != null) chrome.tabs.sendMessage(id, { action: "NAVI_TOGGLE_WIDGET" })
    })
  }
})

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.action === "NAVI_WAKE_SET") {
    broadcast("NAVI_WAKE_SET", { enabled: !!message.enabled })
    sendResponse({ ok: true })
    return true
  }

  if (message?.action === "NAVI_OPEN_WIDGET") {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const id = tabs[0]?.id
      if (id != null) chrome.tabs.sendMessage(id, { action: "NAVI_OPEN_WIDGET" })
    })
    sendResponse({ ok: true })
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
        // Tell content scripts to re-fetch profile / show proposal / re-apply CSS.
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
})
