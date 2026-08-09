import { useEffect, useState } from "react"

import { createClient } from "@supabase/supabase-js"

import { setSession, storage } from "~lib/storage"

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

  useEffect(() => {
    ;(async () => {
      const token = await storage.get("navi_access_token")
      const mail = await storage.get("navi_email")
      setSignedIn(!!token)
      setUserLabel(mail || "")
      setWakeOn((await storage.get("navi_wake_on")) === true)
      setMicGranted((await storage.get("navi_mic_granted")) === true)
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
      setStatus("Connecté ✓")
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
      await storage.set("navi_mic_granted", true)
      chrome.runtime.sendMessage({ action: "NAVI_WAKE_SET", enabled: true })
    } catch {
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
          <div className="t">Navi</div>
          <div className="s">Réglages de l'extension</div>
        </div>
      </div>

      <div className="popup-body">
        {!signedIn ? (
          <div className="setting-card">
            <div className="setting-text" style={{ marginBottom: 10 }}>
              <div className="name">Connexion</div>
              <div className="desc">Compte Supabase (mêmes identifiants que l’app mobile).</div>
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
            <button className="primary" disabled={busy} onClick={signIn}>
              Se connecter
            </button>
          </div>
        ) : (
          <div className="setting-card">
            <div className="setting-text">
              <div className="name">{userLabel || "Connecté"}</div>
              <div className="desc">Session active pour sync & agents.</div>
            </div>
            <button className="ghost" onClick={signOut}>
              Déconnexion
            </button>
          </div>
        )}

        <div className="setting-card">
          <div className="setting-row">
            <div className={`setting-icon ${listening ? "on" : ""}`}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M12 1a3 3 0 00-3 3v8a3 3 0 006 0V4a3 3 0 00-3-3z" />
                <path d="M19 10v2a7 7 0 01-14 0v-2M12 19v4M8 23h8" />
              </svg>
            </div>
            <div className="setting-text">
              <div className="name">Écoute « Hey Navi »</div>
              <div className="desc">Activer l’assistant vocal en prononçant son nom.</div>
            </div>
            <div
              className={`switch ${wakeOn ? "on" : ""}`}
              role="switch"
              aria-checked={wakeOn}
              onClick={toggleWake}
            >
              <div className="knob" />
            </div>
          </div>

          <div className="status-line">
            <span className={`status-dot ${listening ? "live" : ""}`} />
            <span>
              {!wakeOn
                ? "Désactivé"
                : awaiting
                  ? "En attente d’autorisation micro"
                  : 'À l’écoute de « Hey Navi »'}
            </span>
          </div>

          {awaiting && (
            <div className="mic-request show">
              <p>
                Navi a besoin du micro pour détecter « Hey Navi ». Traitement local tant que le
                mot n’est pas détecté.
              </p>
              <button type="button" onClick={grantMic}>
                Autoriser le micro
              </button>
            </div>
          )}

          {listening && (
            <span className="wakeword-pill">
              Traitement 100% local — aucun audio envoyé tant que le mot n’est pas détecté
            </span>
          )}
        </div>

        <button
          type="button"
          className="primary"
          style={{ marginTop: 0 }}
          onClick={() => chrome.runtime.sendMessage({ action: "NAVI_OPEN_WIDGET" })}>
          Ouvrir le widget
        </button>

        {!!status && <p className="status-msg">{status}</p>}
      </div>

      <div className="popup-footer">
        <span>Navi v0.1 · Plasmo</span>
      </div>

      <style>{`
        .popup-frame { width: 320px; }
        .popup-head { padding: 18px 18px 14px; display: flex; align-items: center; gap: 10px; border-bottom: 1px solid rgba(185,143,232,.18); }
        .popup-avatar { width: 34px; height: 34px; border-radius: 50%; background: linear-gradient(150deg, var(--c2), var(--c3) 55%, var(--c4)); flex-shrink: 0; }
        .popup-head .t { font-family: var(--font-display); font-weight: 600; font-size: 15px; }
        .popup-head .s { font-family: var(--font-mono); font-size: 10.5px; color: var(--ink-soft); }
        .popup-body { padding: 16px 18px 20px; display: flex; flex-direction: column; gap: 14px; }
        .setting-card { background: var(--glass-strong); border: 1px solid rgba(185,143,232,.2); border-radius: 16px; padding: 14px 16px; }
        .setting-row { display: flex; align-items: center; gap: 12px; }
        .setting-icon { width: 34px; height: 34px; border-radius: 11px; display: flex; align-items: center; justify-content: center; background: rgba(185,143,232,.14); color: var(--c3); }
        .setting-icon.on { background: linear-gradient(135deg, var(--teal), #4fd0b3); color: #fff; }
        .setting-text { flex: 1; min-width: 0; }
        .setting-text .name { font-size: 13px; font-weight: 600; }
        .setting-text .desc { font-size: 11px; color: var(--ink-soft); margin-top: 2px; line-height: 1.4; }
        .switch { width: 42px; height: 24px; border-radius: 999px; background: #e3d9f2; position: relative; cursor: pointer; border: 1px solid rgba(185,143,232,.3); }
        .switch.on { background: linear-gradient(135deg, var(--teal-deep), var(--teal)); border-color: transparent; }
        .switch .knob { position: absolute; top: 2px; left: 2px; width: 18px; height: 18px; border-radius: 50%; background: #fff; transition: transform .25s; }
        .switch.on .knob { transform: translateX(18px); }
        .status-line { display: flex; align-items: center; gap: 7px; font-family: var(--font-mono); font-size: 10.5px; color: var(--ink-soft); margin-top: 10px; }
        .status-dot { width: 6px; height: 6px; border-radius: 50%; background: #c8bfe0; }
        .status-dot.live { background: var(--teal-deep); box-shadow: 0 0 0 3px rgba(111,227,201,.3); }
        .mic-request { display: none; align-items: center; gap: 10px; background: linear-gradient(135deg, rgba(243,166,207,.14), rgba(185,143,232,.14)); border: 1px dashed rgba(185,143,232,.4); border-radius: 14px; padding: 12px 14px; margin-top: 10px; }
        .mic-request.show { display: flex; }
        .mic-request p { font-size: 11.5px; color: var(--ink-soft); line-height: 1.4; flex: 1; margin: 0; }
        .mic-request button, .primary { font-weight: 700; font-size: 11.5px; color: #fff; border: none; cursor: pointer; background: linear-gradient(135deg, var(--c2), var(--c3)); padding: 8px 14px; border-radius: 999px; }
        .primary { width: 100%; margin-top: 10px; padding: 10px; }
        .ghost { margin-top: 10px; width: 100%; border: 1px solid rgba(185,143,232,.3); background: #fff; border-radius: 10px; padding: 8px; cursor: pointer; color: var(--ink-soft); font-weight: 600; }
        .field { width: 100%; box-sizing: border-box; margin-top: 8px; padding: 9px 11px; border-radius: 10px; border: 1px solid rgba(185,143,232,.3); font-size: 13px; }
        .wakeword-pill { display: inline-flex; margin-top: 10px; font-family: var(--font-mono); font-size: 10.5px; color: #6a5aa8; background: rgba(185,143,232,.12); border: 1px solid rgba(185,143,232,.3); padding: 5px 10px; border-radius: 999px; }
        .popup-footer { padding: 10px 18px 16px; text-align: center; font-family: var(--font-mono); font-size: 10px; color: #b3a7cf; }
        .status-msg { font-size: 11px; color: var(--c3); margin: 0; text-align: center; }
      `}</style>
    </div>
  )
}

export default Popup
