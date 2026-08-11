import { useEffect, useState } from "react"

import { createClient } from "@supabase/supabase-js"

import { ProfileOnboarding } from "~components/ProfileOnboarding"
import {
  getVoiceConsent,
  isMicGranted,
  setSession,
  setVoiceConsent,
  storage
} from "~lib/storage"
import { getValidAccessToken } from "~lib/auth"

import "~design-tokens.css"
import "~style.css"

const supabaseUrl = process.env.PLASMO_PUBLIC_SUPABASE_URL || ""
const supabaseAnon = process.env.PLASMO_PUBLIC_SUPABASE_ANON_KEY || ""

function Popup() {
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [signedIn, setSignedIn] = useState(false)
  const [userLabel, setUserLabel] = useState("")
  const [wakeOn, setWakeOn] = useState(false)
  const [micGranted, setMicGranted] = useState(false)
  const [status, setStatus] = useState("")
  const [busy, setBusy] = useState(false)
  const [showOnboarding, setShowOnboarding] = useState(false)

  useEffect(() => {
    ;(async () => {
      const token = await getValidAccessToken()
      const mail = await storage.get("navi_email")
      setSignedIn(!!token)
      setUserLabel(mail || "")
      setWakeOn((await storage.get("navi_wake_on")) === true)
      const consent = await getVoiceConsent()
      setMicGranted(await isMicGranted() || consent === "granted")
    })()
  }, [])

  async function signIn() {
    if (!supabaseUrl || !supabaseAnon) {
      setStatus("Configurez PLASMO_PUBLIC_SUPABASE_* dans .env")
      return
    }
    setBusy(true)
    setStatus("")
    try {
      const supabase = createClient(supabaseUrl, supabaseAnon)
      const { data, error } = await supabase.auth.signInWithPassword({ email, password })
      if (error) throw error
      const session = data.session
      if (!session) throw new Error("Pas de session")
      await setSession({
        accessToken: session.access_token,
        refreshToken: session.refresh_token,
        userId: session.user.id,
        email: session.user.email || email
      })
      setSignedIn(true)
      setUserLabel(session.user.email || email)
      setStatus("Connecté")
    } catch (e) {
      setStatus(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  async function signOut() {
    await setSession(null)
    setSignedIn(false)
    setUserLabel("")
    setStatus("Déconnecté")
  }

  async function toggleWake() {
    const next = !wakeOn
    if (next && !micGranted) {
      setWakeOn(true)
      await storage.set("navi_wake_on", true)
      return
    }
    setWakeOn(next)
    await storage.set("navi_wake_on", next)
    chrome.runtime.sendMessage({ action: "NAVI_WAKE_SET", enabled: next })
  }

  async function grantMic() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      stream.getTracks().forEach((t) => t.stop())
      setMicGranted(true)
      await setVoiceConsent("granted")
      await storage.set("navi_wake_on", true)
      setWakeOn(true)
      chrome.runtime.sendMessage({ action: "NAVI_WAKE_SET", enabled: true })
    } catch {
      await setVoiceConsent("denied")
      setStatus("Micro refusé — autorisez Navi dans Chrome.")
    }
  }

  const listening = wakeOn && micGranted
  const awaiting = wakeOn && !micGranted

  return (
    <div className="popup-frame">
      <div className="popup-head">
        <div className="popup-avatar" />
        <div>
          <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 15 }}>
            Navi
          </div>
          <div style={{ fontSize: 11, color: "var(--ink-soft)" }}>Réglages · widget flottant</div>
        </div>
      </div>

      {showOnboarding ? (
        <div className="popup-body">
          <ProfileOnboarding
            onClose={() => setShowOnboarding(false)}
            onComplete={() => {
              setShowOnboarding(false)
              setStatus("Profil enregistré.")
            }}
          />
        </div>
      ) : (
      <div className="popup-body">
        {!signedIn ? (
          <div className="setting-card">
            <div style={{ fontWeight: 600, marginBottom: 4 }}>Connexion</div>
            <div style={{ fontSize: 12, color: "var(--ink-soft)", marginBottom: 8 }}>
              Compte Supabase (mêmes identifiants que l’app mobile).
            </div>
            <input
              className="field"
              type="email"
              placeholder="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <input
              className="field"
              type="password"
              placeholder="mot de passe"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <button type="button" className="primary-btn" disabled={busy} onClick={signIn}>
              Se connecter
            </button>
          </div>
        ) : (
          <div className="setting-card">
            <div style={{ fontWeight: 600 }}>{userLabel || "Connecté"}</div>
            <div style={{ fontSize: 12, color: "var(--ink-soft)" }}>Session active</div>
            <button type="button" className="ghost" onClick={signOut}>
              Déconnexion
            </button>
          </div>
        )}

        <div className="setting-card">
          <div className="setting-row">
            <div className="setting-icon">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M12 1a3 3 0 00-3 3v8a3 3 0 006 0V4a3 3 0 00-3-3z" />
                <path d="M19 10v2a7 7 0 01-14 0v-2M12 19v4M8 23h8" />
              </svg>
            </div>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 13, fontWeight: 600 }}>Hey Navi</div>
              <div style={{ fontSize: 11, color: "var(--ink-soft)" }}>Wake word optionnel</div>
            </div>
            <div
              className={`switch ${wakeOn ? "on" : ""}`}
              role="switch"
              aria-checked={wakeOn}
              onClick={() => void toggleWake()}
            />
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 10, fontSize: 11, color: "var(--ink-soft)" }}>
            <span className={`status-dot ${listening ? "live" : ""}`} />
            {!wakeOn
              ? "Désactivé"
              : awaiting
                ? "En attente du micro"
                : "À l’écoute"}
          </div>
          {awaiting && (
            <div className="mic-request show">
              <div style={{ fontSize: 12, color: "var(--ink-soft)", flex: 1 }}>
                Autorisez le micro pour le wake word et la voix.
              </div>
              <button type="button" className="primary-btn" style={{ width: "auto", margin: 0 }} onClick={grantMic}>
                Autoriser
              </button>
            </div>
          )}
          {listening && <span className="wakeword-pill">hey navi · salut navi · ok navi</span>}
        </div>

        <button
          type="button"
          className="primary-btn"
          onClick={() => chrome.runtime.sendMessage({ action: "NAVI_OPEN_WIDGET" })}>
          Ouvrir le widget
        </button>

        <button
          type="button"
          className="ghost"
          style={{ marginTop: 8 }}
          onClick={() => setShowOnboarding(true)}>
          Configurer mon profil
        </button>

        {!!status && (
          <p style={{ fontSize: 12, color: "var(--c3)", textAlign: "center", margin: 0 }}>{status}</p>
        )}
      </div>
      )}
    </div>
  )
}

export default Popup
