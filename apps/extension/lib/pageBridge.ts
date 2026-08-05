/**
 * Page snapshot + closed-vocab action executor for Agent8 /browser/plan steps.
 * Injected into the active tab (content script world).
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
}

export type PageExtract = {
  url: string
  title: string
  main_content_text: string
  headings: string[]
}

const MAX_REFS = 80
const MAX_TEXT = 6000
const STYLE_ID = "navi-page-adaptation"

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
  // Nearby in the document (open search overlays).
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
    if (isInput || isTextarea) {
      /* fall through to setter */
    } else {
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

async function typeInto(el: HTMLElement, value: string): Promise<{ ok: boolean; detail?: string }> {
  if (isNativeField(el) || el.isContentEditable || isRoleFillable(el)) {
    const ok = writeInto(el, value)
    return ok ? { ok: true } : { ok: false, detail: "not fillable" }
  }

  // Custom host (e.g. bl-search): click then find a real field.
  try {
    el.click()
  } catch {
    /* ignore */
  }
  await new Promise((r) => setTimeout(r, 120))
  const nested = findTypeableNear(el)
  if (nested && writeInto(nested, value)) return { ok: true, detail: "via_custom_host" }

  // Last recover: first visible search/text field on the page.
  const fallback = findTypeableNear(document.body)
  if (fallback && fallback !== el && writeInto(fallback, value)) {
    return { ok: true, detail: "via_fallback_field" }
  }
  return { ok: false, detail: "not fillable" }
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
    "a[href]",
    "button",
    '[role="button"]',
    '[role="link"]',
    "[onclick]",
    "bl-search",
    "[class*='search']"
  ].join(", ")

  const nodes = Array.from(document.querySelectorAll(selectors)).filter(visible)
  const refs: PageRef[] = []
  const seen = new Set<Element>()

  nodes.slice(0, MAX_REFS).forEach((el) => {
    if (seen.has(el)) return
    seen.add(el)

    // Prefer the real input inside custom hosts for typing.
    const target = el as HTMLElement
    let customHost = false
    if (!isNativeField(el) && !target.isContentEditable && !isRoleFillable(el)) {
      const nested = findTypeableNear(el)
      if (nested && nested !== el) {
        // Keep host if it is the interactive shell, but mark customHost.
        customHost = true
        // Also register the nested field as its own ref when not already queued.
        if (!seen.has(nested) && refs.length < MAX_REFS) {
          seen.add(nested)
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
    refs.push({
      ref,
      tag: target.tagName.toLowerCase(),
      role: target.getAttribute("role") || undefined,
      text,
      label: text,
      href: (target as HTMLAnchorElement).href || undefined,
      type: (target as HTMLInputElement).type || undefined,
      customHost: customHost || undefined
    })
  })

  const main =
    document.querySelector("main, article, [role='main']") || document.body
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
  return {
    url: location.href,
    title: document.title,
    text,
    html,
    refs,
    scrollY: window.scrollY || 0,
    scrollHeight: document.documentElement.scrollHeight || 0,
    viewportHeight: window.innerHeight || 0
  }
}

export function pageExtract(): PageExtract {
  const headings = Array.from(document.querySelectorAll("h1, h2, h3"))
    .map((h) => (h.textContent || "").replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .slice(0, 12)
  const main =
    document.querySelector("main, article, [role='main']") || document.body
  return {
    url: location.href,
    title: document.title,
    main_content_text: (main?.textContent || "").replace(/\s+/g, " ").trim().slice(0, 2000),
    headings
  }
}

export async function executeAction(action: {
  type?: string
  action?: string
  ref?: string
  text?: string
  url?: string
  value?: string
  direction?: string
}): Promise<{ ok: boolean; detail?: string }> {
  const kind = (action.type || action.action || "").toLowerCase()
  try {
    if (kind === "navigate" || kind === "goto") {
      const url = action.url || action.value || action.text
      if (!url) return { ok: false, detail: "missing url" }
      location.href = url
      return { ok: true, detail: "navigating" }
    }
    if (kind === "scroll") {
      const dir = (action.direction || "down").toLowerCase()
      window.scrollBy({
        top: dir === "up" ? -400 : 400,
        behavior: "smooth"
      })
      return { ok: true }
    }
    if (kind === "wait" || kind === "done" || kind === "ask") {
      return { ok: true, detail: kind }
    }
    const ref = action.ref
    const el = ref
      ? (document.querySelector(`[data-navi-ref="${ref}"]`) as HTMLElement | null)
      : null
    if (!el && (kind === "click" || kind === "type" || kind === "fill")) {
      return { ok: false, detail: `ref not found: ${ref}` }
    }
    if (kind === "click" && el) {
      el.focus()
      el.click()
      return { ok: true }
    }
    if ((kind === "type" || kind === "fill") && el) {
      const value = action.text ?? action.value ?? ""
      const first = await typeInto(el, value)
      if (first.ok) return first
      // One automatic recover: click a search-looking control then type.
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
          return { ok: true, detail: "recovered_search" }
        }
      }
      return { ok: false, detail: "not fillable" }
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

export function applyPageAdaptation(adaptation: Record<string, unknown> | null | undefined) {
  if (!adaptation || typeof adaptation !== "object") return

  const chunks: string[] = []
  const font = Number(adaptation.fontScale)
  if (Number.isFinite(font) && font > 0 && font !== 1) {
    const pct = Math.round(100 * font)
    chunks.push(`html { font-size: ${pct}% !important; }`)
    chunks.push(`body, p, li, span, a, button, input, textarea, label { font-size: inherit !important; }`)
    document.documentElement.style.setProperty("--aui-font-scale", String(font))
  }
  if (adaptation.contrast === "high") {
    chunks.push(`body { filter: contrast(1.18) !important; }`)
    chunks.push(`* { color: inherit; }`)
  }
  if (Number(adaptation.minTouchTarget) >= 44) {
    chunks.push(
      `a, button, input, select, [role="button"], [role="link"] { min-height: 48px !important; min-width: 44px !important; }`
    )
  }
  if (adaptation.reduceMotion || adaptation.pacing === "slow") {
    chunks.push(
      `*, *::before, *::after { animation: none !important; transition: none !important; scroll-behavior: auto !important; }`
    )
  }

  const page =
    (adaptation.page_adaptation as Record<string, unknown> | undefined) ||
    (adaptation.pageAdaptation as Record<string, unknown> | undefined) ||
    {}

  const cssOverrides = page.cssOverrides || adaptation.cssOverrides
  if (typeof cssOverrides === "string" && cssOverrides.trim()) {
    chunks.push(cssOverrides.slice(0, 8000))
  }

  const hides =
    (page.elementsToHideSelectors as unknown) || adaptation.elementsToHideSelectors
  if (Array.isArray(hides)) {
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
    if (safe.length) {
      chunks.push(`${safe.join(", ")} { display: none !important; }`)
    }
  }

  if (page.layout && typeof page.layout === "object") {
    const layout = page.layout as Record<string, unknown>
    if (layout.increasedSpacing) {
      chunks.push(`p, li, h1, h2, h3 { line-height: 1.7 !important; margin-bottom: 0.6em !important; }`)
    }
    if (layout.largeButtons) {
      chunks.push(`button, [role="button"], input[type="submit"] { padding: 12px 18px !important; font-size: 1.05em !important; }`)
    }
  }

  let style = document.getElementById(STYLE_ID) as HTMLStyleElement | null
  if (!style) {
    style = document.createElement("style")
    style.id = STYLE_ID
    document.documentElement.appendChild(style)
  }
  style.textContent = chunks.join("\n")
}

export function clearPageAdaptation() {
  document.getElementById(STYLE_ID)?.remove()
}
