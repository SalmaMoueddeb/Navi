import { useCallback, useEffect, useRef, useState } from "react"

import { syncCapabilities } from "~lib/api"
import { buildCapabilitiesFromOnboarding, type OnboardingAnswers } from "~lib/onboarding"
import { setOnboardingDone } from "~lib/storage"

type Step = 0 | 1 | 2 | 3 | 4

const TARGETS = [
  { id: 1, x: 20, y: 30 },
  { id: 2, x: 65, y: 25 },
  { id: 3, x: 45, y: 60 },
  { id: 4, x: 75, y: 55 },
  { id: 5, x: 30, y: 75 }
]

type Props = {
  onComplete: () => void
  onClose: () => void
}

export function ProfileOnboarding({ onComplete, onClose }: Props) {
  const [step, setStep] = useState<Step>(0)
  const [readingComfort, setReadingComfort] = useState<OnboardingAnswers["readingComfort"]>("medium")
  const [zoomOften, setZoomOften] = useState(false)
  const [hesitatesOften, setHesitatesOften] = useState(false)
  const [tapHits, setTapHits] = useState(0)
  const [tapAttempts, setTapAttempts] = useState(0)
  const [tapIndex, setTapIndex] = useState(0)
  const [reactionReady, setReactionReady] = useState(false)
  const [reactionMs, setReactionMs] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const reactionStart = useRef(0)
  const reactionTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const startReaction = useCallback(() => {
    setReactionReady(false)
    setReactionMs(null)
    if (reactionTimer.current) clearTimeout(reactionTimer.current)
    const delay = 1200 + Math.random() * 2000
    reactionTimer.current = setTimeout(() => {
      reactionStart.current = Date.now()
      setReactionReady(true)
    }, delay)
  }, [])

  useEffect(() => {
    if (step === 3) startReaction()
    return () => {
      if (reactionTimer.current) clearTimeout(reactionTimer.current)
    }
  }, [step, startReaction])

  async function submit() {
    setBusy(true)
    setError("")
    try {
      const answers: OnboardingAnswers = {
        readingComfort,
        zoomOften,
        hesitatesOften,
        tapHits,
        tapAttempts,
        reactionMs
      }
      await syncCapabilities(buildCapabilitiesFromOnboarding(answers), undefined, "extension_onboarding")
      await setOnboardingDone(true)
      onComplete()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  function handleTapArea(ev: React.MouseEvent<HTMLDivElement>) {
    if (tapIndex >= TARGETS.length) return
    const rect = ev.currentTarget.getBoundingClientRect()
    const x = ((ev.clientX - rect.left) / rect.width) * 100
    const y = ((ev.clientY - rect.top) / rect.height) * 100
    const target = TARGETS[tapIndex]
    const hit = Math.hypot(x - target.x, y - target.y) < 12
    setTapAttempts((n) => n + 1)
    if (hit) {
      setTapHits((n) => n + 1)
      setTapIndex((i) => i + 1)
    }
  }

  return (
    <div className="onboarding-overlay" role="dialog" aria-label="Configurer mon profil">
      <div className="onboarding-card">
        <div className="onboarding-head">
          <h2>Configurer mon profil</h2>
          <button type="button" className="ghost" onClick={onClose} aria-label="Fermer">
            ✕
          </button>
        </div>

        {step === 0 && (
          <div className="onboarding-body">
            <p>
              Quelques questions rapides pour adapter l&apos;affichage à vos besoins (lecture,
              précision, réaction).
            </p>
            <button type="button" className="primary-btn" onClick={() => setStep(1)}>
              Commencer
            </button>
          </div>
        )}

        {step === 1 && (
          <div className="onboarding-body">
            <p style={{ fontWeight: 600 }}>Confort de lecture</p>
            <p style={{ fontSize: 13, color: "var(--ink-soft)" }}>
              Lisez-vous confortablement le texte des sites web ?
            </p>
            {(
              [
                ["easy", "Facilement"],
                ["medium", "Parfois difficile"],
                ["hard", "Souvent difficile"]
              ] as const
            ).map(([val, label]) => (
              <label key={val} className="onboarding-choice">
                <input
                  type="radio"
                  name="reading"
                  checked={readingComfort === val}
                  onChange={() => setReadingComfort(val)}
                />
                {label}
              </label>
            ))}
            <div className="onboarding-nav">
              <button type="button" className="ghost" onClick={() => setStep(0)}>
                Retour
              </button>
              <button type="button" className="primary-btn" onClick={() => setStep(2)}>
                Suivant
              </button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="onboarding-body">
            <p style={{ fontWeight: 600 }}>Précision des touches</p>
            <p style={{ fontSize: 13, color: "var(--ink-soft)" }}>
              Touchez les cercles ({tapIndex}/{TARGETS.length})
            </p>
            <div className="tap-calibration" onClick={handleTapArea} role="presentation">
              {TARGETS.map((t, i) =>
                i <= tapIndex ? (
                  <span
                    key={t.id}
                    className={`tap-target${i < tapIndex ? " done" : ""}`}
                    style={{ left: `${t.x}%`, top: `${t.y}%` }}
                  />
                ) : null
              )}
            </div>
            <label className="onboarding-choice">
              <input type="checkbox" checked={zoomOften} onChange={(e) => setZoomOften(e.target.checked)} />
              Je zoome souvent pour lire
            </label>
            <label className="onboarding-choice">
              <input
                type="checkbox"
                checked={hesitatesOften}
                onChange={(e) => setHesitatesOften(e.target.checked)}
              />
              J&apos;hésite souvent avant de cliquer
            </label>
            <div className="onboarding-nav">
              <button type="button" className="ghost" onClick={() => setStep(1)}>
                Retour
              </button>
              <button
                type="button"
                className="primary-btn"
                disabled={tapIndex < TARGETS.length}
                onClick={() => setStep(3)}>
                Suivant
              </button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="onboarding-body">
            <p style={{ fontWeight: 600 }}>Temps de réaction</p>
            <p style={{ fontSize: 13, color: "var(--ink-soft)" }}>
              Cliquez dès que le bouton devient vert.
            </p>
            <button
              type="button"
              className={`reaction-btn${reactionReady ? " ready" : ""}`}
              onClick={() => {
                if (!reactionReady) return
                setReactionMs(Date.now() - reactionStart.current)
              }}>
              {reactionMs != null
                ? `${reactionMs} ms`
                : reactionReady
                  ? "Cliquez !"
                  : "Attendez…"}
            </button>
            {reactionMs == null && (
              <button type="button" className="ghost" onClick={startReaction}>
                Recommencer
              </button>
            )}
            <div className="onboarding-nav">
              <button type="button" className="ghost" onClick={() => setStep(2)}>
                Retour
              </button>
              <button
                type="button"
                className="primary-btn"
                disabled={reactionMs == null}
                onClick={() => setStep(4)}>
                Suivant
              </button>
            </div>
          </div>
        )}

        {step === 4 && (
          <div className="onboarding-body">
            <p style={{ fontWeight: 600 }}>Récapitulatif</p>
            <ul style={{ fontSize: 13, lineHeight: 1.6, paddingLeft: 18 }}>
              <li>Lecture : {readingComfort}</li>
              <li>
                Précision : {tapHits}/{tapAttempts || tapHits} touches
              </li>
              <li>Réaction : {reactionMs ?? "—"} ms</li>
              <li>Zoom fréquent : {zoomOften ? "oui" : "non"}</li>
            </ul>
            {!!error && <p style={{ color: "#ef4444", fontSize: 12 }}>{error}</p>}
            <div className="onboarding-nav">
              <button type="button" className="ghost" onClick={() => setStep(3)}>
                Retour
              </button>
              <button type="button" className="primary-btn" disabled={busy} onClick={() => void submit()}>
                {busy ? "Envoi…" : "Enregistrer mon profil"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
