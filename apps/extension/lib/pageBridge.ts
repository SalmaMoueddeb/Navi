/**
 * Page snapshot + closed-vocab action executor for Agent8 /browser/plan steps.
 * Runs in the active tab (content-script world).
 */

export type PageRef = {
  ref: string
  tag: string
  role?: string
  text: string
  label: string
  href?: string
  type?: string
  customHost?: boolean
  options?: string[]
}

export type PageSnapshot = {
  url: string
  title: string
  text: string
  html: string
  refs: PageRef[]
  scrollY: number
  scrollHeight: number
  viewportHeight: number
  fingerprint?: string
}

export type PageExtract = {
  url: string
  title: string
  main_content_text: string
  headings: string[]
}

export type ActionResult = {
  ok: boolean
  detail?: string
  effect?: "navigation" | "dom_change" | "value_change" | "visual_change" | "no_effect" | string
  changed?: boolean
}

export type AdaptationMode = "off" | "assist" | "agent_safe"

const MAX_REFS = 120
const MAX_TEXT = 8000
const STYLE_ID = "navi-page-adaptation"
const HIGHLIGHT_ID = "navi-action-highlight"
const AGENT_SAFE_ATTR = "data-navi-agent-safe"
const COLORBLIND_SVG_ID = "navi-colorblind-filters"
const COLORBLIND_FILTER_IDS: Record<string, string> = {
  protanopia: "navi-cb-protanopia",
  deuteranopia: "navi-cb-deuteranopia",
  tritanopia: "navi-cb-tritanopia"
}

/** Appends the (hidden, one-time) SVG <filter> defs colorblind CSS filters reference by id. */
function ensureColorblindFilters() {
  if (document.getElementById(COLORBLIND_SVG_ID)) return
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg")
  svg.id = COLORBLIND_SVG_ID
  svg.setAttribute("aria-hidden", "true")
  svg.style.cssText = "position:absolute;width:0;height:0;overflow:hidden;"
  svg.innerHTML = `
    <filter id="${COLORBLIND_FILTER_IDS.protanopia}">
      <feColorMatrix type="matrix" values="0.567,0.433,0,0,0 0.558,0.442,0,0,0 0,0.242,0.758,0,0 0,0,0,1,0" />
    </filter>
    <filter id="${COLORBLIND_FILTER_IDS.deuteranopia}">
      <feColorMatrix type="matrix" values="0.625,0.375,0,0,0 0.7,0.3,0,0,0 0,0.3,0.7,0,0 0,0,0,1,0" />
    </filter>
    <filter id="${COLORBLIND_FILTER_IDS.tritanopia}">
      <feColorMatrix type="matrix" values="0.95,0.05,0,0,0 0,0.433,0.567,0,0 0,0.475,0.525,0,0 0,0,0,1,0" />
    </filter>
  `
  document.documentElement.appendChild(svg)
}

let lastFullAdaptation: Record<string, unknown> | null = null
let adaptationMode: AdaptationMode = "assist"

function visible(el: Element): boolean {
  const style = window.getComputedStyle(el)
  if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
    return false
  }
  const rect = el.getBoundingClientRect()
  return rect.width > 0 && rect.height > 0
}

function labelFor(el: Element): string {
  const html = el as HTMLElement
  const aria = html.getAttribute?.("aria-label")
  if (aria?.trim()) return aria.trim().slice(0, 120)
  const ph = (el as HTMLInputElement).placeholder
  if (ph?.trim()) return ph.trim().slice(0, 120)
  const text = (el.textContent || "").replace(/\s+/g, " ").trim()
  return text.slice(0, 120)
}

function isNativeField(el: Element): boolean {
  return (
    el instanceof HTMLInputElement ||
    el instanceof HTMLTextAreaElement ||
    el instanceof HTMLSelectElement
  )
}

function isRoleFillable(el: Element): boolean {
  const role = (el.getAttribute("role") || "").toLowerCase()
  return role === "textbox" || role === "searchbox" || role === "combobox"
}

function collectFromRoot(
  root: Document | ShadowRoot | Element,
  selectors: string,
  out: Element[],
  seen: Set<Element>,
  budget: number
) {
  try {
    const nodes = root.querySelectorAll(selectors)
    for (const node of Array.from(nodes)) {
      if (seen.has(node) || !visible(node)) continue
      seen.add(node)
      out.push(node)
      if (out.length >= budget) return
      const sr = (node as HTMLElement).shadowRoot
      if (sr) collectFromRoot(sr, selectors, out, seen, budget)
    }
  } catch {
    /* ignore */
  }
}

function findTypeableNear(host: Element | null): HTMLElement | null {
  if (!host) return null
  const selectors =
    'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="checkbox"]):not([type="radio"]), textarea, [contenteditable="true"], [role="textbox"], [role="searchbox"], [role="combobox"]'
  const roots: Array<Element | ShadowRoot | Document> = [host]
  if ((host as HTMLElement).shadowRoot) roots.push((host as HTMLElement).shadowRoot!)
  for (const root of roots) {
    try {
      const found = root.querySelectorAll(selectors)
      for (const node of Array.from(found)) {
        if (visible(node)) return node as HTMLElement
      }
    } catch {
      /* ignore */
    }
  }
  try {
    const global = document.querySelectorAll(selectors)
    for (const node of Array.from(global)) {
      if (visible(node)) return node as HTMLElement
    }
  } catch {
    /* ignore */
  }
  return null
}

function writeInto(el: HTMLElement, text: string): boolean {
  const value = String(text ?? "")
  try {
    el.focus()
  } catch {
    /* ignore */
  }
  const view = (el.ownerDocument && el.ownerDocument.defaultView) || window
  const isTextarea = el instanceof view.HTMLTextAreaElement
  const isInput = el instanceof view.HTMLInputElement

  if (el.isContentEditable || isRoleFillable(el)) {
    if (!(isInput || isTextarea)) {
      el.textContent = value
      el.dispatchEvent(new Event("input", { bubbles: true }))
      el.dispatchEvent(new Event("change", { bubbles: true }))
      return (el.textContent || "").length > 0 || value.length === 0
    }
  }

  const proto = isTextarea
    ? view.HTMLTextAreaElement.prototype
    : isInput
      ? view.HTMLInputElement.prototype
      : null
  const setter = proto ? Object.getOwnPropertyDescriptor(proto, "value") : null

  if (setter?.set) {
    setter.set.call(el, value)
  } else if (isInput || isTextarea || typeof (el as HTMLInputElement).value === "string") {
    ;(el as HTMLInputElement).value = value
  } else {
    return false
  }

  el.dispatchEvent(new Event("input", { bubbles: true }))
  el.dispatchEvent(new Event("change", { bubbles: true }))
  try {
    el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Unidentified" }))
    el.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, key: "Unidentified" }))
  } catch {
    /* ignore */
  }
  const current = (el as HTMLInputElement).value ?? el.textContent ?? ""
  return String(current).length > 0 || value.length === 0
}

async function typeInto(el: HTMLElement, value: string): Promise<ActionResult> {
  if (isNativeField(el) || el.isContentEditable || isRoleFillable(el)) {
    const ok = writeInto(el, value)
    return ok
      ? { ok: true, changed: true, effect: "value_change" }
      : { ok: false, detail: "not fillable" }
  }

  try {
    realClick(el)
  } catch {
    /* ignore */
  }
  await new Promise((r) => setTimeout(r, 120))
  const nested = findTypeableNear(el)
  if (nested && writeInto(nested, value)) {
    return { ok: true, detail: "via_custom_host", changed: true, effect: "value_change" }
  }

  const fallback = findTypeableNear(document.body)
  if (fallback && fallback !== el && writeInto(fallback, value)) {
    return { ok: true, detail: "via_fallback_field", changed: true, effect: "value_change" }
  }
  return { ok: false, detail: "not fillable" }
}

function pressEnter(el: HTMLElement) {
  const view = (el.ownerDocument && el.ownerDocument.defaultView) || window
  try {
    el.focus()
  } catch {
    /* ignore */
  }
  const KE = view.KeyboardEvent || KeyboardEvent
  const opts = {
    key: "Enter",
    code: "Enter",
    keyCode: 13,
    which: 13,
    bubbles: true,
    cancelable: true
  }
  try {
    el.dispatchEvent(new KE("keydown", opts))
    el.dispatchEvent(new KE("keypress", opts))
    el.dispatchEvent(new KE("keyup", opts))
  } catch {
    /* ignore */
  }
}

/**
 * Agent8 / browser_use style activation: pointer → mouse → native click().
 * Same-tab DOM only (no Playwright spawn).
 */
function realClick(el: HTMLElement, point?: { x: number; y: number } | null) {
  const box = el.getBoundingClientRect()
  const cx = point && typeof point.x === "number" ? point.x : box.left + box.width / 2
  const cy = point && typeof point.y === "number" ? point.y : box.top + box.height / 2
  const shared: MouseEventInit = {
    bubbles: true,
    cancelable: true,
    composed: true,
    clientX: cx,
    clientY: cy,
    button: 0,
    buttons: 1,
    view: window
  }
  try {
    el.focus()
  } catch {
    /* ignore */
  }
  const pointer = { pointerId: 1, pointerType: "mouse" as const, isPrimary: true }
  try {
    el.dispatchEvent(new PointerEvent("pointerdown", { ...shared, ...pointer }))
  } catch {
    /* ignore */
  }
  try {
    el.dispatchEvent(new MouseEvent("mousedown", shared))
  } catch {
    /* ignore */
  }
  try {
    el.dispatchEvent(
      new PointerEvent("pointerup", { ...shared, ...pointer, buttons: 0 })
    )
  } catch {
    /* ignore */
  }
  try {
    el.dispatchEvent(new MouseEvent("mouseup", { ...shared, buttons: 0 }))
  } catch {
    /* ignore */
  }
  try {
    el.click()
  } catch {
    /* ignore */
  }
}

function readAriaChecked(el: Element | null): string | null {
  if (!el) return null
  try {
    return el.getAttribute("aria-checked") || el.getAttribute("aria-selected")
  } catch {
    return null
  }
}

function forceDetailsOpen(el: HTMLElement) {
  try {
    const details = el.closest?.("details") as HTMLDetailsElement | null
    const sumTag = String(el.tagName || "").toLowerCase()
    const sumText = ((el.innerText || el.textContent || "") + "").replace(/\s+/g, " ").trim()
    if (
      details &&
      sumTag === "summary" &&
      /^(marque|brand|trier\s+par|prix|price|filtre|filter)\b/i.test(sumText)
    ) {
      if (!details.open) details.open = true
    }
  } catch {
    /* ignore */
  }
}

export function highlightRef(ref?: string) {
  document.getElementById(HIGHLIGHT_ID)?.remove()
  if (!ref) return
  const el = document.querySelector(`[data-navi-ref="${ref}"]`) as HTMLElement | null
  if (!el) return
  const rect = el.getBoundingClientRect()
  const box = document.createElement("div")
  box.id = HIGHLIGHT_ID
  Object.assign(box.style, {
    position: "fixed",
    left: `${Math.max(0, rect.left - 3)}px`,
    top: `${Math.max(0, rect.top - 3)}px`,
    width: `${rect.width + 6}px`,
    height: `${rect.height + 6}px`,
    border: "3px solid #3FB99E",
    borderRadius: "8px",
    boxShadow: "0 0 0 2px #FFFFFF",
    pointerEvents: "none",
    zIndex: "2147483645",
    background: "transparent"
  })
  document.documentElement.appendChild(box)
  window.setTimeout(() => box.remove(), 1600)
}

function fingerprintFrom(snap: {
  url: string
  title: string
  text: string
  scrollY: number
  refs: PageRef[]
}): string {
  const refSig = snap.refs
    .slice(0, 24)
    .map((r) => `${r.ref}:${r.tag}:${(r.label || "").slice(0, 24)}`)
    .join("|")
  return `${snap.url}#${snap.title.slice(0, 80)}#${snap.scrollY}#${snap.text.slice(0, 200)}#${refSig}`
}

export function snapshotPage(): PageSnapshot {
  document.querySelectorAll("[data-navi-ref]").forEach((n) => n.removeAttribute("data-navi-ref"))

  const selectors = [
    'input:not([type="hidden"])',
    "textarea",
    "select",
    '[contenteditable="true"]',
    '[role="textbox"]',
    '[role="searchbox"]',
    '[role="combobox"]',
    '[role="option"]',
    '[role="listbox"]',
    "a[href]",
    "button",
    '[role="button"]',
    '[role="link"]',
    "[onclick]",
    "bl-search",
    "[class*='search']",
    "summary"
  ].join(", ")

  const collected: Element[] = []
  const seen = new Set<Element>()
  collectFromRoot(document, selectors, collected, seen, MAX_REFS * 2)

  const refs: PageRef[] = []
  const refSeen = new Set<Element>()

  for (const el of collected) {
    if (refs.length >= MAX_REFS) break
    if (refSeen.has(el)) continue
    refSeen.add(el)

    const target = el as HTMLElement
    let customHost = false
    if (!isNativeField(el) && !target.isContentEditable && !isRoleFillable(el)) {
      const nested = findTypeableNear(el)
      if (nested && nested !== el) {
        customHost = true
        if (!refSeen.has(nested) && refs.length < MAX_REFS) {
          refSeen.add(nested)
          const nref = `e${refs.length + 1}`
          nested.setAttribute("data-navi-ref", nref)
          refs.push({
            ref: nref,
            tag: nested.tagName.toLowerCase(),
            role: nested.getAttribute("role") || undefined,
            text: labelFor(nested),
            label: labelFor(nested),
            type: (nested as HTMLInputElement).type || undefined,
            customHost: false
          })
        }
      } else if (
        /search/i.test(el.tagName) ||
        /search/i.test(el.className?.toString?.() || "") ||
        /search/i.test(el.getAttribute("aria-label") || "")
      ) {
        customHost = true
      }
    }

    const ref = `e${refs.length + 1}`
    target.setAttribute("data-navi-ref", ref)
    const text = labelFor(target)
    const entry: PageRef = {
      ref,
      tag: target.tagName.toLowerCase(),
      role: target.getAttribute("role") || undefined,
      text,
      label: text,
      href: (target as HTMLAnchorElement).href || undefined,
      type: (target as HTMLInputElement).type || undefined,
      customHost: customHost || undefined
    }
    if (target instanceof HTMLSelectElement && target.options) {
      entry.options = Array.from(target.options)
        .map((o) => String(o.text || o.value || "").trim())
        .filter(Boolean)
        .slice(0, 40)
    }
    refs.push(entry)
  }

  const main = document.querySelector("main, article, [role='main']") || document.body
  const text = (main?.textContent || "").replace(/\s+/g, " ").trim().slice(0, MAX_TEXT)
  let html = ""
  try {
    const clone = document.documentElement.cloneNode(true) as HTMLElement
    clone.querySelectorAll("script, style, noscript, iframe").forEach((n) => n.remove())
    clone.querySelectorAll("input, textarea").forEach((n) => {
      ;(n as HTMLInputElement).value = ""
      n.removeAttribute("value")
    })
    html = clone.outerHTML.slice(0, 500_000)
  } catch {
    html = `<html><body>${text}</body></html>`
  }

  const snap: PageSnapshot = {
    url: location.href,
    title: document.title,
    text,
    html,
    refs,
    scrollY: window.scrollY || 0,
    scrollHeight: document.documentElement.scrollHeight || 0,
    viewportHeight: window.innerHeight || 0
  }
  snap.fingerprint = fingerprintFrom(snap)
  return snap
}

export function pageExtract(): PageExtract {
  const headings = Array.from(document.querySelectorAll("h1, h2, h3"))
    .map((h) => (h.textContent || "").replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .slice(0, 12)
  const main = document.querySelector("main, article, [role='main']") || document.body
  return {
    url: location.href,
    title: document.title,
    main_content_text: (main?.textContent || "").replace(/\s+/g, " ").trim().slice(0, 2000),
    headings
  }
}

export function pageFingerprint(): string {
  return snapshotPage().fingerprint || location.href
}

async function selectOn(el: HTMLElement, wantedRaw: string): Promise<ActionResult> {
  const wanted = String(wantedRaw ?? "")
  try {
    el.focus()
  } catch {
    /* ignore */
  }
  if (el.tagName.toLowerCase() === "select" && (el as HTMLSelectElement).options) {
    const sel = el as HTMLSelectElement
    const wantLow = wanted.toLowerCase()
    let matched = false
    for (let i = 0; i < sel.options.length; i++) {
      const opt = sel.options[i]
      const optVal = String(opt.value || "")
      const optText = String(opt.text || "").trim()
      if (
        optVal === wanted ||
        optText === wanted ||
        optText.toLowerCase() === wantLow ||
        optText.toLowerCase().includes(wantLow)
      ) {
        sel.selectedIndex = i
        sel.value = optVal
        matched = true
        break
      }
    }
    if (!matched) sel.value = wanted
  } else {
    writeInto(el, wanted)
  }
  el.dispatchEvent(new Event("change", { bubbles: true }))
  el.dispatchEvent(new Event("input", { bubbles: true }))
  return { ok: true, changed: true, effect: "value_change" }
}

async function openAndPick(el: HTMLElement, wantRaw: string): Promise<ActionResult> {
  const want = String(wantRaw ?? "").trim()
  if (!want) return { ok: false, detail: "empty_value" }
  el.scrollIntoView({ block: "center", behavior: "instant" as ScrollBehavior })
  highlightRef(el.getAttribute("data-navi-ref") || undefined)
  // browser_use select_dropdown_option equivalent: open then pick by label
  realClick(el)
  forceDetailsOpen(el)
  await new Promise((r) => setTimeout(r, 220))

  const wantLow = want.toLowerCase()
  const options = document.querySelectorAll(
    '[role="option"],[role="listbox"] li,[role="listbox"] div,[role="menu"] [role="menuitem"],datalist option,label.facets-items__label,li[role="option"]'
  )
  for (const candidate of Array.from(options)) {
    if (!visible(candidate)) continue
    const label = (candidate.textContent || "").trim().toLowerCase()
    if (!label) continue
    if (label === wantLow || label.includes(wantLow)) {
      realClick(candidate as HTMLElement)
      return { ok: true, detail: "picked", changed: true, effect: "dom_change" }
    }
  }
  return { ok: true, detail: "opened", changed: true, effect: "dom_change" }
}

async function submitOn(el: HTMLElement, hrefBefore: string): Promise<ActionResult> {
  pressEnter(el)
  const form = (el as HTMLInputElement).form || el.closest?.("form")
  if (form) {
    try {
      if (typeof (form as HTMLFormElement).requestSubmit === "function") {
        ;(form as HTMLFormElement).requestSubmit()
      } else {
        ;(form as HTMLFormElement).submit()
      }
    } catch {
      /* Enter may be enough */
    }
  } else {
    const btn = Array.from(
      document.querySelectorAll(
        'button[type="submit"], input[type="submit"], button[aria-label*="search" i], button[aria-label*="recherch" i]'
      )
    ).find(visible) as HTMLElement | undefined
    if (btn) realClick(btn)
  }
  await new Promise((r) => setTimeout(r, 120))
  const nav = location.href !== hrefBefore
  return {
    ok: true,
    changed: nav,
    effect: nav ? "navigation" : "dom_change",
    detail: "submit"
  }
}

async function clickWithEffect(el: HTMLElement, hrefBefore: string): Promise<ActionResult> {
  const expandedBefore = el.getAttribute("aria-expanded")
  const detailsBefore = el.closest?.("details") as HTMLDetailsElement | null
  const detailsOpenBefore = !!(detailsBefore && detailsBefore.open)
  let popupCountBefore = 0
  try {
    popupCountBefore = document.querySelectorAll(
      '[role="listbox"],[role="menu"],[role="listbox"] [role="option"],[aria-expanded="true"]'
    ).length
  } catch {
    /* ignore */
  }
  const radioRoot =
    (el.closest?.('[role="radio"],[role="checkbox"],label') as HTMLElement | null) || el
  const checkedBefore = readAriaChecked(radioRoot)

  realClick(el)
  forceDetailsOpen(el)

  // Custom radios (Boulanger facets): Space/Enter fallback
  if (radioRoot && checkedBefore !== "true" && readAriaChecked(radioRoot) !== "true") {
    try {
      radioRoot.focus()
      radioRoot.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: " ",
          code: "Space",
          keyCode: 32,
          which: 32,
          bubbles: true,
          cancelable: true
        })
      )
      radioRoot.dispatchEvent(
        new KeyboardEvent("keyup", {
          key: " ",
          code: "Space",
          keyCode: 32,
          which: 32,
          bubbles: true,
          cancelable: true
        })
      )
    } catch {
      /* ignore */
    }
  }

  await new Promise((r) => setTimeout(r, 80))
  const urlChanged = location.href !== hrefBefore
  const elementGone = !el.isConnected
  const expandedAfter = el.isConnected ? el.getAttribute("aria-expanded") : null
  const detailsOpenAfter = !!(detailsBefore && detailsBefore.isConnected && detailsBefore.open)
  let popupCountAfter = popupCountBefore
  try {
    popupCountAfter = document.querySelectorAll(
      '[role="listbox"],[role="menu"],[role="listbox"] [role="option"],[aria-expanded="true"]'
    ).length
  } catch {
    /* ignore */
  }
  const menuOpened =
    (expandedBefore !== "true" && expandedAfter === "true") ||
    (!detailsOpenBefore && detailsOpenAfter) ||
    popupCountAfter > popupCountBefore
  const radioSelected = checkedBefore !== "true" && readAriaChecked(radioRoot) === "true"
  const changed = urlChanged || elementGone || menuOpened || radioSelected
  let effect: ActionResult["effect"] = "no_effect"
  if (urlChanged) effect = "navigation"
  else if (elementGone || radioSelected) effect = "dom_change"
  else if (menuOpened) effect = "dom_change"
  else if (changed) effect = "dom_change"
  return { ok: true, changed, effect }
}

export async function executeAction(action: {
  type?: string
  action?: string
  ref?: string
  text?: string
  url?: string
  value?: string
  direction?: string
  amount?: number
}): Promise<ActionResult> {
  const kind = (action.type || action.action || "").toLowerCase()
  const hrefBefore = location.href

  try {
    if (kind === "navigate" || kind === "goto") {
      const url = action.url || action.value || action.text
      if (!url) return { ok: false, detail: "missing url" }
      location.href = url
      return { ok: true, detail: "navigating", changed: true, effect: "navigation" }
    }
    if (kind === "scroll") {
      const dir = (action.direction || "down").toLowerCase()
      const delta =
        typeof action.amount === "number" ? action.amount : Math.round(window.innerHeight * 0.8)
      const beforeY = window.scrollY || 0
      window.scrollBy({ top: dir === "up" ? -delta : delta, behavior: "instant" as ScrollBehavior })
      const moved = Math.abs((window.scrollY || 0) - beforeY) > 4
      return { ok: true, changed: moved, effect: moved ? "visual_change" : "no_effect" }
    }
    if (kind === "wait" || kind === "done" || kind === "ask") {
      return { ok: true, detail: kind, changed: false, effect: "no_effect" }
    }

    const ref = action.ref
    const el = ref
      ? (document.querySelector(`[data-navi-ref="${ref}"]`) as HTMLElement | null)
      : null

    const needsEl = ["click", "type", "fill", "select", "submit", "scrollto", "openandpick"].includes(
      kind
    )
    if (needsEl && !el) return { ok: false, detail: `ref not found: ${ref}` }

    if (el) highlightRef(ref)

    if (kind === "scrollto" && el) {
      el.scrollIntoView({ block: "center", behavior: "instant" as ScrollBehavior })
      return { ok: true, changed: true, effect: "visual_change" }
    }

    if (kind === "click" && el) {
      return clickWithEffect(el, hrefBefore)
    }

    if ((kind === "type" || kind === "fill") && el) {
      const value = action.text ?? action.value ?? ""
      const first = await typeInto(el, value)
      if (first.ok) return first
      const searchish = Array.from(
        document.querySelectorAll(
          '[type="search"], [role="searchbox"], [aria-label*="search" i], [aria-label*="recherch" i], input[name*="search" i], input[placeholder*="search" i], input[placeholder*="recherch" i], bl-search'
        )
      ).find(visible) as HTMLElement | undefined
      if (searchish) {
        try {
          searchish.click()
        } catch {
          /* ignore */
        }
        await new Promise((r) => setTimeout(r, 150))
        const nested = findTypeableNear(searchish) || searchish
        if (await typeInto(nested, value).then((r) => r.ok)) {
          return { ok: true, detail: "recovered_search", changed: true, effect: "value_change" }
        }
      }
      return { ok: false, detail: "not fillable" }
    }

    if (kind === "select" && el) {
      return selectOn(el, action.value ?? action.text ?? "")
    }

    if (kind === "openandpick" && el) {
      return openAndPick(el, action.value ?? action.text ?? "")
    }

    if (kind === "submit" && el) {
      return submitOn(el, hrefBefore)
    }

    return { ok: false, detail: `unknown action ${kind}` }
  } catch (e) {
    return { ok: false, detail: e instanceof Error ? e.message : String(e) }
  }
}

/** @deprecated use applyPageAdaptation */
export function applyChromeAdaptation(adaptation: Record<string, unknown>) {
  applyPageAdaptation(adaptation)
}

export function getAdaptationMode(): AdaptationMode {
  return adaptationMode
}

export function setAdaptationMode(mode: AdaptationMode) {
  adaptationMode = mode
  if (mode === "off") {
    clearPageAdaptation()
    return
  }
  if (mode === "agent_safe") {
    applyPageAdaptation(lastFullAdaptation, { agentSafe: true })
    return
  }
  if (lastFullAdaptation) applyPageAdaptation(lastFullAdaptation, { agentSafe: false })
}

export function applyPageAdaptation(
  adaptation: Record<string, unknown> | null | undefined,
  opts: { agentSafe?: boolean } = {}
) {
  if (!adaptation || typeof adaptation !== "object") return
  lastFullAdaptation = adaptation
  if (adaptationMode === "off") {
    clearPageAdaptation()
    return
  }

  const agentSafe = opts.agentSafe ?? adaptationMode === "agent_safe"
  const chunks: string[] = []
  const font = Number(adaptation.fontScale)
  if (Number.isFinite(font) && font > 0 && font !== 1) {
    const pct = Math.round(100 * font)
    chunks.push(`html { font-size: ${pct}% !important; }`)
    chunks.push(
      `body, p, li, span, a, button, input, textarea, label { font-size: inherit !important; }`
    )
    document.documentElement.style.setProperty("--aui-font-scale", String(font))
  }
  if (adaptation.contrast === "high") {
    chunks.push(`body { filter: contrast(1.18) !important; }`)
  }
  if (Number(adaptation.minTouchTarget) >= 44) {
    chunks.push(
      `a, button, input, select, [role="button"], [role="link"] { min-height: 48px !important; min-width: 44px !important; }`
    )
  }
  if (adaptation.bigTargets) {
    chunks.push(
      `button, a, input, select, [role="button"] { min-width: 60px !important; min-height: 60px !important; padding: 15px !important; margin: 10px !important; font-size: 18px !important; }`
    )
  }
  if (adaptation.reduceMotion || adaptation.pacing === "slow") {
    chunks.push(
      `*, *::before, *::after { animation: none !important; transition: none !important; scroll-behavior: auto !important; }`
    )
  }
  if (adaptation.contrastTheme === "bw") {
    chunks.push(
      `* { background-color: #000 !important; color: #fff !important; border-color: #fff !important; }`,
      `a { color: #ff0 !important; text-decoration: underline !important; }`
    )
  } else if (adaptation.contrastTheme === "yellow") {
    chunks.push(
      `* { background-color: #000 !important; color: #ff0 !important; border-color: #ff0 !important; }`,
      `a { color: #0ff !important; text-decoration: underline !important; }`
    )
  }
  if (adaptation.colorblindFilter) {
    ensureColorblindFilters()
    const filterId = COLORBLIND_FILTER_IDS[adaptation.colorblindFilter as string]
    if (filterId) chunks.push(`html { filter: url(#${filterId}) !important; }`)
  }
  if (adaptation.hideImages) {
    chunks.push(`img, picture, video, svg:not(#${COLORBLIND_SVG_ID} *) { visibility: hidden !important; }`)
  }
  if (adaptation.dyslexiaFont) {
    // No @font-face / CDN font here on purpose (see design-tokens.css) — falls back to a
    // rounded, high-legibility system stack rather than fetching a third-party webfont.
    chunks.push(
      `body, p, li, span, a, button, input, textarea, label, h1, h2, h3 { font-family: "OpenDyslexic", "Comic Sans MS", "Atkinson Hyperlegible", Verdana, sans-serif !important; letter-spacing: 0.04em !important; word-spacing: 0.08em !important; }`
    )
  }
  if (adaptation.focusMode) {
    chunks.push(
      `aside, nav, header, footer, iframe, [class*="banner"], [class*="ad-"], [id*="ad-"] { display: none !important; }`,
      `img, video, canvas { filter: grayscale(100%) opacity(30%) !important; }`,
      `body { max-width: 900px !important; margin: 0 auto !important; }`
    )
  }
  if (adaptation.lectureMode) {
    chunks.push(
      `body { background-color: #FAF0E6 !important; color: #2C2C2C !important; font-family: Georgia, serif !important; }`,
      `aside, nav, iframe, header, footer, [class*="ad-"] { display: none !important; }`,
      `p, article { font-size: 21px !important; line-height: 1.85 !important; max-width: 780px !important; margin: 20px auto !important; }`
    )
  }
  if (adaptation.darkMode) {
    chunks.push(
      `html { filter: invert(1) hue-rotate(180deg) !important; }`,
      `img, picture, video, svg, iframe, canvas { filter: invert(1) hue-rotate(180deg) !important; }`
    )
  }

  const page =
    (adaptation.page_adaptation as Record<string, unknown> | undefined) ||
    (adaptation.pageAdaptation as Record<string, unknown> | undefined) ||
    {}

  const cssOverrides = page.cssOverrides || adaptation.cssOverrides
  if (typeof cssOverrides === "string" && cssOverrides.trim() && !agentSafe) {
    chunks.push(cssOverrides.slice(0, 8000))
  }

  const hides =
    (page.elementsToHideSelectors as unknown) || adaptation.elementsToHideSelectors
  const hiddenSelectors: string[] = []
  if (Array.isArray(hides) && !agentSafe) {
    const safe = hides
      .map((s) => String(s).trim())
      .filter(
        (s) =>
          s &&
          !/^(html|body|main|h1|p|a|button|input|form)$/i.test(s) &&
          !s.includes("@") &&
          s.length < 120
      )
      .slice(0, 40)
    hiddenSelectors.push(...safe)
    if (safe.length) {
      chunks.push(`${safe.join(", ")} { display: none !important; }`)
    }
  }

  if (page.layout && typeof page.layout === "object" && !agentSafe) {
    const layout = page.layout as Record<string, unknown>
    if (layout.increasedSpacing) {
      chunks.push(
        `p, li, h1, h2, h3 { line-height: 1.7 !important; margin-bottom: 0.6em !important; }`
      )
    }
    if (layout.largeButtons) {
      chunks.push(
        `button, [role="button"], input[type="submit"] { padding: 12px 18px !important; font-size: 1.05em !important; }`
      )
    }
  }

  let style = document.getElementById(STYLE_ID) as HTMLStyleElement | null
  if (!style) {
    style = document.createElement("style")
    style.id = STYLE_ID
    document.documentElement.appendChild(style)
  }
  style.textContent = chunks.join("\n")
  if (agentSafe) document.documentElement.setAttribute(AGENT_SAFE_ATTR, "1")
  else document.documentElement.removeAttribute(AGENT_SAFE_ATTR)

  ;(window as unknown as { __naviHiddenSelectors?: string[] }).__naviHiddenSelectors =
    hiddenSelectors
}

export function getHiddenSelectors(): string[] {
  return (window as unknown as { __naviHiddenSelectors?: string[] }).__naviHiddenSelectors || []
}

/**
 * Explicit accessibility phrases ("small text", "dyslexie", "mode sombre"...) mapped
 * directly to an adaptation patch, applied instantly client-side — no LLM round-trip.
 * Complements (does not replace) the profile-driven proposal flow.
 */
const ACCESSIBILITY_INTENT_PATTERNS: Array<[Record<string, unknown>, RegExp]> = [
  [{ fontScale: 1.35 }, /small text|petit texte|cant see|can'?t see|bigger text|larger font|agrandir texte|zoomer/i],
  [{ fontScale: 0.85 }, /smaller text|texte plus petit|reduire texte/i],
  [{ contrastTheme: "yellow" }, /contraste jaune|yellow contrast|jaune noir/i],
  [{ contrastTheme: "bw" }, /high contrast|haut contraste|noir blanc|(?<!low )\bcontrast\b/i],
  [{ colorblindFilter: "protanopia" }, /protanopie|protanopia|daltonien rouge/i],
  [{ colorblindFilter: "deuteranopia" }, /deuteranopie|deuteranopia|daltonien vert/i],
  [{ colorblindFilter: "tritanopia" }, /tritanopia|tritanopie|daltonien bleu/i],
  [{ hideImages: true }, /hide images|masquer images|cacher images|no images|sans image/i],
  [{ dyslexiaFont: true }, /dyslexia|dyslexie|opendyslexic|police dys|lecture difficile/i],
  [{ focusMode: true }, /focus mode|mode focus|tdah|adhd|pas de distraction|concentrer/i],
  [{ lectureMode: true }, /lecture mode|mode lecture|reading mode|clean page|epurer/i],
  [{ bigTargets: true }, /big buttons|grands boutons|tremblement|parkinson|facile a cliquer|grosses zones/i],
  [{ darkMode: true }, /story mode|storytelling|mode histoire|dark mode|mode sombre/i]
]

const ACCESSIBILITY_RESET = /reset page|reinitialiser page|normal page|page normale|annuler adaptation/i

/**
 * Returns an adaptation patch to merge+apply immediately if `message` contains an explicit
 * accessibility request, `"reset"` if it asks to undo, or null if no match.
 */
export function accessibilityIntentFromMessage(
  message: string
): Record<string, unknown> | "reset" | null {
  if (ACCESSIBILITY_RESET.test(message)) return "reset"
  for (const [patch, pattern] of ACCESSIBILITY_INTENT_PATTERNS) {
    if (pattern.test(message)) return patch
  }
  return null
}

export function clearPageAdaptation() {
  document.getElementById(STYLE_ID)?.remove()
  document.documentElement.removeAttribute(AGENT_SAFE_ATTR)
}

export function suspendAdaptationForAgent() {
  setAdaptationMode("agent_safe")
}

export function restoreAdaptationAssist() {
  setAdaptationMode("assist")
}
