import { createClient } from "@supabase/supabase-js"

import { setSession, storage } from "~lib/storage"

const supabaseUrl = process.env.PLASMO_PUBLIC_SUPABASE_URL || ""
const supabaseAnon = process.env.PLASMO_PUBLIC_SUPABASE_ANON_KEY || ""

/** Seconds before expiry to proactively refresh (Supabase JWT default ~1h). */
const REFRESH_SKEW_S = 120

let refreshInFlight: Promise<string> | null = null

function decodeJwtExp(token: string): number | null {
  try {
    const payload = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")))
    return typeof payload.exp === "number" ? payload.exp : null
  } catch {
    return null
  }
}

export function isAccessTokenExpired(token: string, skewSeconds = REFRESH_SKEW_S): boolean {
  const exp = decodeJwtExp(token)
  if (!exp) return false
  return Date.now() / 1000 >= exp - skewSeconds
}

/** Refresh via Supabase using the stored refresh token; clears session on failure. */
export async function refreshAccessToken(): Promise<string> {
  if (refreshInFlight) return refreshInFlight

  refreshInFlight = (async () => {
    const refreshToken = (await storage.get("navi_refresh_token")) || ""
    if (!refreshToken || !supabaseUrl || !supabaseAnon) {
      await setSession(null)
      return ""
    }

    const supabase = createClient(supabaseUrl, supabaseAnon, {
      auth: { persistSession: false, autoRefreshToken: false }
    })

    const { data, error } = await supabase.auth.refreshSession({ refresh_token: refreshToken })
    if (error || !data.session) {
      await setSession(null)
      return ""
    }

    await setSession({
      accessToken: data.session.access_token,
      refreshToken: data.session.refresh_token,
      userId: data.session.user.id,
      email: data.session.user.email || undefined
    })
    return data.session.access_token
  })()

  try {
    return await refreshInFlight
  } finally {
    refreshInFlight = null
  }
}

/** Returns a valid access token, refreshing when near expiry. */
export async function getValidAccessToken(): Promise<string> {
  const token = (await storage.get("navi_access_token")) || ""
  if (!token) return ""
  if (!isAccessTokenExpired(token)) return token
  return refreshAccessToken()
}
