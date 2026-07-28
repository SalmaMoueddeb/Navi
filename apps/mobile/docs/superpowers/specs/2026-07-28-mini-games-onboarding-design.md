# Mini-Games Behavioral Onboarding — Design

Date: 2026-07-28
Project: `Navi/apps/mobile` (Expo Router, React Native, plain JS)

## Goal

Port 4 standalone HTML/CSS/JS mockups (`mascot_mini_games_docs/*.html`) into React Native
screens, orchestrate them as a 4-step onboarding flow after auth, and produce a single
aggregated JSON payload matching `mascot_mini_games_docs/mini-games-data-collection-doc.md`
(the source of truth for field names/formulas), sent to a profiling-agent backend endpoint.

## Non-goals

- No new state-management library (project uses local `useState`, matches existing convention).
- No new test runner (project has no Jest config) — verification is a manual-run Node script
  plus a documented manual QA checklist, not a Jest suite.
- No real profiling-agent backend exists yet — the send call is wired but expected to fail
  silently against a placeholder URL, mirroring `NaviProfilingService`'s existing pattern.

## Integration point

Added as a new step in `app/_layout.js`'s existing `welcome → auth → app` state machine:
`welcome → auth → mini-games-onboarding → app`. Runs once per fresh sign-in flow.

## File structure

```text
components/mini-games/
  theme.js                 — color tokens (c1–c4, bg, ink) + shared style constants ported from mockup CSS
  GameChrome.js             — TopBar (label + timer pill), Footer (score label/value), SkipButton,
                              ResultsPanel/MetricRow, PrimaryButton/SecondaryButton
  FollowPathGame.js
  ReadingChallengeGame.js
  PatternDetectiveGame.js
  TiltLabyrinthGame.js
  MiniGamesOnboarding.js    — orchestrator
services/
  MiniGamesResultsService.js — envelope builders, aggregation, send adapter
  uuid.js                    — local RFC4122 v4 generator (avoids adding a dependency)
```

This is a targeted departure from the otherwise-flat `components/` directory, justified by the
file count of this feature (4 games + orchestrator + shared chrome).

New dependency: `expo-sensors` (for `DeviceMotion` in `tilt-labyrinth`), added via
`npx expo install expo-sensors`. No `expo-blur` needed — see visual treatment below.

## Visual treatment

Per mockup design: gradients, colors (`--c1..--c4`, `--bg`, `--ink`), rounded corners, timer
pill, score pill, pulse (`cue`/`reveal`) and tap-flash (`hit-flash`) animations are preserved.

Departure from the mockups: the mockups wrap everything in a skeuomorphic `.phone` card
(frosted glass over a page background) because they're meant to be viewed on desktop. In the
real app the screen already *is* the phone, so each game renders full-screen (with safe-area
padding) instead of nesting a fake phone frame — the arena's gradient becomes the screen
background directly. This removes the need for `expo-blur` (no translucent card requiring
`backdrop-filter` blur remains).

Every game screen has a visible "Passer" button (styled as the mockups' `.btn.secondary`),
in the topbar/footer area, not hidden or tiny.

### Intro screens (existing assets)

`assets/images/` already contains `path.svg`, `reading.svg`, `tilt.gif`, and `gameicon.svg` —
added to the project ahead of this feature, named after 3 of the 4 games, not referenced by the
mockups (which are plain CSS/JS, no imagery). Each game component gets a brief intro sub-state
shown before its gameplay sub-state: themed artwork (`path.svg` → follow-path, `reading.svg` →
reading-challenge, `tilt.gif` → tilt-labyrinth, `gameicon.svg` → pattern-detective, since no
dedicated asset exists for it) plus a "Commencer" button, then transitions into the mockup's
actual gameplay screen unchanged. This mirrors the pattern pattern-detective's own mockup
already uses internally (a preview beat before the search round) and tilt-labyrinth's own
"Start" button — both already have exactly this two-beat shape.

The `duration` measured for the envelope/skip starts at the game component's mount (i.e. it
includes intro time), since that's the real time the user spent "on the screen" per the skip
duration requirement — the "Passer" button is visible during the intro sub-state too, not just
during gameplay.

Rendering: `tilt.gif` via `expo-image`'s `<Image>` (already a dependency, supports animated
GIF). The 3 SVGs via `react-native-svg`'s `<SvgUri>` fed a local file URI resolved through
`expo-asset`'s `Asset.fromModule(require(...)).uri` — no metro config changes or new
transformer dependency needed, since `SvgUri` reads the file's contents directly rather than
requiring `.svg` imports to be transformed into RN components. `expo-asset` is already an
indirect Expo dependency (present in `package-lock.json`); if it isn't resolvable at
implementation time, it can be added directly via `npx expo install expo-asset`.

## Per-game implementation notes

### 1. Follow the Path (`follow-path`)

- Drag interaction: `react-native-gesture-handler`'s `Gesture.Pan()` over an `react-native-svg`
  `Svg`/`Path`.
- **Adaptation**: the mockup samples the guide path via native `getPointAtLength`, which is
  unreliable across platforms in `react-native-svg`. Instead, hardcode the same two cubic-Bézier
  segments (identical control points to the mockup's `d` attribute) and sample 200 points via
  plain JS cubic-Bézier math. Same visual path, no native path-measurement dependency.
- Data (`data` object): `dragPrecision`, `correctionsCount`, `movementSmoothness`,
  `tremorDetected`, `deviationSamples` (12 evenly spaced samples), `sensorType: "touch"`.
  - `dragPrecision = clamp(1 - avgDeviation / 40, 0, 1)` — `40` (viewBox units) is a tunable
    constant not specified exactly by the doc, chosen relative to the mockup's existing
    `onTrackBand = 16` on-track threshold.
  - `movementSmoothness = clamp(1 - avgAngleDelta * 0.4, 0, 1)` — `k = 0.4` ports the mockup's
    `100 - jitter*40` formula (which is on a 0–100 scale) down to the doc's 0–1 scale.
  - `tremorDetected`: new heuristic (not present in the mockup) — flags high-frequency,
    low-amplitude direction reversals in the deviation series (many sign changes in the
    deviation delta, combined with low overall standard deviation), distinct from a simple
    high average deviation.
  - `correctionsCount`: ports the mockup's existing off→on transition counter unchanged.

### 2. Reading Challenge (`reading-challenge`)

- Pure `performance.now()`-equivalent (`Date.now()`) timers + `Pressable` options, ports ~1:1.
- Data: `readingComfortScore`, `avgReadTime`, `avgHesitation`, `accuracy`, `roundsCompleted`,
  `perRoundSamples` (`readTime`, `hesitation`, `correct`, `wordCount`), `sensorType: "timer+tap"`.
  - `readingComfortScore = 0.5*accuracy + 0.3*(1 - normHesitation) + 0.2*(1 - normReadDev)`
    where `normHesitation = clamp(avgHesitation / 6, 0, 1)` (6s ceiling) and
    `normReadDev = clamp(avgReadTimeDeviation / 1.0, 0, 1)`, with per-round
    `readTimeDeviation = abs(readTime - expectedReadTime) / expectedReadTime` and
    `expectedReadTime = wordCount / 200 * 60` (200 wpm reference). These reference constants
    (6s ceiling, 200 wpm, 1.0 deviation ceiling) are not specified exactly in the doc — chosen
    as reasonable defaults per the doc's guidance and flagged here as tunable.

### 3. Pattern Detective (`pattern-detective`)

- Tap hit-testing (`pointInPolygon`, `distToSegment`) is pure JS and ports directly; taps
  captured via `Pressable`'s `onPress` `locationX/locationY` over the `Svg`.
- **Adaptation**: the mockup detects decoy taps only for a visual flash and never records them.
  Add a `decoyHitCount` accumulator per round (summed session-wide) since the doc requires it
  as an output field the mockup doesn't currently produce.
- Data: `detailProcessingAffinity`, `avgTimeToFind`, `foundRatio`, `missesCount`,
  `decoyHitCount`, `roundsCompleted`, `perRoundSamples` (`shape`, `findTime`, `misses`, `found`,
  `decoyHit?`), `sensorType: "tap"`.
  - `detailProcessingAffinity = 0.6*clamp((1/avgTimeToFind)/(1/2), 0, 1) + 0.4*foundRatio`,
    minus `0.05` per decoy hit (clamped ≥ 0). The `2s` reference floor is a tunable constant not
    specified exactly by the doc.

### 4. Tilt Labyrinth (`tilt-labyrinth`)

- `expo-sensors`' `DeviceMotion.addListener` replaces `deviceorientation`; its `rotation.gamma`
  is in radians (mockup's is degrees) — convert via `gamma * 180/Math.PI` before reusing the
  mockup's `velocity += (gamma/90)*k` formula unchanged.
- iOS motion permission via `DeviceMotion.requestPermissionsAsync()` (SDK 54's equivalent of
  `DeviceOrientationEvent.requestPermission()`).
- **Adaptation**: the mockup's fallback is desktop mouse-move, meaningless on a touchscreen.
  Fallback here is finger-drag-to-steer on the arena (same lerp-toward-target-x math as the
  mockup's mouse fallback, touch-driven instead) — preserving "a working fallback input mode"
  when tilt is unavailable or denied, adapted to a mobile device rather than removed.
- Data: `onPathRatio`, `correctionFrequency`, `reactionLatency`, `velocityVariance`,
  `performanceDriftOverTime`, `fatigueFlag`, `inputMode` (`"tilt"` | `"touch"`), `sensorType`
  (`"deviceorientation"` | `"touch"`).
  - All of these except `onPathRatio` require new per-frame bookkeeping (velocity history,
    off-path transition timestamps, first-half/second-half split) the mockup doesn't currently
    retain — added as part of this port per the doc's formulas.
  - `fatigueFlag = performanceDriftOverTime < -0.15` (from the doc).

## Game identifiers

| `gameId` | `gameName` |
|---|---|
| `follow-path` | Suis le chemin |
| `reading-challenge` | Défi de lecture |
| `pattern-detective` | Détective de motifs |
| `tilt-labyrinth` | Labyrinthe à bascule |

Fixed play order matches this table, configurable via a single ordered array constant in the
orchestrator.

## Skip behavior (all 4 games)

- Visible "Passer" button per screen.
- Skip immediately produces `{ completed: false, skipped: true, duration: <real ms on screen>,
  data: {} }` — never populated with default-looking values.
- Skipping never blocks advancing to the next game.

## Orchestrator (`MiniGamesOnboarding.js`)

State: `sessionId` (local UUID), `userId` (Supabase session user id if present, else
`"anonymous"`), `startedAt`, `currentIndex` (0–3), `games` (array of 4 slots, `null` until
played/skipped). Renders a progress header ("2 sur 4"), the current game, and passes
`onComplete(data)` / `onSkip()` callbacks that build the envelope and advance regardless of
outcome.

### Mid-flow abandonment (app closed / navigated away)

After every game result, the in-progress session (`sessionId`, `startedAt`, `games` so far) is
persisted to `AsyncStorage` under one key. Two triggers finalize an incomplete session so
unplayed games appear as `skipped: true` rather than being absent:

1. An `AppState` listener in the orchestrator — if the app backgrounds/goes inactive while
   games remain unplayed, immediately fill remaining slots with
   `{ completed: false, skipped: true, duration: 0, data: {} }` (these screens were never shown,
   so `0` is an honest duration, not a fake measurement) and send the aggregate.
2. On next app launch, `app/_layout.js`'s init check reads `AsyncStorage` for a leftover
   unfinished session (covers a hard kill that skips the `AppState` handler) and finalizes/sends
   it the same way before continuing normal startup.

The `AsyncStorage` entry is cleared once a session is finalized by any path, so it's never
finalized twice.

## Aggregation & send (`services/MiniGamesResultsService.js`)

- `buildGameEnvelope(gameId, gameName, { completed, skipped, duration, data })` — adds
  `timestamp: Date.now()`.
- `buildSkipEnvelope(gameId, gameName, duration)` — convenience wrapper forcing
  `completed: false, skipped: true, data: {}`.
- `aggregateSession({ sessionId, userId, startedAt, completedAt, games })` — the 4-entry
  envelope object.
- `sendResults(aggregate)` — `POST` to `${BACKEND_URL}/api/v1/mini-games` (same host already
  hardcoded in `components/NaviEyeTrackingBackground.js`, new path), using the same `fetch` +
  `AbortController(8s)` + silent-catch pattern as `NaviProfilingService._flush` — profiling must
  never block onboarding, and no real endpoint exists yet.
- `exportLocally(aggregate)` — `console.log(JSON.stringify(aggregate, null, 2))`, called
  unconditionally in `__DEV__` right before `sendResults`, so the payload is inspectable in the
  Metro log during development. No separate debug screen or file export — simplest option that
  fits the project as-is.

## Verification plan

No Jest config exists in this project, so:

- A standalone Node script under `services/__manual__/` importing the pure calculation/
  aggregation functions, asserting: a skip produces `data: {}` with `completed:false` /
  `skipped:true`; the aggregate always has exactly 4 `games` entries; an abandoned mid-flow
  session fills remaining slots as `skipped: true`.
- A manual QA checklist (delivered in the final implementation summary): complete all 4 games;
  skip all 4; a mixed run; force-quit mid-flow and verify next-launch finalization.

## Constants flagged as tunable (not specified exactly by the data-collection doc)

| Constant | Value chosen | Used in |
|---|---|---|
| `maxToleratedDeviation` | 40 (viewBox units) | `dragPrecision` |
| smoothness `k` | 0.4 | `movementSmoothness` |
| hesitation ceiling | 6s | `readingComfortScore` |
| reference reading speed | 200 wpm | `readingComfortScore` |
| read-time deviation ceiling | 1.0 (100%) | `readingComfortScore` |
| find-time reference floor | 2s | `detailProcessingAffinity` |
| decoy-hit penalty | 0.05 per hit | `detailProcessingAffinity` |
