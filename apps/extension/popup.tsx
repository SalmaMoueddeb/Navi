import { useCallback, useEffect, useState } from "react"

import { createClient } from "@supabase/supabase-js"

import naviIcon from "url:~assets/icon.png"
import { fetchProfile } from "~lib/api"
import { buildSelfAdaptCss } from "~lib/selfAdapt"
import {
  clearManualAdaptation,
  getManualAdaptation,
  getVoiceConsent,
  isMicGranted,
  setManualAdaptation as persistManualAdaptation,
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
  const [showAdapt, setShowAdapt] = useState(false)
  const [manualAdaptation, setManualAdaptationState] = useState<Record<string, unknown>>({})
  const [serverAdaptation, setServerAdaptation] = useState<Record<string, unknown>>({})

  useEffect(() => {
    ;(async () => {
      const token = await getValidAccessToken()
      const mail = await storage.get("navi_email")
      setSignedIn(!!token)
      setUserLabel(mail || "")
      setWakeOn((await storage.get("navi_wake_on")) === true)
      const consent = await getVoiceConsent()
      setMicGranted(await isMicGranted() || consent === "granted")
      setManualAdaptationState(await getManualAdaptation())
      try {
        const profile = (await fetchProfile()) as { adaptation?: Record<string, unknown> }
        if (profile.adaptation) setServerAdaptation(profile.adaptation)
      } catch {
        /* not signed in */
      }
    })()
  }, [])

  const displayAdaptation = { ...serverAdaptation, ...manualAdaptation }

  // Applies live to any tab whose widget is currently mounted (see
  // widget.tsx's chrome.storage.onChanged listener on the same key) — the
  // popup itself never touches the page's DOM, it only persists the choice.
  const applyAdapt = useCallback(async (patch: Record<string, unknown>) => {
    const next = await persistManualAdaptation(patch)
    setManualAdaptationState(next)
  }, [])

  const toggleAdapt = useCallback(
    (key: string, currentlyOn: boolean) => {
      // Flips the EFFECTIVE (server + manual) state — see the matching
      // comment in widget.tsx's toggleManualAdapt.
      void applyAdapt({ [key]: !currentlyOn })
    },
    [applyAdapt]
  )

  const resetAdapt = useCallback(async () => {
    await clearManualAdaptation()
    setManualAdaptationState({})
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
      <style>{buildSelfAdaptCss(".popup-frame", displayAdaptation)}</style>
      <div className="popup-head">
        <img className="popup-avatar" src={naviIcon} alt="" />
        <div>
          <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 15 }}>
            Navi
          </div>
          <div style={{ fontSize: 11, color: "var(--ink-soft)" }}>Réglages · widget flottant</div>
        </div>
      </div>

      {showAdapt ? (
        <div className="popup-body">
          <div className="setting-row" style={{ marginBottom: 4 }}>
            <div style={{ flex: 1, fontWeight: 600, fontSize: 14 }}>Configurer mon profil</div>
            <button
              type="button"
              className="ghost"
              style={{ width: "auto", margin: 0, padding: "6px 12px" }}
              onClick={() => setShowAdapt(false)}>
              Retour
            </button>
          </div>

          <div className="adapt-section">
            <div className="adapt-label">Taille du texte</div>
            <div className="adapt-row">
              {(
                [
                  ["A-", 0.85],
                  ["A", undefined],
                  ["A+", 1.25],
                  ["A++", 1.5]
                ] as const
              ).map(([label, scale]) => (
                <button
                  key={label}
                  type="button"
                  className={`adapt-btn ${
                    (scale === undefined && !displayAdaptation.fontScale) ||
                    displayAdaptation.fontScale === scale
                      ? "on"
                      : ""
                  }`}
                  onClick={() => void applyAdapt({ fontScale: scale })}>
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="adapt-section">
            <div className="adapt-label">Couleurs</div>
            <div className="adapt-row">
              {(
                [
                  ["Normal", undefined],
                  ["Noir/blanc", "bw"],
                  ["Jaune/noir", "yellow"]
                ] as const
              ).map(([label, theme]) => (
                <button
                  key={label}
                  type="button"
                  className={`adapt-btn ${
                    (theme === undefined && !displayAdaptation.contrastTheme) ||
                    displayAdaptation.contrastTheme === theme
                      ? "on"
                      : ""
                  }`}
                  onClick={() => void applyAdapt({ contrastTheme: theme })}>
                  {label}
                </button>
              ))}
            </div>
          </div>

          {(
            [
              ["dyslexiaFont", "Police lecture facile (dyslexie)"],
              ["bigTargets", "Boutons et liens plus grands"],
              ["reduceMotion", "Désactiver animations et transitions"],
              ["hideImages", "Masquer les images"]
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="adapt-toggle">
              <input
                type="checkbox"
                checked={!!displayAdaptation[key]}
                onChange={() => toggleAdapt(key, !!displayAdaptation[key])}
              />
              {label}
            </label>
          ))}

          <div className="adapt-actions">
            <button type="button" className="ghost" onClick={() => void resetAdapt()}>
              Réinitialiser
            </button>
          </div>
          <div className="adapt-hint">
            S’applique à toutes les pages où Navi est ouvert.
          </div>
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

        <div className="setting-card wake-card">
          <div className="setting-row">
            <div className="wake-icon">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M12 1a3 3 0 00-3 3v8a3 3 0 006 0V4a3 3 0 00-3-3z" />
                <path d="M19 10v2a7 7 0 01-14 0v-2M12 19v4M8 23h8" />
              </svg>
            </div>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 14, fontWeight: 700 }}>Écoute « Hey Navi »</div>
              <div style={{ fontSize: 12, color: "var(--ink-soft)", lineHeight: 1.4, marginTop: 2 }}>
                Activer l’assistant vocal en prononçant simplement son nom.
              </div>
            </div>
            <div
              className={`switch ${wakeOn ? "on" : ""}`}
              role="switch"
              aria-checked={wakeOn}
              aria-label="Activer l’écoute « Hey Navi »"
              tabIndex={0}
              onClick={() => void toggleWake()}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault()
                  void toggleWake()
                }
              }}
            />
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 12, fontSize: 12, color: "var(--ink-soft)" }}>
            <span className={`status-dot ${listening ? "live" : ""}`} />
            {!wakeOn
              ? "Désactivé"
              : awaiting
                ? "En attente du micro"
                : "À l’écoute de « Hey Navi »"}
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
          {wakeOn && !awaiting && (
            <div className="wake-hint">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true">
                <path d="M20 6L9 17l-5-5" />
              </svg>
              <span>
                Traité par la reconnaissance vocale du navigateur, uniquement pendant
                l’écoute — rien n’est enregistré ni conservé après traitement.
              </span>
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
          onClick={() => setShowAdapt(true)}>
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
