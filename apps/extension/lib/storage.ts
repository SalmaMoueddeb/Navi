import { Storage } from "@plasmohq/storage"

export const storage = new Storage({ area: "local" })

export type WakeState = "off" | "awaiting_mic" | "armed"

/** Voice consent: unknown → prompted → granted | denied */
export type VoiceConsent = "unknown" | "prompted" | "granted" | "denied"

export interface NaviSession {
  accessToken: string
  refreshToken?: string
  userId?: string
  email?: string
}

export async function getAccessToken(): Promise<string> {
  return (await storage.get("navi_access_token")) || ""
}

export async function setSession(session: NaviSession | null) {
  if (!session) {
    await storage.remove("navi_access_token")
    await storage.remove("navi_refresh_token")
    await storage.remove("navi_user_id")
    await storage.remove("navi_email")
    return
  }
  await storage.set("navi_access_token", session.accessToken)
  if (session.refreshToken) await storage.set("navi_refresh_token", session.refreshToken)
  if (session.userId) await storage.set("navi_user_id", session.userId)
  if (session.email) await storage.set("navi_email", session.email)
}

export async function getVoiceConsent(): Promise<VoiceConsent> {
  const v = await storage.get("navi_voice_consent")
  if (v === "granted" || v === "denied" || v === "prompted" || v === "unknown") return v
  // Migrate legacy mic flag (Storage may return boolean or string)
  const mic = await storage.get<string | boolean>("navi_mic_granted")
  if (mic === true || mic === "true") return "granted"
  return "unknown"
}

export async function setVoiceConsent(state: VoiceConsent) {
  await storage.set("navi_voice_consent", state)
  if (state === "granted") await storage.set("navi_mic_granted", true)
  if (state === "denied") await storage.set("navi_mic_granted", false)
}

export async function isMicGranted(): Promise<boolean> {
  const consent = await getVoiceConsent()
  if (consent === "granted") return true
  const mic = await storage.get<string | boolean>("navi_mic_granted")
  return mic === true || mic === "true"
}

export async function getAdaptationModePref(): Promise<"off" | "assist" | "agent_safe"> {
  const v = await storage.get("navi_adapt_mode")
  if (v === "off" || v === "assist" || v === "agent_safe") return v
  return "assist"
}

export async function setAdaptationModePref(mode: "off" | "assist" | "agent_safe") {
  await storage.set("navi_adapt_mode", mode)
}

/** Live-browser agent consent: unknown → granted | denied */
export type AgentLiveConsent = "unknown" | "granted" | "denied"

export async function getAgentLiveConsent(): Promise<AgentLiveConsent> {
  const v = await storage.get("navi_agent_live_consent")
  if (v === "granted" || v === "denied" || v === "unknown") return v
  return "unknown"
}

export async function setAgentLiveConsent(state: AgentLiveConsent) {
  await storage.set("navi_agent_live_consent", state)
}

export async function getOnboardingDone(): Promise<boolean> {
  return (await storage.get("navi_onboarding_done")) === true
}

export async function setOnboardingDone(done: boolean) {
  if (done) await storage.set("navi_onboarding_done", true)
  else await storage.remove("navi_onboarding_done")
}

/**
 * Manual accessibility adaptation (text size, contrast, dyslexia font,
 * reduced motion...) set directly by the user, from either the popup or the
 * widget. Shared key + helpers so both surfaces read/write the exact same
 * value — the widget listens for `chrome.storage.onChanged` on this key so a
 * change made in the popup applies live on the page without a reload.
 */
export const MANUAL_ADAPTATION_KEY = "navi_manual_adaptation"

export async function getManualAdaptation(): Promise<Record<string, unknown>> {
  const v = await storage.get<Record<string, unknown>>(MANUAL_ADAPTATION_KEY)
  return v && typeof v === "object" ? v : {}
}

export async function setManualAdaptation(
  patch: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const next = { ...(await getManualAdaptation()), ...patch }
  await storage.set(MANUAL_ADAPTATION_KEY, next)
  return next
}

export async function clearManualAdaptation() {
  await storage.remove(MANUAL_ADAPTATION_KEY)
}
