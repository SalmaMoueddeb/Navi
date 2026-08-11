export type OnboardingAnswers = {
  readingComfort: "easy" | "medium" | "hard"
  zoomOften: boolean
  hesitatesOften: boolean
  tapHits: number
  tapAttempts: number
  reactionMs: number | null
}

export function buildCapabilitiesFromOnboarding(
  answers: OnboardingAnswers
): Array<{ name: string; value: number; trend: string }> {
  const readingMap = { easy: 0.85, medium: 0.55, hard: 0.3 }
  const caps: Array<{ name: string; value: number; trend: string }> = [
    {
      name: "reading_comfort",
      value: readingMap[answers.readingComfort],
      trend: "stable"
    }
  ]

  const accuracy =
    answers.tapAttempts > 0
      ? Math.round((answers.tapHits / answers.tapAttempts) * 1000) / 1000
      : 0.7
  caps.push({ name: "touch_accuracy", value: accuracy, trend: "stable" })
  caps.push({ name: "motor_precision", value: accuracy, trend: "stable" })
  caps.push({ name: "mistap_rate", value: Math.round((1 - accuracy) * 1000) / 1000, trend: "stable" })

  if (answers.reactionMs != null) {
    caps.push({ name: "reaction_time_ms", value: answers.reactionMs, trend: "stable" })
  }

  caps.push({
    name: "zoom_rate",
    value: answers.zoomOften ? 0.65 : 0.15,
    trend: "stable"
  })
  caps.push({
    name: "hesitation_rate",
    value: answers.hesitatesOften ? 0.6 : 0.15,
    trend: "stable"
  })
  caps.push({
    name: "tremor_index",
    value: accuracy < 0.5 ? 0.45 : 0.15,
    trend: "stable"
  })

  return caps
}
