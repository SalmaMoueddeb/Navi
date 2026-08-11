/**
 * Applies the same accessibility adaptation tokens used on target pages
 * (see pageBridge.ts's applyPageAdaptation) to Navi's OWN interface —
 * the popup and the widget's chat panel. Without this, a user who turns on
 * bigger text / high contrast / reduced motion gets it on the page Navi is
 * helping them with, but not in Navi's own chat, which defeats the point
 * for anyone who needs it there too.
 *
 * `zoom` (Chrome-only, fine here — this is a Chrome extension) rather than
 * a font-size percentage: most of the popup's text uses fixed px inline
 * styles, not rem/em, so scaling an ancestor's font-size would not reach
 * them. `zoom` scales the whole rendered subtree, layout included.
 */
export function buildSelfAdaptCss(rootSelector: string, adaptation: Record<string, unknown>): string {
  const chunks: string[] = []

  const font = Number(adaptation.fontScale)
  if (Number.isFinite(font) && font > 0 && font !== 1) {
    chunks.push(`${rootSelector} { zoom: ${font}; }`)
  }

  if (adaptation.contrastTheme === "bw") {
    chunks.push(
      `${rootSelector}, ${rootSelector} * { background-color: #000 !important; color: #fff !important; border-color: #fff !important; }`,
      `${rootSelector} a { color: #ff0 !important; }`
    )
  } else if (adaptation.contrastTheme === "yellow") {
    chunks.push(
      `${rootSelector}, ${rootSelector} * { background-color: #000 !important; color: #ff0 !important; border-color: #ff0 !important; }`,
      `${rootSelector} a { color: #0ff !important; }`
    )
  } else if (adaptation.contrast === "high") {
    chunks.push(`${rootSelector} { filter: contrast(1.18); }`)
  }

  if (adaptation.dyslexiaFont) {
    chunks.push(
      `${rootSelector}, ${rootSelector} * { font-family: "OpenDyslexic", "Comic Sans MS", "Atkinson Hyperlegible", Verdana, sans-serif !important; letter-spacing: 0.03em !important; }`
    )
  }

  if (adaptation.reduceMotion) {
    chunks.push(
      `${rootSelector} *, ${rootSelector} *::before, ${rootSelector} *::after { animation: none !important; transition: none !important; }`
    )
  }

  if (adaptation.bigTargets || Number(adaptation.minTouchTarget) >= 44) {
    chunks.push(
      `${rootSelector} button, ${rootSelector} input, ${rootSelector} a, ${rootSelector} [role="button"] { min-height: 44px !important; }`
    )
  }

  return chunks.join("\n")
}
