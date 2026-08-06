import type { PlasmoCSConfig } from "plasmo"

import { pageExtract } from "~lib/pageBridge"
import { storage } from "~lib/storage"

export const config: PlasmoCSConfig = {
  matches: ["<all_urls>"],
  exclude_matches: ["*://chrome.google.com/*"]
}

const FULLY_BAD_PER_MINUTE = {
  tapMiss: 3.0,
  pinchZoom: 2.0,
  scrollHesitation: 3.0
}
const FLUSH_ACTIVE_MS = 2 * 60 * 1000
const MIN_SESSION_MS = 20_000
const CORRECTIVE_MS = 400

let activeMs = 0
let lastActiveAt = Date.now()
let windowStart = Date.now()
const counts = { tapMiss: 0, pinchZoom: 0, scrollHesitation: 0 }
let lastClickAt = 0
let lastClickMiss = false
let scrollIdleTimer: ReturnType<typeof setTimeout> | null = null
let scrolling = false
let lastTouchDist: number | null = null

function tickActive() {
  const now = Date.now()
  if (document.visibilityState === "visible") activeMs += now - lastActiveAt
  lastActiveAt = now
}

function isInteractive(el: Element | null): boolean {
  if (!el || el === document.body || el === document.documentElement) return false
  const tag = (el.tagName || "").toLowerCase()
  if (["a", "button", "input", "select", "textarea", "label", "summary"].includes(tag))
    return true
  if ((el as HTMLElement).isContentEditable) return true
  const role = el.getAttribute("role")
  if (role && /button|link|menuitem|tab|checkbox|radio|option/.test(role)) return true
  return false
}

function rateScore(count: number, minutes: number, key: keyof typeof FULLY_BAD_PER_MINUTE) {
  const ref = FULLY_BAD_PER_MINUTE[key]
  if (!ref || minutes <= 0) return null
  return Math.round(Math.max(0, Math.min(1, count / minutes / ref)) * 1000) / 1000
}

async function maybeFlush() {
  tickActive()
  if (activeMs < FLUSH_ACTIVE_MS) return
  if (Date.now() - windowStart < MIN_SESSION_MS) return
  const consent = (await storage.get("navi_detect_consent")) !== false
  if (!consent) return

  const minutes = activeMs / 60000
  const capabilities: Array<{ name: string; value: number; trend: string }> = []
  const mistap = rateScore(counts.tapMiss, minutes, "tapMiss")
  const zoom = rateScore(counts.pinchZoom, minutes, "pinchZoom")
  const hesitation = rateScore(counts.scrollHesitation, minutes, "scrollHesitation")
  if (mistap != null) capabilities.push({ name: "mistap_rate", value: mistap, trend: "stable" })
  if (zoom != null) {
    capabilities.push({ name: "zoom_rate", value: zoom, trend: "stable" })
    capabilities.push({ name: "visual_zoom_reliance", value: zoom, trend: "stable" })
  }
  if (hesitation != null)
    capabilities.push({ name: "hesitation_rate", value: hesitation, trend: "stable" })

  if (capabilities.length) {
    let extract: ReturnType<typeof pageExtract> | undefined
    try {
      extract = pageExtract()
    } catch {
      extract = undefined
    }
    chrome.runtime.sendMessage({
      action: "NAVI_SYNC_CAPABILITIES",
      capabilities,
      page_extract: extract
    })
  }
  counts.tapMiss = 0
  counts.pinchZoom = 0
  counts.scrollHesitation = 0
  activeMs = 0
  windowStart = Date.now()
  lastActiveAt = Date.now()
}

document.addEventListener(
  "click",
  (ev) => {
    tickActive()
    const now = Date.now()
    const target = ev.target as Element | null
    const interactive =
      isInteractive(target) ||
      isInteractive(target?.closest?.("a,button,input,select,textarea,[role]") || null)
    if (!interactive) {
      counts.tapMiss += 1
      lastClickMiss = true
    } else if (lastClickMiss && now - lastClickAt < CORRECTIVE_MS) {
      lastClickMiss = false
    } else {
      lastClickMiss = false
    }
    lastClickAt = now
    void maybeFlush()
  },
  true
)

document.addEventListener(
  "wheel",
  (ev) => {
    tickActive()
    if (ev.ctrlKey || ev.metaKey) {
      counts.pinchZoom += 1
      void maybeFlush()
    }
  },
  { passive: true, capture: true }
)

document.addEventListener(
  "touchmove",
  (ev) => {
    tickActive()
    if (ev.touches.length >= 2) {
      const dx = ev.touches[0].clientX - ev.touches[1].clientX
      const dy = ev.touches[0].clientY - ev.touches[1].clientY
      const dist = Math.hypot(dx, dy)
      if (lastTouchDist != null && Math.abs(dist - lastTouchDist) > 8) {
        counts.pinchZoom += 1
        void maybeFlush()
      }
      lastTouchDist = dist
    } else {
      lastTouchDist = null
    }
  },
  { passive: true, capture: true }
)

document.addEventListener(
  "scroll",
  () => {
    tickActive()
    scrolling = true
    if (scrollIdleTimer) clearTimeout(scrollIdleTimer)
    scrollIdleTimer = setTimeout(() => {
      if (scrolling) {
        counts.scrollHesitation += 1
        scrolling = false
        void maybeFlush()
      }
    }, 280)
  },
  { passive: true, capture: true }
)

setInterval(() => void maybeFlush(), 15000)
