import { Storage } from "@plasmohq/storage"

export const storage = new Storage({ area: "local" })

export type WakeState = "off" | "awaiting_mic" | "armed"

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
