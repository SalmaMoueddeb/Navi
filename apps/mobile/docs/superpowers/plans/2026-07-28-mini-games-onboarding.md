# Mini-Games Behavioral Onboarding Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Port the 4 mini-game mockups into React Native screens, orchestrate them as a post-auth onboarding flow, and produce/send a single aggregated JSON payload matching `mascot_mini_games_docs/mini-games-data-collection-doc.md`.

**Architecture:** Pure calculation/aggregation/persistence logic is written as CommonJS modules (`module.exports`/`require`) so it can be unit-tested with plain `node`, independent of Jest or React Native — this project has neither installed. React Native UI (screens, gestures, sensors) stays ESM `import`/`export` per the existing codebase convention and is verified manually (no RN Testing Library exists here, and adding one is out of scope). Full spec: `docs/superpowers/specs/2026-07-28-mini-games-onboarding-design.md`.

**Tech Stack:** Expo Router, React Native 0.81 (JS, not TS), `react-native-svg`, `expo-linear-gradient`, `expo-image`, `expo-sensors` (new), `expo-asset` (new, for resolving the pre-existing intro artwork SVGs to a loadable URI), `@react-native-async-storage/async-storage`, plain `PanResponder` for drag/touch (no `react-native-gesture-handler`, to avoid requiring a `GestureHandlerRootView` setup change).

## Global Constraints

- `gameId`/`gameName` pairs are exactly: `follow-path`/"Suis le chemin", `reading-challenge`/"Défi de lecture", `pattern-detective`/"Détective de motifs", `tilt-labyrinth`/"Labyrinthe à bascule" — this fixed order is the play order.
- Every envelope has the shape `{ gameId, gameName, timestamp (ms epoch), completed, skipped, duration (ms), data }`.
- A skip always produces `completed: false, skipped: true, data: {}` — never a partially-filled `data`.
- No field name may reference a named medical condition — stay at the symptom/functional level (this only matters for `data` field names, which are already fixed by the doc and this plan).
- The final aggregate (`{ sessionId, userId, startedAt, completedAt, games }`) always has exactly 4 entries in `games`.
- No new test runner, no `react-native-gesture-handler`/`expo-blur` additions.

---

## File Structure

```text
services/
  uuid.js                        — generateUuidV4() [CommonJS]
  miniGamesConfig.js              — MINI_GAMES metadata (id/name, play order) [CommonJS]
  MiniGamesResultsService.js      — envelope builders, aggregateSession, sendResults, exportLocally [CommonJS]
  MiniGamesSessionStore.js        — AsyncStorage-backed persistence + abandonment finalize [CommonJS, injectable storage]
  __manual__/
    uuid.check.js
    miniGamesResults.check.js
    miniGamesSessionStore.check.js
    followPathCalculations.check.js
    readingChallengeCalculations.check.js
    patternDetectiveCalculations.check.js
    tiltLabyrinthCalculations.check.js
components/mini-games/
  theme.js                        — color tokens + gradients [ESM]
  GameChrome.js                    — TopBar/Footer/SkipButton/Buttons/MetricRow/ResultsPanel/ScreenBackground/IntroArt [ESM]
  calculations/
    followPathCalculations.js     [CommonJS]
    readingChallengeCalculations.js [CommonJS]
    patternDetectiveCalculations.js [CommonJS]
    tiltLabyrinthCalculations.js  [CommonJS]
  FollowPathGame.js                [ESM]
  ReadingChallengeGame.js          [ESM]
  PatternDetectiveGame.js          [ESM]
  TiltLabyrinthGame.js             [ESM]
  MiniGamesOnboarding.js           [ESM]
app/
  _layout.js                      — modified: route through miniGames step post-auth
```

**Why CommonJS for the pure-logic files:** Babel/Metro compiles ESM fine for the RN bundle, but these files also need to run under plain `node script.js` for verification (no Jest). Node treats `.js` as CommonJS by default here (no `"type": "module"` in `package.json`), so `module.exports`/`require` is the syntax that works in both places without adding any transpilation tooling. RN/ESM files importing them (e.g. `import { computeFollowPathMetrics } from './calculations/followPathCalculations'`) work fine — Babel's CommonJS interop resolves named imports from `module.exports = { ... }` correctly.

---

### Task 1: `uuid.js`

**Files:**
- Create: `services/uuid.js`
- Test: `services/__manual__/uuid.check.js`

**Interfaces:**
- Produces: `generateUuidV4(): string` — used by Task 13 (orchestrator) for `sessionId`.

- [ ] **Step 1: Write the failing check script**

```js
// services/__manual__/uuid.check.js
const assert = require('assert');
const { generateUuidV4 } = require('../uuid');

const id1 = generateUuidV4();
const id2 = generateUuidV4();
assert.match(id1, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
assert.notStrictEqual(id1, id2, 'two calls must not produce the same id');

console.log('uuid.check.js: OK');
```

- [ ] **Step 2: Run it to confirm it fails**

Run: `node services/__manual__/uuid.check.js`
Expected: `Error: Cannot find module '../uuid'`

- [ ] **Step 3: Implement `uuid.js`**

```js
// services/uuid.js
function generateUuidV4() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

module.exports = { generateUuidV4 };
```

- [ ] **Step 4: Run it to confirm it passes**

Run: `node services/__manual__/uuid.check.js`
Expected: `uuid.check.js: OK`

- [ ] **Step 5: Commit**

```bash
git add services/uuid.js services/__manual__/uuid.check.js
git commit -m "feat(mobile): add local uuid v4 generator for mini-games sessions"
```

---

### Task 2: `miniGamesConfig.js` + `MiniGamesResultsService.js`

**Files:**
- Create: `services/miniGamesConfig.js`
- Create: `services/MiniGamesResultsService.js`
- Test: `services/__manual__/miniGamesResults.check.js`

**Interfaces:**
- Produces: `MINI_GAMES: Array<{ id: string, name: string }>` (length 4, in play order) — used by Tasks 3 (`MiniGamesSessionStore.js`) and 12 (orchestrator).
- Produces: `buildGameEnvelope(gameId, gameName, { completed, skipped, duration, data }): Envelope`
- Produces: `buildSkipEnvelope(gameId, gameName, duration): Envelope` (forces `completed:false, skipped:true, data:{}`)
- Produces: `buildCompleteEnvelope(gameId, gameName, duration, data): Envelope`
- Produces: `aggregateSession({ sessionId, userId, startedAt, completedAt, games }): Aggregate` — throws if `games.length !== 4`.
- Produces: `exportLocally(aggregate): void` — `console.log`s pretty JSON.
- Produces: `sendResults(aggregate): Promise<void>` — POSTs to `${BACKEND_URL}/api/v1/mini-games`, never throws.
- Produces: `BACKEND_URL: string`.
- Consumes: nothing from earlier tasks.

- [ ] **Step 1: Write the failing check script**

```js
// services/__manual__/miniGamesResults.check.js
const assert = require('assert');
const {
  buildGameEnvelope,
  buildSkipEnvelope,
  buildCompleteEnvelope,
  aggregateSession,
} = require('../MiniGamesResultsService');
const { MINI_GAMES } = require('../miniGamesConfig');

assert.strictEqual(MINI_GAMES.length, 4);
assert.deepStrictEqual(
  MINI_GAMES.map((g) => g.id),
  ['follow-path', 'reading-challenge', 'pattern-detective', 'tilt-labyrinth']
);

const skip = buildSkipEnvelope('follow-path', 'Suis le chemin', 1234);
assert.strictEqual(skip.completed, false);
assert.strictEqual(skip.skipped, true);
assert.deepStrictEqual(skip.data, {});
assert.strictEqual(skip.duration, 1234);
assert.strictEqual(typeof skip.timestamp, 'number');

const complete = buildCompleteEnvelope('reading-challenge', 'Défi de lecture', 5000, { accuracy: 0.8 });
assert.strictEqual(complete.completed, true);
assert.strictEqual(complete.skipped, false);
assert.deepStrictEqual(complete.data, { accuracy: 0.8 });

const generic = buildGameEnvelope('pattern-detective', 'Détective de motifs', {
  completed: true,
  skipped: false,
  duration: 999,
  data: { foundRatio: 1 },
});
assert.strictEqual(generic.gameId, 'pattern-detective');

const fourGames = [skip, complete, generic, buildSkipEnvelope('tilt-labyrinth', 'Labyrinthe à bascule', 0)];
const aggregate = aggregateSession({
  sessionId: 'sid',
  userId: 'uid',
  startedAt: 1000,
  completedAt: 2000,
  games: fourGames,
});
assert.strictEqual(aggregate.games.length, 4);

assert.throws(() => aggregateSession({ sessionId: 's', userId: 'u', startedAt: 1, completedAt: 2, games: [skip, complete] }));

console.log('miniGamesResults.check.js: OK');
```

- [ ] **Step 2: Run it to confirm it fails**

Run: `node services/__manual__/miniGamesResults.check.js`
Expected: `Error: Cannot find module '../MiniGamesResultsService'`

- [ ] **Step 3: Implement `miniGamesConfig.js`**

```js
// services/miniGamesConfig.js
const MINI_GAMES = [
  { id: 'follow-path', name: 'Suis le chemin' },
  { id: 'reading-challenge', name: 'Défi de lecture' },
  { id: 'pattern-detective', name: 'Détective de motifs' },
  { id: 'tilt-labyrinth', name: 'Labyrinthe à bascule' },
];

module.exports = { MINI_GAMES };
```

- [ ] **Step 4: Implement `MiniGamesResultsService.js`**

```js
// services/MiniGamesResultsService.js
const BACKEND_URL = 'http://192.168.1.117:8000';

function buildGameEnvelope(gameId, gameName, { completed, skipped, duration, data }) {
  return { gameId, gameName, timestamp: Date.now(), completed, skipped, duration, data };
}

function buildSkipEnvelope(gameId, gameName, duration) {
  return buildGameEnvelope(gameId, gameName, { completed: false, skipped: true, duration, data: {} });
}

function buildCompleteEnvelope(gameId, gameName, duration, data) {
  return buildGameEnvelope(gameId, gameName, { completed: true, skipped: false, duration, data });
}

function aggregateSession({ sessionId, userId, startedAt, completedAt, games }) {
  if (!Array.isArray(games) || games.length !== 4) {
    throw new Error(`aggregateSession requires exactly 4 games, got ${games ? games.length : 'null'}`);
  }
  return { sessionId, userId, startedAt, completedAt, games };
}

function exportLocally(aggregate) {
  console.log(JSON.stringify(aggregate, null, 2));
}

async function sendResults(aggregate) {
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8000);
    await fetch(`${BACKEND_URL}/api/v1/mini-games`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(aggregate),
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
  } catch (e) {
    console.debug('Navi mini-games send error:', e.message);
  }
}

module.exports = {
  buildGameEnvelope,
  buildSkipEnvelope,
  buildCompleteEnvelope,
  aggregateSession,
  exportLocally,
  sendResults,
  BACKEND_URL,
};
```

- [ ] **Step 5: Run it to confirm it passes**

Run: `node services/__manual__/miniGamesResults.check.js`
Expected: `miniGamesResults.check.js: OK`

- [ ] **Step 6: Commit**

```bash
git add services/miniGamesConfig.js services/MiniGamesResultsService.js services/__manual__/miniGamesResults.check.js
git commit -m "feat(mobile): add mini-games envelope/aggregation service"
```

---

### Task 3: `MiniGamesSessionStore.js`

**Files:**
- Create: `services/MiniGamesSessionStore.js`
- Test: `services/__manual__/miniGamesSessionStore.check.js`

**Interfaces:**
- Consumes: `buildSkipEnvelope`, `aggregateSession`, `exportLocally`, `sendResults` from `./MiniGamesResultsService` (Task 2); `MINI_GAMES` from `./miniGamesConfig` (Task 2).
- Produces: `createMiniGamesSessionStore(storage): { load, save, clear, finalizeAbandonedSessionIfAny, STORAGE_KEY }` where `storage` is any object with async `getItem(key)`, `setItem(key, value)`, `removeItem(key)` (matches `@react-native-async-storage/async-storage`'s API) — used by Tasks 12 and 13. `storage` must be passed explicitly; this module never imports the real AsyncStorage package itself, so it stays plain-Node-testable.
- `finalizeAbandonedSessionIfAny()` returns the built `Aggregate` if a leftover session was found and finalized, else `null`.

- [ ] **Step 1: Write the failing check script**

```js
// services/__manual__/miniGamesSessionStore.check.js
const assert = require('assert');
const { createMiniGamesSessionStore } = require('../MiniGamesSessionStore');

function createFakeStorage() {
  const map = new Map();
  return {
    async getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    async setItem(key, value) {
      map.set(key, value);
    },
    async removeItem(key) {
      map.delete(key);
    },
    _map: map,
  };
}

(async () => {
  const storage = createFakeStorage();
  const store = createMiniGamesSessionStore(storage);

  assert.strictEqual(await store.finalizeAbandonedSessionIfAny(), null, 'no session yet, nothing to finalize');

  await store.save({
    sessionId: 'sid-1',
    userId: 'uid-1',
    startedAt: 1000,
    games: [
      { gameId: 'follow-path', gameName: 'Suis le chemin', timestamp: 1500, completed: true, skipped: false, duration: 500, data: { dragPrecision: 0.9 } },
      null,
      null,
      null,
    ],
  });

  const loaded = await store.load();
  assert.strictEqual(loaded.sessionId, 'sid-1');
  assert.strictEqual(loaded.games.filter(Boolean).length, 1);

  const aggregate = await store.finalizeAbandonedSessionIfAny();
  assert.strictEqual(aggregate.games.length, 4);
  assert.strictEqual(aggregate.games[0].completed, true);
  for (let i = 1; i < 4; i++) {
    assert.strictEqual(aggregate.games[i].completed, false);
    assert.strictEqual(aggregate.games[i].skipped, true);
    assert.deepStrictEqual(aggregate.games[i].data, {});
    assert.strictEqual(aggregate.games[i].duration, 0);
  }

  assert.strictEqual(await store.load(), null, 'session must be cleared after finalizing');
  assert.strictEqual(await store.finalizeAbandonedSessionIfAny(), null, 'finalizing twice must be a no-op');

  console.log('miniGamesSessionStore.check.js: OK');
})();
```

- [ ] **Step 2: Run it to confirm it fails**

Run: `node services/__manual__/miniGamesSessionStore.check.js`
Expected: `Error: Cannot find module '../MiniGamesSessionStore'`

- [ ] **Step 3: Implement `MiniGamesSessionStore.js`**

```js
// services/MiniGamesSessionStore.js
const { buildSkipEnvelope, aggregateSession, exportLocally, sendResults } = require('./MiniGamesResultsService');
const { MINI_GAMES } = require('./miniGamesConfig');

const STORAGE_KEY = '@navi/mini_games_session';

function createMiniGamesSessionStore(storage) {
  async function load() {
    const raw = await storage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  }

  async function save(session) {
    await storage.setItem(STORAGE_KEY, JSON.stringify(session));
  }

  async function clear() {
    await storage.removeItem(STORAGE_KEY);
  }

  async function finalizeAbandonedSessionIfAny() {
    const session = await load();
    if (!session) return null;

    const filledGames = session.games.map((g, i) => {
      if (g) return g;
      const meta = MINI_GAMES[i];
      return buildSkipEnvelope(meta.id, meta.name, 0);
    });

    const aggregate = aggregateSession({
      sessionId: session.sessionId,
      userId: session.userId,
      startedAt: session.startedAt,
      completedAt: Date.now(),
      games: filledGames,
    });

    exportLocally(aggregate);
    await sendResults(aggregate);
    await clear();
    return aggregate;
  }

  return { load, save, clear, finalizeAbandonedSessionIfAny, STORAGE_KEY };
}

module.exports = { createMiniGamesSessionStore, STORAGE_KEY };
```

- [ ] **Step 4: Run it to confirm it passes**

Run: `node services/__manual__/miniGamesSessionStore.check.js`
Expected: `miniGamesSessionStore.check.js: OK`

- [ ] **Step 5: Commit**

```bash
git add services/MiniGamesSessionStore.js services/__manual__/miniGamesSessionStore.check.js
git commit -m "feat(mobile): add mini-games session persistence and abandonment finalization"
```

---

### Task 4: `theme.js` + `GameChrome.js`

**Files:**
- Modify: `package.json`, `package-lock.json` (via `npx expo install expo-asset`)
- Create: `components/mini-games/theme.js`
- Create: `components/mini-games/GameChrome.js`

**Interfaces:**
- Produces: `COLORS`, `GRADIENTS` from `theme.js`.
- Produces from `GameChrome.js`: `ScreenBackground`, `TopBar({ label, timerText, onSkip? })`, `SkipButton({ onPress })`, `Footer({ scoreLabel, scoreValue })`, `PrimaryButton({ children, onPress, disabled? })`, `SecondaryButton({ children, onPress })`, `MetricRow({ label, value })`, `ResultsPanel({ children, note? })`, `IntroArt({ source, kind, size? })` (`kind` is `'svg'` or `'gif'`; `source` is a `require(...)` module reference) — consumed by all 4 game components (Tasks 6, 8, 10, 12).
- No automated test: this is presentational-only RN UI with no calculation logic. Verified in Task 6 by rendering `FollowPathGame` (the first consumer) in the Expo dev client and visually checking it against `mascot_mini_games_docs/follow-the-path-mockup (1).html`.

- [ ] **Step 1: Add the `expo-asset` dependency**

Run: `npx expo install expo-asset`
Expected: `package.json`'s `dependencies` gains an `expo-asset` entry (it was already present transitively but missing from `node_modules` at the time this plan was written; installing it directly makes it reliable). `IntroArt` (Step 3 below) needs it to resolve a local `.svg` asset to a loadable URI for `react-native-svg`'s `SvgUri`.

- [ ] **Step 2: Implement `theme.js`**

```js
// components/mini-games/theme.js
export const COLORS = {
  c1: '#cfe8ff',
  c2: '#8b9cf0',
  c3: '#b98fe8',
  c4: '#f3a6cf',
  bg: '#d9c9ee',
  ink: '#2b2540',
  space: '#241d3a',
};

export const GRADIENTS = {
  screenBg: ['#e7dcf7', COLORS.bg],
  timerPill: [COLORS.c2, COLORS.c3],
  primaryButton: [COLORS.c2, COLORS.c3],
};
```

- [ ] **Step 3: Implement `GameChrome.js`**

```js
// components/mini-games/GameChrome.js
import { Asset } from 'expo-asset';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { SvgUri } from 'react-native-svg';
import { COLORS, GRADIENTS } from './theme';

// `source` is a `require('../../assets/images/x.svg' | '.gif')` module reference.
// SVGs are resolved to a loadable file URI via expo-asset, then rendered with
// react-native-svg's SvgUri (no metro/babel transform needed for local .svg files).
// GIFs are rendered directly through expo-image, which supports animated GIF.
export function IntroArt({ source, kind, size = 160 }) {
  const [uri, setUri] = useState(null);

  useEffect(() => {
    if (kind !== 'svg') return;
    let mounted = true;
    Asset.fromModule(source)
      .downloadAsync()
      .then((asset) => {
        if (mounted) setUri(asset.localUri || asset.uri);
      });
    return () => {
      mounted = false;
    };
  }, [source, kind]);

  if (kind === 'gif') {
    return <Image source={source} style={{ width: size, height: size }} contentFit="contain" />;
  }
  if (!uri) return <View style={{ width: size, height: size }} />;
  return <SvgUri uri={uri} width={size} height={size} />;
}

export function ScreenBackground({ children }) {
  return (
    <LinearGradient colors={GRADIENTS.screenBg} style={s.fill}>
      <SafeAreaView style={s.fill}>{children}</SafeAreaView>
    </LinearGradient>
  );
}

export function SkipButton({ onPress }) {
  return (
    <Pressable onPress={onPress} style={s.skipBtn} hitSlop={8}>
      <Text style={s.skipBtnText}>Passer</Text>
    </Pressable>
  );
}

export function TopBar({ label, timerText, onSkip }) {
  return (
    <View style={s.topbar}>
      <Text style={s.topbarLabel}>{label}</Text>
      <View style={s.topbarRight}>
        <View style={s.timerPillWrap}>
          <LinearGradient colors={GRADIENTS.timerPill} style={s.timerPill}>
            <Text style={s.timerText}>{timerText}</Text>
          </LinearGradient>
        </View>
        {onSkip ? <SkipButton onPress={onSkip} /> : null}
      </View>
    </View>
  );
}

export function Footer({ scoreLabel, scoreValue }) {
  return (
    <View style={s.footer}>
      <Text style={s.footerLabel}>{scoreLabel}</Text>
      <Text style={s.footerValue}>{scoreValue}</Text>
    </View>
  );
}

export function PrimaryButton({ children, onPress, disabled }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} style={({ pressed }) => [s.primaryBtnWrap, pressed && s.pressedScale]}>
      <LinearGradient colors={GRADIENTS.primaryButton} style={[s.primaryBtn, disabled && s.disabled]}>
        <Text style={s.primaryBtnText}>{children}</Text>
      </LinearGradient>
    </Pressable>
  );
}

export function SecondaryButton({ children, onPress }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [s.secondaryBtn, pressed && s.pressedScale]}>
      <Text style={s.secondaryBtnText}>{children}</Text>
    </Pressable>
  );
}

export function MetricRow({ label, value }) {
  return (
    <View style={s.metricRow}>
      <Text style={s.metricLabel}>{label}</Text>
      <Text style={s.metricValue}>{value}</Text>
    </View>
  );
}

export function ResultsPanel({ children, note }) {
  return (
    <View style={s.resultsPanel}>
      {children}
      {note ? <Text style={s.note}>{note}</Text> : null}
    </View>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1 },
  topbar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 20, paddingTop: 8, paddingBottom: 14 },
  topbarLabel: { fontSize: 14, fontWeight: '600', color: COLORS.ink, opacity: 0.7 },
  topbarRight: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  timerPillWrap: { borderRadius: 999, overflow: 'hidden' },
  timerPill: { paddingHorizontal: 14, paddingVertical: 5, borderRadius: 999, minWidth: 48, alignItems: 'center' },
  timerText: { fontSize: 13, fontWeight: '700', color: '#fff' },
  skipBtn: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: 'rgba(139,156,240,0.4)', backgroundColor: 'rgba(255,255,255,0.5)' },
  skipBtnText: { fontSize: 12, fontWeight: '700', color: COLORS.ink, opacity: 0.75 },
  footer: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 14 },
  footerLabel: { fontSize: 12, color: COLORS.ink, opacity: 0.6 },
  footerValue: { fontSize: 20, fontWeight: '700', color: COLORS.ink },
  primaryBtnWrap: { alignSelf: 'center', borderRadius: 999, overflow: 'hidden', marginTop: 4 },
  primaryBtn: { paddingHorizontal: 22, paddingVertical: 12, borderRadius: 999, alignItems: 'center' },
  primaryBtnText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  disabled: { opacity: 0.5 },
  secondaryBtn: { alignSelf: 'center', paddingHorizontal: 22, paddingVertical: 12, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.7)', borderWidth: 1, borderColor: 'rgba(139,156,240,0.3)', marginTop: 4 },
  secondaryBtnText: { color: COLORS.ink, fontWeight: '700', fontSize: 14 },
  pressedScale: { transform: [{ scale: 0.96 }] },
  metricRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', paddingHorizontal: 14, paddingVertical: 10, backgroundColor: 'rgba(255,255,255,0.55)', borderRadius: 12, marginBottom: 8 },
  metricLabel: { fontSize: 12, color: COLORS.ink, opacity: 0.65 },
  metricValue: { fontSize: 15, color: COLORS.ink, fontWeight: '700' },
  resultsPanel: { flex: 1, justifyContent: 'center', paddingHorizontal: 22 },
  note: { fontSize: 12, color: COLORS.ink, opacity: 0.7, lineHeight: 18, marginTop: 6, textAlign: 'center' },
});
```

- [ ] **Step 4: Commit**

```bash
git add package.json package-lock.json components/mini-games/theme.js components/mini-games/GameChrome.js
git commit -m "feat(mobile): add shared visual chrome and intro artwork for mini-games screens"
```

---

### Task 5: `followPathCalculations.js`

**Files:**
- Create: `components/mini-games/calculations/followPathCalculations.js`
- Test: `components/mini-games/calculations/__manual__/followPathCalculations.check.js`

**Interfaces:**
- Produces: `sampleGuidePath(sampleCount = 200): Array<{x,y}>`, `nearestDistance(point, samplePoints): number`, `computeFollowPathMetrics({ deviations, angleDeltas, correctionsCount }): { dragPrecision, movementSmoothness, tremorDetected, deviationSamples, correctionsCount }` — consumed by Task 6 (`FollowPathGame.js`).

- [ ] **Step 1: Write the failing check script**

```js
// components/mini-games/calculations/__manual__/followPathCalculations.check.js
const assert = require('assert');
const { sampleGuidePath, nearestDistance, computeFollowPathMetrics } = require('../followPathCalculations');

const samples = sampleGuidePath(200);
assert.strictEqual(samples.length, 201);
// Endpoints must match the mockup's guide path start/finish.
assert.ok(Math.abs(samples[0].x - 20) < 0.01 && Math.abs(samples[0].y - 65) < 0.01);
assert.ok(Math.abs(samples[samples.length - 1].x - 258) < 0.01 && Math.abs(samples[samples.length - 1].y - 275) < 0.01);

const d = nearestDistance({ x: 20, y: 65 }, samples);
assert.ok(d < 0.01, 'distance from a point on the path should be ~0');

const precise = computeFollowPathMetrics({
  deviations: [2, 3, 2, 3, 2, 3, 2, 3, 2, 3, 2, 3],
  angleDeltas: [0.01, 0.02, 0.01, 0.02],
  correctionsCount: 1,
});
assert.ok(precise.dragPrecision > 0.9, 'low deviation should give high dragPrecision');
assert.ok(precise.movementSmoothness > 0.9, 'low angle jitter should give high smoothness');
assert.strictEqual(precise.deviationSamples.length, 12);
assert.strictEqual(precise.correctionsCount, 1);

const jittery = computeFollowPathMetrics({
  deviations: [1, 8, 1, 9, 1, 8, 1, 9, 1, 8],
  angleDeltas: [3, 3, 3, 3],
  correctionsCount: 8,
});
assert.strictEqual(jittery.tremorDetected, true, 'alternating small deviations should flag tremor');

console.log('followPathCalculations.check.js: OK');
```

- [ ] **Step 2: Run it to confirm it fails**

Run: `node components/mini-games/calculations/__manual__/followPathCalculations.check.js`
Expected: `Error: Cannot find module '../followPathCalculations'`

- [ ] **Step 3: Implement `followPathCalculations.js`**

```js
// components/mini-games/calculations/followPathCalculations.js
// Same two cubic-Bezier segments as the mockup's guide path:
// M 20 65 C 100 65, 60 160, 130 155 C 220 150, 190 260, 258 275
const SEGMENT_1 = { p0: { x: 20, y: 65 }, p1: { x: 100, y: 65 }, p2: { x: 60, y: 160 }, p3: { x: 130, y: 155 } };
const SEGMENT_2 = { p0: { x: 130, y: 155 }, p1: { x: 220, y: 150 }, p2: { x: 190, y: 260 }, p3: { x: 258, y: 275 } };

const MAX_TOLERATED_DEVIATION = 40;
const SMOOTHNESS_K = 0.4;

function cubicBezierPoint(seg, t) {
  const mt = 1 - t;
  const x = mt * mt * mt * seg.p0.x + 3 * mt * mt * t * seg.p1.x + 3 * mt * t * t * seg.p2.x + t * t * t * seg.p3.x;
  const y = mt * mt * mt * seg.p0.y + 3 * mt * mt * t * seg.p1.y + 3 * mt * t * t * seg.p2.y + t * t * t * seg.p3.y;
  return { x, y };
}

function sampleGuidePath(sampleCount = 200) {
  const points = [];
  const half = Math.floor(sampleCount / 2);
  for (let i = 0; i <= half; i++) points.push(cubicBezierPoint(SEGMENT_1, i / half));
  for (let i = 1; i <= sampleCount - half; i++) points.push(cubicBezierPoint(SEGMENT_2, i / (sampleCount - half)));
  return points;
}

function nearestDistance(point, samplePoints) {
  let best = Infinity;
  for (const p of samplePoints) {
    const d = Math.hypot(p.x - point.x, p.y - point.y);
    if (d < best) best = d;
  }
  return best;
}

function average(values) {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function subsample(values, count) {
  if (values.length <= count) return values.slice();
  const result = [];
  for (let i = 0; i < count; i++) {
    const idx = Math.floor((i / (count - 1)) * (values.length - 1));
    result.push(values[idx]);
  }
  return result;
}

function detectTremor(deviations) {
  if (deviations.length < 6) return false;
  let directionChanges = 0;
  for (let i = 2; i < deviations.length; i++) {
    const prevDelta = deviations[i - 1] - deviations[i - 2];
    const currDelta = deviations[i] - deviations[i - 1];
    if (prevDelta !== 0 && currDelta !== 0 && Math.sign(prevDelta) !== Math.sign(currDelta)) {
      directionChanges++;
    }
  }
  const changeRatio = directionChanges / deviations.length;
  const mean = average(deviations);
  const variance = average(deviations.map((d) => (d - mean) ** 2));
  const stdDev = Math.sqrt(variance);
  return changeRatio > 0.5 && stdDev < 6 && mean < 15;
}

function computeFollowPathMetrics({ deviations, angleDeltas, correctionsCount }) {
  const avgDeviation = average(deviations);
  const dragPrecision = clamp(1 - avgDeviation / MAX_TOLERATED_DEVIATION, 0, 1);
  const avgAngleDelta = average(angleDeltas);
  const movementSmoothness = clamp(1 - avgAngleDelta * SMOOTHNESS_K, 0, 1);
  const tremorDetected = detectTremor(deviations);
  const deviationSamples = subsample(deviations, 12);
  return { dragPrecision, movementSmoothness, tremorDetected, deviationSamples, correctionsCount };
}

module.exports = { sampleGuidePath, nearestDistance, computeFollowPathMetrics, MAX_TOLERATED_DEVIATION, SMOOTHNESS_K };
```

- [ ] **Step 4: Run it to confirm it passes**

Run: `node components/mini-games/calculations/__manual__/followPathCalculations.check.js`
Expected: `followPathCalculations.check.js: OK`

- [ ] **Step 5: Commit**

```bash
git add components/mini-games/calculations/followPathCalculations.js components/mini-games/calculations/__manual__/followPathCalculations.check.js
git commit -m "feat(mobile): add follow-path metric calculations"
```

---

### Task 6: `FollowPathGame.js`

**Files:**
- Create: `components/mini-games/FollowPathGame.js`

**Interfaces:**
- Consumes: `sampleGuidePath`, `computeFollowPathMetrics` (Task 5); `ScreenBackground`, `TopBar`, `Footer`, `PrimaryButton`, `MetricRow`, `ResultsPanel`, `IntroArt` (Task 4); `COLORS` (Task 4); the `path.svg` asset at `assets/images/path.svg` (pre-existing in the project, per the design spec's "Intro screens" section).
- Produces: default export `FollowPathGame({ onFinish })` where `onFinish({ completed, skipped, duration, data })` is called exactly once. This exact prop contract (`onFinish` receiving `{completed, skipped, duration, data}`) is reused identically by Tasks 8, 10, 12 and consumed by Task 13 (orchestrator).
- No automated test (gesture/rendering component) — manual QA in Task 15.

- [ ] **Step 1: Implement `FollowPathGame.js`**

```js
// components/mini-games/FollowPathGame.js
import { useMemo, useRef, useState } from 'react';
import { PanResponder, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Defs, LinearGradient as SvgLinearGradient, Path, Stop } from 'react-native-svg';
import { computeFollowPathMetrics, sampleGuidePath } from './calculations/followPathCalculations';
import { Footer, IntroArt, MetricRow, PrimaryButton, ResultsPanel, ScreenBackground, TopBar } from './GameChrome';
import { COLORS } from './theme';

const VB_W = 284;
const VB_H = 320;
const START = { x: 20, y: 65 };
const FINISH = { x: 258, y: 275 };
const FINISH_RADIUS = 26;
const ON_TRACK_BAND = 16;
const GUIDE_D = 'M 20 65 C 100 65, 60 160, 130 155 C 220 150, 190 260, 258 275';

export default function FollowPathGame({ onFinish }) {
  const mountTimeRef = useRef(Date.now());
  const [arenaSize, setArenaSize] = useState({ width: 1, height: 1 });
  const [runnerPos, setRunnerPos] = useState(START);
  const [elapsedText, setElapsedText] = useState('0.0s');
  const [footerValue, setFooterValue] = useState('—');
  const [phase, setPhase] = useState('intro'); // 'intro' | 'play' | 'results'
  const [result, setResult] = useState(null);

  const samplePoints = useMemo(() => sampleGuidePath(200), []);
  const arenaSizeRef = useRef(arenaSize);
  arenaSizeRef.current = arenaSize;

  const dragging = useRef(false);
  const startTs = useRef(0);
  const deviations = useRef([]);
  const angleDeltas = useRef([]);
  const lastPoint = useRef(null);
  const lastAngle = useRef(null);
  const correctionsCount = useRef(0);
  const wasOffTrack = useRef(false);
  const finished = useRef(false);

  function toViewBox(x, y) {
    const size = arenaSizeRef.current;
    return { x: (x / size.width) * VB_W, y: (y / size.height) * VB_H };
  }

  function nearestDistance(point) {
    let best = Infinity;
    for (const p of samplePoints) {
      const d = Math.hypot(p.x - point.x, p.y - point.y);
      if (d < best) best = d;
    }
    return best;
  }

  function handleSkip() {
    onFinish({ completed: false, skipped: true, duration: Date.now() - mountTimeRef.current, data: {} });
  }

  function finishRound() {
    finished.current = true;
    dragging.current = false;
    const metrics = computeFollowPathMetrics({
      deviations: deviations.current,
      angleDeltas: angleDeltas.current,
      correctionsCount: correctionsCount.current,
    });
    setResult({ metrics, elapsed: (Date.now() - startTs.current) / 1000 });
    setPhase('results');
  }

  function handleContinue() {
    const data = { ...result.metrics, sensorType: 'touch' };
    onFinish({ completed: true, skipped: false, duration: Date.now() - mountTimeRef.current, data });
  }

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => !finished.current,
        onPanResponderGrant: (evt) => {
          const { locationX, locationY } = evt.nativeEvent;
          const v = toViewBox(locationX, locationY);
          const dStart = Math.hypot(v.x - START.x, v.y - START.y);
          if (dStart > 34) return;
          dragging.current = true;
          startTs.current = Date.now();
          deviations.current = [];
          angleDeltas.current = [];
          correctionsCount.current = 0;
          wasOffTrack.current = false;
          lastAngle.current = null;
          lastPoint.current = v;
          setFooterValue('100%');
          setRunnerPos(v);
        },
        onPanResponderMove: (evt) => {
          if (!dragging.current || finished.current) return;
          const { locationX, locationY } = evt.nativeEvent;
          const v = toViewBox(locationX, locationY);
          setRunnerPos(v);

          const dist = nearestDistance(v);
          deviations.current.push(dist);

          const offTrack = dist > ON_TRACK_BAND;
          if (!offTrack && wasOffTrack.current) correctionsCount.current += 1;
          wasOffTrack.current = offTrack;

          if (lastPoint.current) {
            const angle = Math.atan2(v.y - lastPoint.current.y, v.x - lastPoint.current.x);
            if (lastAngle.current !== null) {
              let delta = Math.abs(angle - lastAngle.current);
              if (delta > Math.PI) delta = 2 * Math.PI - delta;
              angleDeltas.current.push(delta);
            }
            lastAngle.current = angle;
          }
          lastPoint.current = v;

          const avgDevSoFar = deviations.current.reduce((a, b) => a + b, 0) / deviations.current.length;
          const onTrackPct = Math.max(0, Math.round(100 - avgDevSoFar * 2.2));
          setFooterValue(`${onTrackPct}%`);
          setElapsedText(`${((Date.now() - startTs.current) / 1000).toFixed(1)}s`);

          const dFinish = Math.hypot(v.x - FINISH.x, v.y - FINISH.y);
          if (dFinish < FINISH_RADIUS) finishRound();
        },
        onPanResponderRelease: () => {
          dragging.current = false;
        },
      }),
    []
  );

  if (phase === 'intro') {
    return (
      <ScreenBackground>
        <TopBar label="Suis le chemin" timerText="0.0s" onSkip={handleSkip} />
        <View style={s.introWrap}>
          <IntroArt source={require('../../assets/images/path.svg')} kind="svg" size={160} />
          <Text style={s.prompt}>Appuie sur le point de départ et fais glisser ton doigt en suivant la ligne jusqu'à l'arrivée.</Text>
          <PrimaryButton onPress={() => setPhase('play')}>Commencer</PrimaryButton>
        </View>
      </ScreenBackground>
    );
  }

  if (phase === 'results' && result) {
    const { metrics, elapsed } = result;
    let note;
    if (metrics.dragPrecision > 0.75 && metrics.correctionsCount <= 2) {
      note = 'Tracé stable et précis — les cibles tactiles par défaut devraient bien fonctionner.';
    } else if (metrics.dragPrecision < 0.5 || metrics.correctionsCount >= 6) {
      note = 'La déviation et les corrections suggèrent que la précision fine est plus difficile ici.';
    } else {
      note = 'Un peu de dérive détectée — des cibles légèrement plus grandes peuvent aider.';
    }
    return (
      <ScreenBackground>
        <TopBar label="Suis le chemin" timerText={`${elapsed.toFixed(1)}s`} />
        <ResultsPanel note={note}>
          <MetricRow label="Précision du tracé" value={metrics.dragPrecision.toFixed(2)} />
          <MetricRow label="Corrections" value={String(metrics.correctionsCount)} />
          <MetricRow label="Fluidité" value={metrics.movementSmoothness.toFixed(2)} />
          <PrimaryButton onPress={handleContinue}>Continuer</PrimaryButton>
        </ResultsPanel>
      </ScreenBackground>
    );
  }

  return (
    <ScreenBackground>
      <TopBar label="Suis le chemin" timerText={elapsedText} onSkip={handleSkip} />
      <View
        style={s.arena}
        onLayout={(e) => setArenaSize({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })}
        {...panResponder.panHandlers}
      >
        <Svg width="100%" height="100%" viewBox={`0 0 ${VB_W} ${VB_H}`} style={StyleSheet.absoluteFill}>
          <Defs>
            <SvgLinearGradient id="pathGrad" x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0%" stopColor={COLORS.c3} />
              <Stop offset="100%" stopColor={COLORS.c4} />
            </SvgLinearGradient>
          </Defs>
          <Path d={GUIDE_D} stroke="url(#pathGrad)" strokeWidth={6} fill="none" strokeLinecap="round" strokeDasharray="2 14" />
          <Circle cx={START.x} cy={START.y} r={7} fill={COLORS.c3} />
          <Circle cx={FINISH.x} cy={FINISH.y} r={7} fill={COLORS.c2} />
          <Circle cx={runnerPos.x} cy={runnerPos.y} r={13} fill={COLORS.c2} opacity={0.9} />
        </Svg>
        <Text style={[s.prompt, s.promptOverlay]}>Appuie sur le point de départ et fais glisser ton doigt en suivant la ligne.</Text>
      </View>
      <Footer scoreLabel="Sur le chemin" scoreValue={footerValue} />
    </ScreenBackground>
  );
}

const s = StyleSheet.create({
  arena: { flex: 1, marginHorizontal: 20, borderRadius: 22, overflow: 'hidden', backgroundColor: 'rgba(255,255,255,0.3)' },
  prompt: { textAlign: 'center', fontSize: 12, color: COLORS.ink, opacity: 0.65, paddingHorizontal: 12 },
  promptOverlay: { position: 'absolute', bottom: 10, left: 12, right: 12, fontSize: 11 },
  introWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 18, paddingHorizontal: 24 },
});
```

Note: `s.prompt` is now the shared base text style (used standalone on the intro screen); `s.promptOverlay` layers absolute positioning on top of it for the in-arena usage during play, combined as `[s.prompt, s.promptOverlay]`.

- [ ] **Step 2: Manual check**

Run: `Skill(run)` or `npx expo start`, open the app to a temporary route that renders `<FollowPathGame onFinish={(r) => console.log(r)} />` (e.g. temporarily swap it in for one tab screen). Confirm: the intro screen shows the `path.svg` artwork and a "Commencer" button before any dragging is possible; tapping it reveals the arena. Dragging from the start dot traces the path, releasing early lets you re-grab, reaching the finish dot shows the results panel, "Passer" (visible on both the intro and play screens) logs a `{skipped:true, data:{}}` result immediately, "Continuer" logs a `{completed:true}` result with populated `data`.

- [ ] **Step 3: Commit**

```bash
git add components/mini-games/FollowPathGame.js
git commit -m "feat(mobile): port follow-the-path mini-game to React Native"
```

---

### Task 7: `readingChallengeCalculations.js`

**Files:**
- Create: `components/mini-games/calculations/readingChallengeCalculations.js`
- Test: `components/mini-games/calculations/__manual__/readingChallengeCalculations.check.js`

**Interfaces:**
- Produces: `computeReadingChallengeMetrics(perRoundSamples: Array<{readTime, hesitation, correct, wordCount}>): { readingComfortScore, avgReadTime, avgHesitation, accuracy, roundsCompleted, perRoundSamples }` — consumed by Task 8.

- [ ] **Step 1: Write the failing check script**

```js
// components/mini-games/calculations/__manual__/readingChallengeCalculations.check.js
const assert = require('assert');
const { computeReadingChallengeMetrics } = require('../readingChallengeCalculations');

const comfortable = computeReadingChallengeMetrics([
  { readTime: 3, hesitation: 1, correct: true, wordCount: 10 },
  { readTime: 6, hesitation: 1.5, correct: true, wordCount: 20 },
  { readTime: 9, hesitation: 1, correct: true, wordCount: 30 },
]);
assert.strictEqual(comfortable.accuracy, 1);
assert.strictEqual(comfortable.roundsCompleted, 3);
assert.ok(comfortable.readingComfortScore > 0.8, 'fast accurate reading should score high comfort');

const strained = computeReadingChallengeMetrics([
  { readTime: 20, hesitation: 8, correct: false, wordCount: 10 },
  { readTime: 25, hesitation: 9, correct: false, wordCount: 20 },
]);
assert.strictEqual(strained.accuracy, 0);
assert.ok(strained.readingComfortScore < comfortable.readingComfortScore);
assert.ok(strained.readingComfortScore >= 0 && strained.readingComfortScore <= 1);

console.log('readingChallengeCalculations.check.js: OK');
```

- [ ] **Step 2: Run it to confirm it fails**

Run: `node components/mini-games/calculations/__manual__/readingChallengeCalculations.check.js`
Expected: `Error: Cannot find module '../readingChallengeCalculations'`

- [ ] **Step 3: Implement `readingChallengeCalculations.js`**

```js
// components/mini-games/calculations/readingChallengeCalculations.js
const REFERENCE_WPM = 200;
const HESITATION_CEILING = 6;
const READ_DEVIATION_CEILING = 1.0;

function average(values) {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function computeReadingChallengeMetrics(perRoundSamples) {
  const avgReadTime = average(perRoundSamples.map((r) => r.readTime));
  const avgHesitation = average(perRoundSamples.map((r) => r.hesitation));
  const accuracy = perRoundSamples.filter((r) => r.correct).length / perRoundSamples.length;

  const avgReadTimeDeviation = average(
    perRoundSamples.map((r) => {
      const expected = (r.wordCount / REFERENCE_WPM) * 60;
      return expected > 0 ? Math.abs(r.readTime - expected) / expected : 0;
    })
  );

  const normHesitation = clamp(avgHesitation / HESITATION_CEILING, 0, 1);
  const normReadDeviation = clamp(avgReadTimeDeviation / READ_DEVIATION_CEILING, 0, 1);
  const readingComfortScore = clamp(0.5 * accuracy + 0.3 * (1 - normHesitation) + 0.2 * (1 - normReadDeviation), 0, 1);

  return { readingComfortScore, avgReadTime, avgHesitation, accuracy, roundsCompleted: perRoundSamples.length, perRoundSamples };
}

module.exports = { computeReadingChallengeMetrics, REFERENCE_WPM, HESITATION_CEILING, READ_DEVIATION_CEILING };
```

- [ ] **Step 4: Run it to confirm it passes**

Run: `node components/mini-games/calculations/__manual__/readingChallengeCalculations.check.js`
Expected: `readingChallengeCalculations.check.js: OK`

- [ ] **Step 5: Commit**

```bash
git add components/mini-games/calculations/readingChallengeCalculations.js components/mini-games/calculations/__manual__/readingChallengeCalculations.check.js
git commit -m "feat(mobile): add reading-challenge metric calculations"
```

---

### Task 8: `ReadingChallengeGame.js`

**Files:**
- Create: `components/mini-games/ReadingChallengeGame.js`

**Interfaces:**
- Consumes: `computeReadingChallengeMetrics` (Task 7); `ScreenBackground`, `TopBar`, `Footer`, `PrimaryButton`, `MetricRow`, `ResultsPanel`, `IntroArt` (Task 4); the `reading.svg` asset at `assets/images/reading.svg`.
- Produces: default export `ReadingChallengeGame({ onFinish })`, same `onFinish` contract as Task 6.
- No automated test — manual QA in Task 15.

- [ ] **Step 1: Implement `ReadingChallengeGame.js`**

```js
// components/mini-games/ReadingChallengeGame.js
import { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { computeReadingChallengeMetrics } from './calculations/readingChallengeCalculations';
import { Footer, IntroArt, MetricRow, PrimaryButton, ResultsPanel, ScreenBackground, TopBar } from './GameChrome';
import { COLORS } from './theme';

const ROUNDS = [
  {
    sentence: "Le chat dormait tranquillement sur le rebord de la fenêtre chaude tout l'après-midi.",
    question: 'Où dormait le chat ?',
    options: ['Sur le rebord de la fenêtre', 'Sous la table', 'Dans le jardin'],
    correct: 0,
  },
  {
    sentence: 'Comme le pont était fermé pour travaux, les automobilistes devaient emprunter un chemin plus long à travers la vieille ville.',
    question: 'Pourquoi les automobilistes ont-ils pris un chemin plus long ?',
    options: ['Le pont était fermé', 'Il y avait un festival', 'La vieille ville était plus proche'],
    correct: 0,
  },
  {
    sentence: "Bien que la météo annonçait de la pluie, les bénévoles ont continué à planter des arbres, s'arrêtant seulement quand le vent est devenu trop fort pour tenir les jeunes plants.",
    question: 'Quand les bénévoles se sont-ils arrêtés ?',
    options: ["Quand le vent s'est levé", 'Quand la pluie a commencé', "Quand ils ont manqué d'arbres"],
    correct: 0,
  },
];

function wordCount(sentence) {
  return sentence.trim().split(/\s+/).length;
}

export default function ReadingChallengeGame({ onFinish }) {
  const mountTimeRef = useRef(Date.now());
  const [roundIndex, setRoundIndex] = useState(0);
  const [stage, setStage] = useState('welcome'); // welcome | roundIntro | sentence | question | results
  const [selected, setSelected] = useState(null);
  const readStartRef = useRef(0);
  const questionStartRef = useRef(0);
  const samplesRef = useRef([]);
  const [finalMetrics, setFinalMetrics] = useState(null);

  function handleSkip() {
    onFinish({ completed: false, skipped: true, duration: Date.now() - mountTimeRef.current, data: {} });
  }

  function startSentence() {
    readStartRef.current = Date.now();
    setStage('sentence');
  }

  function finishReading() {
    questionStartRef.current = Date.now();
    setStage('question');
  }

  function selectOption(i) {
    if (selected !== null) return;
    setSelected(i);
    const round = ROUNDS[roundIndex];
    const readTime = (questionStartRef.current - readStartRef.current) / 1000;
    const hesitation = (Date.now() - questionStartRef.current) / 1000;
    samplesRef.current.push({ readTime, hesitation, correct: i === round.correct, wordCount: wordCount(round.sentence) });
    setTimeout(() => {
      setSelected(null);
      if (roundIndex + 1 < ROUNDS.length) {
        setRoundIndex(roundIndex + 1);
        setStage('roundIntro');
      } else {
        setFinalMetrics(computeReadingChallengeMetrics(samplesRef.current));
        setStage('results');
      }
    }, 700);
  }

  function handleContinue() {
    const data = { ...finalMetrics, sensorType: 'timer+tap' };
    onFinish({ completed: true, skipped: false, duration: Date.now() - mountTimeRef.current, data });
  }

  if (stage === 'welcome') {
    return (
      <ScreenBackground>
        <TopBar label="Défi de lecture" timerText="0.0s" onSkip={handleSkip} />
        <View style={s.welcomeWrap}>
          <IntroArt source={require('../../assets/images/reading.svg')} kind="svg" size={150} />
          <Text style={s.prompt}>Tu vas lire {ROUNDS.length} courtes phrases, puis répondre à une question sur chacune.</Text>
          <PrimaryButton onPress={() => setStage('roundIntro')}>Commencer</PrimaryButton>
        </View>
      </ScreenBackground>
    );
  }

  if (stage === 'results' && finalMetrics) {
    let note;
    if (finalMetrics.accuracy >= 0.9 && finalMetrics.avgHesitation < 3) {
      note = 'La lecture semble confortable avec les réglages par défaut.';
    } else if (finalMetrics.accuracy < 0.7 || finalMetrics.avgHesitation > 5) {
      note = 'Ce profil suggère une tension de lecture — un texte plus grand ou un mode simplifié peut aider.';
    } else {
      note = "Un peu d'hésitation détectée — un espacement légèrement plus grand peut aider.";
    }
    return (
      <ScreenBackground>
        <TopBar label="Défi de lecture" timerText="Terminé" />
        <ResultsPanel note={note}>
          <MetricRow label="Temps de lecture moyen" value={`${finalMetrics.avgReadTime.toFixed(1)}s`} />
          <MetricRow label="Précision" value={`${Math.round(finalMetrics.accuracy * 100)}%`} />
          <MetricRow label="Hésitation moyenne" value={`${finalMetrics.avgHesitation.toFixed(1)}s`} />
          <PrimaryButton onPress={handleContinue}>Continuer</PrimaryButton>
        </ResultsPanel>
      </ScreenBackground>
    );
  }

  const round = ROUNDS[roundIndex];

  return (
    <ScreenBackground>
      <TopBar label="Défi de lecture" timerText={stage === 'roundIntro' ? '0.0s' : '...'} onSkip={handleSkip} />
      <View style={s.arena}>
        <Text style={s.roundPill}>
          Manche {roundIndex + 1} sur {ROUNDS.length}
        </Text>
        {stage === 'roundIntro' && (
          <>
            <Text style={s.prompt}>Lis la phrase à ton rythme, puis continue.</Text>
            <PrimaryButton onPress={startSentence}>Afficher la phrase</PrimaryButton>
          </>
        )}
        {stage === 'sentence' && (
          <>
            <Text style={s.sentence}>{round.sentence}</Text>
            <PrimaryButton onPress={finishReading}>J'ai fini de lire</PrimaryButton>
          </>
        )}
        {stage === 'question' && (
          <>
            <Text style={s.question}>{round.question}</Text>
            <View style={s.options}>
              {round.options.map((opt, i) => {
                const isSelected = selected === i;
                const isCorrectOpt = i === round.correct;
                const showState = selected !== null && (isSelected || isCorrectOpt);
                return (
                  <Pressable
                    key={i}
                    onPress={() => selectOption(i)}
                    style={[s.option, showState && isCorrectOpt && s.optionCorrect, showState && isSelected && !isCorrectOpt && s.optionWrong]}
                  >
                    <Text style={s.optionText}>{opt}</Text>
                  </Pressable>
                );
              })}
            </View>
          </>
        )}
      </View>
      <Footer scoreLabel="Manches" scoreValue={`${roundIndex + 1}/${ROUNDS.length}`} />
    </ScreenBackground>
  );
}

const s = StyleSheet.create({
  arena: { flex: 1, marginHorizontal: 20, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.3)', padding: 22, justifyContent: 'center', gap: 16 },
  roundPill: { position: 'absolute', top: 12, left: 16, fontSize: 11, fontWeight: '700', color: COLORS.ink, opacity: 0.55, textTransform: 'uppercase' },
  prompt: { fontSize: 13, color: COLORS.ink, opacity: 0.6, textAlign: 'center' },
  sentence: { fontSize: 19, lineHeight: 28, color: COLORS.ink, fontWeight: '600', textAlign: 'center' },
  question: { fontSize: 15, fontWeight: '600', color: COLORS.ink, textAlign: 'center' },
  options: { gap: 10 },
  option: { borderWidth: 1.5, borderColor: 'rgba(139,156,240,0.35)', backgroundColor: 'rgba(255,255,255,0.6)', borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12 },
  optionCorrect: { backgroundColor: '#cdeed9', borderColor: '#7fc79c' },
  optionWrong: { backgroundColor: '#f6cdd6', borderColor: '#e08fa3' },
  optionText: { fontSize: 14, color: COLORS.ink, fontWeight: '600' },
  welcomeWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 18, paddingHorizontal: 24 },
});
```

- [ ] **Step 2: Manual check**

Render `<ReadingChallengeGame onFinish={(r) => console.log(r)} />` the same way as Task 6's manual check. Confirm: a welcome screen with the `reading.svg` artwork appears first; tapping "Commencer" leads into round 1. 3 rounds play through sequentially, tapping an option locks it and shows correct/wrong coloring, "Passer" (visible throughout) fires an empty-data skip, finishing round 3 shows results with a "Continuer" button whose `onFinish` payload has `roundsCompleted: 3`.

- [ ] **Step 3: Commit**

```bash
git add components/mini-games/ReadingChallengeGame.js
git commit -m "feat(mobile): port reading-challenge mini-game to React Native"
```

---

### Task 9: `patternDetectiveCalculations.js`

**Files:**
- Create: `components/mini-games/calculations/patternDetectiveCalculations.js`
- Test: `components/mini-games/calculations/__manual__/patternDetectiveCalculations.check.js`

**Interfaces:**
- Produces: `pointInPolygon(x, y, poly): boolean`, `distToSegment(px,py,ax,ay,bx,by): number`, `nearestEdgeDistance(x,y,poly): number`, `computePatternDetectiveMetrics(perRoundSamples: Array<{shape,findTime,misses,found,decoyHits?}>, totalRounds: number): { detailProcessingAffinity, avgTimeToFind, foundRatio, missesCount, decoyHitCount, roundsCompleted, perRoundSamples }` — note `perRoundSamples` in the *input* carries an internal `decoyHits` count, but the *output* `perRoundSamples` only has a boolean `decoyHit` (present only when `true`), matching the doc's example shape exactly. Consumed by Task 10.

- [ ] **Step 1: Write the failing check script**

```js
// components/mini-games/calculations/__manual__/patternDetectiveCalculations.check.js
const assert = require('assert');
const {
  pointInPolygon,
  distToSegment,
  nearestEdgeDistance,
  computePatternDetectiveMetrics,
} = require('../patternDetectiveCalculations');

const square = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
assert.strictEqual(pointInPolygon(5, 5, square), true);
assert.strictEqual(pointInPolygon(50, 50, square), false);
assert.ok(distToSegment(5, 0, 0, 0, 10, 0) < 0.01);
assert.ok(nearestEdgeDistance(5, 1, square) < 1.01);

const metrics = computePatternDetectiveMetrics(
  [
    { shape: 'triangle', findTime: 3, misses: 0, found: true, decoyHits: 0 },
    { shape: 'parallelogram', findTime: 5, misses: 2, found: true, decoyHits: 2 },
    { shape: 'star', findTime: 6, misses: 1, found: true, decoyHits: 0 },
    { shape: 'pentagon', findTime: 14, misses: 0, found: false, decoyHits: 0 },
  ],
  4
);
assert.strictEqual(metrics.roundsCompleted, 4);
assert.strictEqual(metrics.foundRatio, 0.75);
assert.strictEqual(metrics.missesCount, 3);
assert.strictEqual(metrics.decoyHitCount, 2);
assert.ok(Math.abs(metrics.avgTimeToFind - (3 + 5 + 6) / 3) < 0.001);
assert.strictEqual(metrics.perRoundSamples[1].decoyHit, true);
assert.strictEqual('decoyHit' in metrics.perRoundSamples[0], false, 'rounds with no decoy hit must omit the key');
assert.ok(metrics.detailProcessingAffinity >= 0 && metrics.detailProcessingAffinity <= 1);

console.log('patternDetectiveCalculations.check.js: OK');
```

- [ ] **Step 2: Run it to confirm it fails**

Run: `node components/mini-games/calculations/__manual__/patternDetectiveCalculations.check.js`
Expected: `Error: Cannot find module '../patternDetectiveCalculations'`

- [ ] **Step 3: Implement `patternDetectiveCalculations.js`**

```js
// components/mini-games/calculations/patternDetectiveCalculations.js
const FIND_TIME_REFERENCE = 2;
const DECOY_PENALTY = 0.05;

function pointInPolygon(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y, xj = poly[j].x, yj = poly[j].y;
    const denom = (yj - yi) || 1e-9;
    const intersect = ((yi > y) !== (yj > y)) && (x < ((xj - xi) * (y - yi)) / denom + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy || 1e-9;
  let t = ((px - ax) * dx + (py - ay) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * dx, cy = ay + t * dy;
  return Math.hypot(px - cx, py - cy);
}

function nearestEdgeDistance(x, y, poly) {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    best = Math.min(best, distToSegment(x, y, a.x, a.y, b.x, b.y));
  }
  return best;
}

function average(values) {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function computePatternDetectiveMetrics(perRoundSamples, totalRounds) {
  const found = perRoundSamples.filter((r) => r.found);
  const avgTimeToFind = found.length ? average(found.map((r) => r.findTime)) : null;
  const foundRatio = totalRounds > 0 ? found.length / totalRounds : 0;
  const missesCount = perRoundSamples.reduce((s, r) => s + r.misses, 0);
  const decoyHitCount = perRoundSamples.reduce((s, r) => s + (r.decoyHits || 0), 0);
  const speedScore = avgTimeToFind ? clamp(1 / avgTimeToFind / (1 / FIND_TIME_REFERENCE), 0, 1) : 0;
  const detailProcessingAffinity = clamp(0.6 * speedScore + 0.4 * foundRatio - decoyHitCount * DECOY_PENALTY, 0, 1);

  const cleanedSamples = perRoundSamples.map(({ shape, findTime, misses, found: f, decoyHits }) => ({
    shape,
    findTime,
    misses,
    found: f,
    ...(decoyHits > 0 ? { decoyHit: true } : {}),
  }));

  return {
    detailProcessingAffinity,
    avgTimeToFind,
    foundRatio,
    missesCount,
    decoyHitCount,
    roundsCompleted: perRoundSamples.length,
    perRoundSamples: cleanedSamples,
  };
}

module.exports = { pointInPolygon, distToSegment, nearestEdgeDistance, computePatternDetectiveMetrics, FIND_TIME_REFERENCE, DECOY_PENALTY };
```

- [ ] **Step 4: Run it to confirm it passes**

Run: `node components/mini-games/calculations/__manual__/patternDetectiveCalculations.check.js`
Expected: `patternDetectiveCalculations.check.js: OK`

- [ ] **Step 5: Commit**

```bash
git add components/mini-games/calculations/patternDetectiveCalculations.js components/mini-games/calculations/__manual__/patternDetectiveCalculations.check.js
git commit -m "feat(mobile): add pattern-detective metric calculations"
```

---

### Task 10: `PatternDetectiveGame.js`

**Files:**
- Create: `components/mini-games/PatternDetectiveGame.js`

**Interfaces:**
- Consumes: `pointInPolygon`, `nearestEdgeDistance`, `computePatternDetectiveMetrics` (Task 9); `ScreenBackground`, `TopBar`, `Footer`, `PrimaryButton`, `MetricRow`, `ResultsPanel`, `IntroArt` (Task 4); the `gameicon.svg` asset at `assets/images/gameicon.svg` (used here since no shape/detective-specific asset exists, per the design spec).
- Produces: default export `PatternDetectiveGame({ onFinish })`, same `onFinish` contract as Task 6.
- No automated test — manual QA in Task 15.

- [ ] **Step 1: Implement `PatternDetectiveGame.js`**

```js
// components/mini-games/PatternDetectiveGame.js
import { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Line, Path } from 'react-native-svg';
import { computePatternDetectiveMetrics, nearestEdgeDistance, pointInPolygon } from './calculations/patternDetectiveCalculations';
import { Footer, IntroArt, MetricRow, PrimaryButton, ResultsPanel, ScreenBackground, TopBar } from './GameChrome';
import { COLORS } from './theme';

const SVG_SIZE = 260;

const ROUNDS = [
  {
    shape: 'triangle',
    label: 'Manche 1 — trouve le triangle',
    timeLimitMs: 20000,
    tolerance: 7,
    targetVerts: [{ x: 90, y: 70 }, { x: 160, y: 90 }, { x: 120, y: 150 }],
    distractorLines: [
      [{ x: 90, y: 70 }, { x: 130, y: 40 }], [{ x: 130, y: 40 }, { x: 160, y: 90 }],
      [{ x: 120, y: 150 }, { x: 60, y: 140 }], [{ x: 60, y: 140 }, { x: 90, y: 70 }],
      [{ x: 160, y: 90 }, { x: 190, y: 150 }], [{ x: 190, y: 150 }, { x: 120, y: 150 }],
      [{ x: 130, y: 40 }, { x: 190, y: 150 }], [{ x: 60, y: 140 }, { x: 190, y: 150 }],
    ],
    decoyVerts: null,
  },
  {
    shape: 'parallelogram',
    label: 'Manche 2 — trouve le parallélogramme',
    timeLimitMs: 18000,
    tolerance: 6,
    targetVerts: [{ x: 90, y: 90 }, { x: 160, y: 80 }, { x: 180, y: 150 }, { x: 110, y: 160 }],
    distractorLines: [
      [{ x: 90, y: 90 }, { x: 50, y: 50 }], [{ x: 50, y: 50 }, { x: 160, y: 80 }],
      [{ x: 160, y: 80 }, { x: 210, y: 60 }], [{ x: 210, y: 60 }, { x: 180, y: 150 }],
      [{ x: 180, y: 150 }, { x: 220, y: 190 }], [{ x: 220, y: 190 }, { x: 110, y: 160 }],
      [{ x: 110, y: 160 }, { x: 40, y: 190 }], [{ x: 40, y: 190 }, { x: 90, y: 90 }],
      [{ x: 90, y: 90 }, { x: 180, y: 150 }], [{ x: 160, y: 80 }, { x: 110, y: 160 }],
      [{ x: 135, y: 40 }, { x: 90, y: 90 }], [{ x: 135, y: 40 }, { x: 180, y: 150 }],
    ],
    decoyVerts: [{ x: 35, y: 200 }, { x: 65, y: 190 }, { x: 78, y: 225 }, { x: 45, y: 240 }],
  },
  {
    shape: 'star',
    label: "Manche 3 — trouve l'étoile",
    timeLimitMs: 16000,
    tolerance: 6,
    targetVerts: [
      { x: 135, y: 105 }, { x: 143, y: 125 }, { x: 165, y: 125 }, { x: 148, y: 138 }, { x: 154, y: 159 },
      { x: 135, y: 146 }, { x: 116, y: 159 }, { x: 122, y: 138 }, { x: 105, y: 125 }, { x: 127, y: 125 },
    ],
    distractorLines: [
      [{ x: 70, y: 60 }, { x: 200, y: 60 }], [{ x: 200, y: 60 }, { x: 220, y: 150 }],
      [{ x: 220, y: 150 }, { x: 200, y: 230 }], [{ x: 200, y: 230 }, { x: 70, y: 230 }],
      [{ x: 70, y: 230 }, { x: 50, y: 150 }], [{ x: 50, y: 150 }, { x: 70, y: 60 }],
      [{ x: 135, y: 105 }, { x: 200, y: 60 }], [{ x: 165, y: 125 }, { x: 220, y: 150 }],
      [{ x: 154, y: 159 }, { x: 200, y: 230 }], [{ x: 116, y: 159 }, { x: 70, y: 230 }],
      [{ x: 105, y: 125 }, { x: 50, y: 150 }], [{ x: 127, y: 125 }, { x: 70, y: 60 }],
      [{ x: 70, y: 60 }, { x: 200, y: 230 }], [{ x: 200, y: 60 }, { x: 70, y: 230 }],
    ],
    decoyVerts: null,
  },
  {
    shape: 'pentagon',
    label: 'Manche 4 — trouve le pentagone',
    timeLimitMs: 14000,
    tolerance: 5,
    targetVerts: [{ x: 100, y: 60 }, { x: 160, y: 70 }, { x: 175, y: 130 }, { x: 130, y: 165 }, { x: 75, y: 140 }],
    distractorLines: [
      [{ x: 100, y: 60 }, { x: 60, y: 30 }], [{ x: 60, y: 30 }, { x: 160, y: 70 }],
      [{ x: 160, y: 70 }, { x: 220, y: 50 }], [{ x: 220, y: 50 }, { x: 175, y: 130 }],
      [{ x: 175, y: 130 }, { x: 230, y: 170 }], [{ x: 230, y: 170 }, { x: 130, y: 165 }],
      [{ x: 130, y: 165 }, { x: 110, y: 225 }], [{ x: 110, y: 225 }, { x: 75, y: 140 }],
      [{ x: 75, y: 140 }, { x: 20, y: 120 }], [{ x: 20, y: 120 }, { x: 100, y: 60 }],
      [{ x: 100, y: 60 }, { x: 175, y: 130 }], [{ x: 160, y: 70 }, { x: 75, y: 140 }],
      [{ x: 60, y: 30 }, { x: 230, y: 170 }], [{ x: 20, y: 120 }, { x: 220, y: 50 }],
    ],
    decoyVerts: [{ x: 190, y: 200 }, { x: 225, y: 210 }, { x: 230, y: 240 }, { x: 200, y: 250 }, { x: 175, y: 225 }],
  },
];

function pathD(verts) {
  return `M${verts.map((p) => `${p.x},${p.y}`).join(' L')} Z`;
}

export default function PatternDetectiveGame({ onFinish }) {
  const mountTimeRef = useRef(Date.now());
  const [roundIndex, setRoundIndex] = useState(0);
  const [stage, setStage] = useState('welcome'); // welcome | preview | search | results
  const [missesDisplay, setMissesDisplay] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [elapsedText, setElapsedText] = useState('0.0s');
  const samplesRef = useRef([]);
  const roundStartRef = useRef(0);
  const missesRef = useRef(0);
  const decoyHitsRef = useRef(0);
  const timeoutRef = useRef(null);
  const tickRef = useRef(null);
  const [finalMetrics, setFinalMetrics] = useState(null);

  function clearTimers() {
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    if (tickRef.current) clearInterval(tickRef.current);
  }

  function handleSkip() {
    clearTimers();
    onFinish({ completed: false, skipped: true, duration: Date.now() - mountTimeRef.current, data: {} });
  }

  function startSearch() {
    const round = ROUNDS[roundIndex];
    missesRef.current = 0;
    decoyHitsRef.current = 0;
    setMissesDisplay(0);
    setRevealed(false);
    roundStartRef.current = Date.now();
    setStage('search');
    tickRef.current = setInterval(() => {
      setElapsedText(`${((Date.now() - roundStartRef.current) / 1000).toFixed(1)}s`);
    }, 100);
    timeoutRef.current = setTimeout(onTimeout, round.timeLimitMs);
  }

  function goToNextRound() {
    clearTimers();
    if (roundIndex + 1 < ROUNDS.length) {
      setRoundIndex(roundIndex + 1);
      setStage('preview');
    } else {
      setFinalMetrics(computePatternDetectiveMetrics(samplesRef.current, ROUNDS.length));
      setStage('results');
    }
  }

  function onTimeout() {
    const round = ROUNDS[roundIndex];
    clearTimers();
    samplesRef.current.push({ shape: round.shape, findTime: round.timeLimitMs / 1000, misses: missesRef.current, found: false, decoyHits: decoyHitsRef.current });
    setRevealed(true);
    setTimeout(goToNextRound, 1200);
  }

  function onTap(evt) {
    const round = ROUNDS[roundIndex];
    const { locationX, locationY } = evt.nativeEvent;
    const scale = 260 / SVG_SIZE;
    const x = locationX * scale;
    const y = locationY * scale;

    const inside = pointInPolygon(x, y, round.targetVerts);
    const nearEdge = nearestEdgeDistance(x, y, round.targetVerts) < round.tolerance;
    const found = inside || nearEdge;
    const hitDecoy =
      round.decoyVerts && (pointInPolygon(x, y, round.decoyVerts) || nearestEdgeDistance(x, y, round.decoyVerts) < round.tolerance);

    if (found) {
      clearTimers();
      const findTime = (Date.now() - roundStartRef.current) / 1000;
      samplesRef.current.push({ shape: round.shape, findTime, misses: missesRef.current, found: true, decoyHits: decoyHitsRef.current });
      setRevealed(true);
      setTimeout(goToNextRound, 500);
    } else {
      missesRef.current += 1;
      setMissesDisplay(missesRef.current);
      if (hitDecoy) decoyHitsRef.current += 1;
    }
  }

  function handleContinue() {
    const data = { ...finalMetrics, sensorType: 'tap' };
    onFinish({ completed: true, skipped: false, duration: Date.now() - mountTimeRef.current, data });
  }

  if (stage === 'welcome') {
    return (
      <ScreenBackground>
        <TopBar label="Détective de motifs" timerText="0.0s" onSkip={handleSkip} />
        <View style={s.centered}>
          <IntroArt source={require('../../assets/images/gameicon.svg')} kind="svg" size={140} />
          <Text style={s.prompt}>Mémorise une forme, puis retrouve-la cachée dans une figure plus dense.</Text>
          <PrimaryButton onPress={() => setStage('preview')}>Commencer</PrimaryButton>
        </View>
      </ScreenBackground>
    );
  }

  if (stage === 'results' && finalMetrics) {
    let note;
    if (finalMetrics.foundRatio === 1 && finalMetrics.avgTimeToFind && finalMetrics.avgTimeToFind < 5 && finalMetrics.missesCount <= 2) {
      note = 'Détection rapide et précise même dans des figures denses — cette interface peut proposer plus de détails visuels.';
    } else if (finalMetrics.foundRatio < 1 || (finalMetrics.avgTimeToFind && finalMetrics.avgTimeToFind > 10) || finalMetrics.missesCount >= 8) {
      note = 'La détection a pris plus de temps dans des conditions difficiles — une mise en page plus épurée peut être plus confortable.';
    } else {
      note = 'Bonne vitesse de détection avec quelques ratés sous pression — une densité standard convient.';
    }
    return (
      <ScreenBackground>
        <TopBar label="Détective de motifs" timerText="Terminé" />
        <ResultsPanel note={note}>
          <MetricRow label="Trouvées" value={`${Math.round(finalMetrics.foundRatio * ROUNDS.length)}/${ROUNDS.length}`} />
          <MetricRow label="Temps moyen" value={finalMetrics.avgTimeToFind ? `${finalMetrics.avgTimeToFind.toFixed(1)}s` : '—'} />
          <MetricRow label="Ratés totaux" value={String(finalMetrics.missesCount)} />
          <PrimaryButton onPress={handleContinue}>Continuer</PrimaryButton>
        </ResultsPanel>
      </ScreenBackground>
    );
  }

  const round = ROUNDS[roundIndex];

  return (
    <ScreenBackground>
      <TopBar label="Détective de motifs" timerText={elapsedText} onSkip={handleSkip} />
      <View style={s.arena}>
        {stage === 'preview' && (
          <View style={s.centered}>
            <Svg width={SVG_SIZE} height={SVG_SIZE} viewBox="0 0 260 260">
              <Path d={pathD(round.targetVerts)} stroke={COLORS.ink} strokeWidth={4} fill="none" strokeLinejoin="round" />
            </Svg>
            <Text style={s.prompt}>Mémorise cette forme. Elle est ensuite cachée dans une figure plus dense.</Text>
            <PrimaryButton onPress={startSearch}>Continuer</PrimaryButton>
          </View>
        )}
        {stage === 'search' && (
          <View style={s.centered}>
            <Text style={s.roundPill}>{round.label}</Text>
            <Text style={s.missPill}>Ratés : {missesDisplay}</Text>
            <Pressable onPress={onTap} style={{ width: SVG_SIZE, height: SVG_SIZE }}>
              <Svg width={SVG_SIZE} height={SVG_SIZE} viewBox="0 0 260 260">
                {round.distractorLines.map(([a, b], i) => (
                  <Line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={COLORS.ink} strokeWidth={2.5} opacity={0.85} />
                ))}
                {round.decoyVerts && (
                  <Path d={pathD(round.decoyVerts)} stroke={COLORS.ink} strokeWidth={2.5} fill="none" strokeLinejoin="round" opacity={0.85} />
                )}
                <Path
                  d={pathD(round.targetVerts)}
                  stroke={revealed ? COLORS.c3 : COLORS.ink}
                  strokeWidth={revealed ? 4.5 : 2.5}
                  fill="none"
                  strokeLinejoin="round"
                  opacity={0.85}
                />
              </Svg>
            </Pressable>
            <Text style={s.prompt}>{revealed ? 'Voilà où elle se trouvait.' : "Touche l'endroit où la forme se cache dans cette figure."}</Text>
          </View>
        )}
      </View>
      <Footer scoreLabel="Manche" scoreValue={`${roundIndex + 1}/${ROUNDS.length}`} />
    </ScreenBackground>
  );
}

const s = StyleSheet.create({
  arena: { flex: 1, marginHorizontal: 20, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.3)', alignItems: 'center', justifyContent: 'center' },
  centered: { alignItems: 'center', gap: 14, padding: 16 },
  roundPill: { fontSize: 11, fontWeight: '700', color: COLORS.ink, opacity: 0.55, textTransform: 'uppercase' },
  missPill: { fontSize: 11, fontWeight: '700', color: COLORS.ink, opacity: 0.55 },
  prompt: { fontSize: 12, color: COLORS.ink, opacity: 0.6, textAlign: 'center', paddingHorizontal: 12 },
});
```

- [ ] **Step 2: Manual check**

Render `<PatternDetectiveGame onFinish={(r) => console.log(r)} />`. Confirm: a welcome screen with the `gameicon.svg` artwork appears first; tapping "Commencer" leads into round 1's preview, which shows the target shape alone. Tapping "Continuer" reveals the dense figure, tapping inside/near the target's edges advances the round and flashes the reveal color, missing increments the "Ratés" counter, tapping the decoy on round 2 does not count as found, timing out after the round's limit reveals the shape and moves on, round 4 completion shows results with a working "Continuer".

- [ ] **Step 3: Commit**

```bash
git add components/mini-games/PatternDetectiveGame.js
git commit -m "feat(mobile): port pattern-detective mini-game to React Native"
```

---

### Task 11: `tiltLabyrinthCalculations.js`

**Files:**
- Create: `components/mini-games/calculations/tiltLabyrinthCalculations.js`
- Test: `components/mini-games/calculations/__manual__/tiltLabyrinthCalculations.check.js`

**Interfaces:**
- Produces: `computeTiltLabyrinthMetrics(frames: Array<{t, ballX, target, velocity, offPath}>, durationSeconds: number): { onPathRatio, correctionFrequency, reactionLatency, velocityVariance, performanceDriftOverTime, fatigueFlag }` — consumed by Task 12.

- [ ] **Step 1: Write the failing check script**

```js
// components/mini-games/calculations/__manual__/tiltLabyrinthCalculations.check.js
const assert = require('assert');
const { computeTiltLabyrinthMetrics } = require('../tiltLabyrinthCalculations');

// 10 frames, all on-path, stable velocity -> perfect score, no drift, no fatigue.
const steadyFrames = Array.from({ length: 10 }, (_, i) => ({ t: i * 0.5, ballX: 100, target: 100, velocity: 0, offPath: false }));
const steady = computeTiltLabyrinthMetrics(steadyFrames, 5);
assert.strictEqual(steady.onPathRatio, 1);
assert.strictEqual(steady.correctionFrequency, 0);
assert.strictEqual(steady.velocityVariance, 0);
assert.strictEqual(steady.performanceDriftOverTime, 0);
assert.strictEqual(steady.fatigueFlag, false);

// Off-path for the whole second half -> negative drift -> fatigue flag.
const driftingFrames = [
  ...Array.from({ length: 5 }, (_, i) => ({ t: i * 0.5, ballX: 100, target: 100, velocity: 0, offPath: false })),
  ...Array.from({ length: 5 }, (_, i) => ({ t: (i + 5) * 0.5, ballX: 200, target: 100, velocity: -1, offPath: true })),
];
const drifting = computeTiltLabyrinthMetrics(driftingFrames, 5);
assert.strictEqual(drifting.performanceDriftOverTime, -1);
assert.strictEqual(drifting.fatigueFlag, true);

// A single off-path episode that corrects immediately: reaction latency should be ~0, one correction.
const correctingFrames = [
  { t: 0, ballX: 100, target: 100, velocity: 0, offPath: false },
  { t: 0.1, ballX: 140, target: 100, velocity: -2, offPath: true }, // needs negative velocity to correct
  { t: 0.2, ballX: 100, target: 100, velocity: 0, offPath: false },
];
const correcting = computeTiltLabyrinthMetrics(correctingFrames, 0.2);
assert.ok(correcting.correctionFrequency > 0);
assert.ok(correcting.reactionLatency >= 0);

console.log('tiltLabyrinthCalculations.check.js: OK');
```

- [ ] **Step 2: Run it to confirm it fails**

Run: `node components/mini-games/calculations/__manual__/tiltLabyrinthCalculations.check.js`
Expected: `Error: Cannot find module '../tiltLabyrinthCalculations'`

- [ ] **Step 3: Implement `tiltLabyrinthCalculations.js`**

```js
// components/mini-games/calculations/tiltLabyrinthCalculations.js
const FATIGUE_DRIFT_THRESHOLD = -0.15;

function average(values) {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
}

function computeTiltLabyrinthMetrics(frames, durationSeconds) {
  const total = frames.length;
  if (total === 0) {
    return { onPathRatio: 0, correctionFrequency: 0, reactionLatency: 0, velocityVariance: 0, performanceDriftOverTime: 0, fatigueFlag: false };
  }

  const onPathFrames = frames.filter((f) => !f.offPath).length;
  const onPathRatio = onPathFrames / total;

  let corrections = 0;
  for (let i = 1; i < total; i++) {
    if (frames[i - 1].offPath && !frames[i].offPath) corrections++;
  }
  const correctionFrequency = durationSeconds > 0 ? corrections / durationSeconds : 0;

  const latencies = [];
  let i = 0;
  while (i < total) {
    if (frames[i].offPath) {
      const onset = frames[i];
      const neededSign = Math.sign(onset.target - onset.ballX);
      let j = i;
      while (j < total && frames[j].offPath) {
        if (neededSign !== 0 && Math.sign(frames[j].velocity) === neededSign) {
          latencies.push(frames[j].t - onset.t);
          break;
        }
        j++;
      }
      i = j + 1;
    } else {
      i++;
    }
  }
  const reactionLatency = average(latencies);

  const velocities = frames.map((f) => f.velocity);
  const meanVelocity = average(velocities);
  const velocityVariance = average(velocities.map((v) => (v - meanVelocity) ** 2));

  const mid = Math.floor(total / 2);
  const ratioOf = (arr) => (arr.length ? arr.filter((f) => !f.offPath).length / arr.length : 0);
  const performanceDriftOverTime = ratioOf(frames.slice(mid)) - ratioOf(frames.slice(0, mid));
  const fatigueFlag = performanceDriftOverTime < FATIGUE_DRIFT_THRESHOLD;

  return { onPathRatio, correctionFrequency, reactionLatency, velocityVariance, performanceDriftOverTime, fatigueFlag };
}

module.exports = { computeTiltLabyrinthMetrics, FATIGUE_DRIFT_THRESHOLD };
```

- [ ] **Step 4: Run it to confirm it passes**

Run: `node components/mini-games/calculations/__manual__/tiltLabyrinthCalculations.check.js`
Expected: `tiltLabyrinthCalculations.check.js: OK`

- [ ] **Step 5: Commit**

```bash
git add components/mini-games/calculations/tiltLabyrinthCalculations.js components/mini-games/calculations/__manual__/tiltLabyrinthCalculations.check.js
git commit -m "feat(mobile): add tilt-labyrinth metric calculations"
```

---

### Task 12: `TiltLabyrinthGame.js` (+ `expo-sensors`)

**Files:**
- Modify: `package.json`, `package-lock.json` (via `npx expo install expo-sensors`)
- Create: `components/mini-games/TiltLabyrinthGame.js`

**Interfaces:**
- Consumes: `computeTiltLabyrinthMetrics` (Task 11); `ScreenBackground`, `TopBar`, `Footer`, `PrimaryButton`, `MetricRow`, `ResultsPanel`, `IntroArt` (Task 4); the `tilt.gif` asset at `assets/images/tilt.gif`; `expo-sensors`' `DeviceMotion` (`.requestPermissionsAsync(): Promise<{granted: boolean}>`, `.isAvailableAsync(): Promise<boolean>`, `.setUpdateInterval(ms)`, `.addListener(({rotation: {gamma}}) => void): {remove()}` — verified against the installed `node_modules/expo-sensors/build/DeviceSensor.d.ts` and `DeviceMotion.d.ts`; `rotation.gamma` is in **radians** on both iOS and Android per `node_modules/expo-sensors/ios/DeviceMotionModule.swift` (`attitude.roll`, unconverted) and `android/.../DeviceMotionModule.kt` (`rotationResult[2]`, unconverted) — convert with `gamma * 180 / Math.PI` before reusing the mockup's degree-based formula.
- Produces: default export `TiltLabyrinthGame({ onFinish })`, same `onFinish` contract as Task 6.
- No automated test — manual QA in Task 15 (this one specifically needs a physical device to test the tilt path; the touch fallback can be tested in the simulator).

- [ ] **Step 1: Add the `expo-sensors` dependency**

Run: `npx expo install expo-sensors`
Expected: `package.json`'s `dependencies` gains an `expo-sensors` entry; `package-lock.json` updates.

- [ ] **Step 2: Implement `TiltLabyrinthGame.js`**

```js
// components/mini-games/TiltLabyrinthGame.js
import { DeviceMotion } from 'expo-sensors';
import { useEffect, useMemo, useRef, useState } from 'react';
import { PanResponder, StyleSheet, Text, View } from 'react-native';
import Svg, { Defs, LinearGradient as SvgLinearGradient, Path, Stop } from 'react-native-svg';
import { computeTiltLabyrinthMetrics } from './calculations/tiltLabyrinthCalculations';
import { Footer, IntroArt, MetricRow, PrimaryButton, ResultsPanel, ScreenBackground, TopBar } from './GameChrome';
import { COLORS } from './theme';

const ARENA_W = 284;
const ARENA_H = 300;
const BALL_Y = 240;
const BALL_R = 13;
const HALF_WIDTH = 34;
const AMPLITUDE = 68;
const WAVELENGTH = 230;
const SCROLL_SPEED = 70;
const DURATION_MS = 20000;
const TICK_MS = 50;

function centerX(worldY) {
  return ARENA_W / 2 + Math.sin(worldY / WAVELENGTH) * AMPLITUDE;
}

function buildMazePath(currentDistance) {
  const leftPts = [];
  const rightPts = [];
  for (let screenY = 0; screenY <= BALL_Y; screenY += 8) {
    const worldY = currentDistance + (BALL_Y - screenY);
    const cx = centerX(worldY);
    leftPts.push(`${cx - HALF_WIDTH},${screenY}`);
    rightPts.push(`${cx + HALF_WIDTH},${screenY}`);
  }
  return `M ${leftPts.join(' L ')} L ${rightPts.reverse().join(' L ')} Z`;
}

export default function TiltLabyrinthGame({ onFinish }) {
  const mountTimeRef = useRef(Date.now());
  const [stage, setStage] = useState('intro'); // intro | play | results
  const [timeLeftText, setTimeLeftText] = useState('0:20');
  const [ballX, setBallX] = useState(ARENA_W / 2);
  const [offPath, setOffPath] = useState(false);
  const [pathD, setPathD] = useState('');
  const [inputMode, setInputMode] = useState(null); // 'tilt' | 'touch'
  const [finalMetrics, setFinalMetrics] = useState(null);

  const inputModeRef = useRef('touch');
  const currentDistanceRef = useRef(0);
  const velocityRef = useRef(0);
  const ballXRef = useRef(ARENA_W / 2);
  const gammaDegRef = useRef(0);
  const touchTargetXRef = useRef(null);
  const framesRef = useRef([]);
  const elapsedRef = useRef(0);
  const intervalRef = useRef(null);
  const motionSubRef = useRef(null);

  function stopLoop() {
    if (intervalRef.current) clearInterval(intervalRef.current);
    if (motionSubRef.current) motionSubRef.current.remove();
    intervalRef.current = null;
    motionSubRef.current = null;
  }

  useEffect(() => stopLoop, []);

  function handleSkip() {
    stopLoop();
    onFinish({ completed: false, skipped: true, duration: Date.now() - mountTimeRef.current, data: {} });
  }

  function tick() {
    const dt = TICK_MS / 1000;
    elapsedRef.current += dt;
    currentDistanceRef.current += SCROLL_SPEED * dt;

    if (inputModeRef.current === 'tilt') {
      velocityRef.current += (gammaDegRef.current / 90) * 2.2;
    } else if (touchTargetXRef.current !== null) {
      velocityRef.current += (touchTargetXRef.current - ballXRef.current) * 6 * dt;
    }
    velocityRef.current *= 0.9;
    ballXRef.current += velocityRef.current * dt * 60;
    ballXRef.current = Math.max(BALL_R, Math.min(ARENA_W - BALL_R, ballXRef.current));

    const target = centerX(currentDistanceRef.current);
    const isOffPath = Math.abs(ballXRef.current - target) > HALF_WIDTH - 4;

    framesRef.current.push({ t: elapsedRef.current, ballX: ballXRef.current, target, velocity: velocityRef.current, offPath: isOffPath });

    setBallX(ballXRef.current);
    setOffPath(isOffPath);
    setPathD(buildMazePath(currentDistanceRef.current));

    const timeLeftMs = DURATION_MS - elapsedRef.current * 1000;
    setTimeLeftText(`0:${String(Math.max(0, Math.ceil(timeLeftMs / 1000))).padStart(2, '0')}`);

    if (timeLeftMs <= 0) endGame();
  }

  function endGame() {
    stopLoop();
    const metrics = computeTiltLabyrinthMetrics(framesRef.current, elapsedRef.current);
    setFinalMetrics(metrics);
    setStage('results');
  }

  async function startGame() {
    let mode = 'touch';
    try {
      const { granted } = await DeviceMotion.requestPermissionsAsync();
      if (granted) {
        const available = await DeviceMotion.isAvailableAsync();
        if (available) mode = 'tilt';
      }
    } catch (e) {
      mode = 'touch';
    }
    inputModeRef.current = mode;
    setInputMode(mode);

    if (mode === 'tilt') {
      DeviceMotion.setUpdateInterval(TICK_MS);
      motionSubRef.current = DeviceMotion.addListener(({ rotation }) => {
        if (!rotation) return;
        gammaDegRef.current = (rotation.gamma * 180) / Math.PI;
      });
    }

    currentDistanceRef.current = 0;
    velocityRef.current = 0;
    ballXRef.current = ARENA_W / 2;
    elapsedRef.current = 0;
    framesRef.current = [];
    setStage('play');
    intervalRef.current = setInterval(tick, TICK_MS);
  }

  function handleContinue() {
    const data = { ...finalMetrics, inputMode, sensorType: inputMode === 'tilt' ? 'deviceorientation' : 'touch' };
    onFinish({ completed: true, skipped: false, duration: Date.now() - mountTimeRef.current, data });
  }

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => stage === 'play' && inputModeRef.current === 'touch',
        onPanResponderMove: (evt) => {
          touchTargetXRef.current = evt.nativeEvent.locationX;
        },
        onPanResponderRelease: () => {
          touchTargetXRef.current = null;
        },
        onPanResponderTerminate: () => {
          touchTargetXRef.current = null;
        },
      }),
    [stage]
  );

  if (stage === 'results' && finalMetrics) {
    const pct = Math.round(finalMetrics.onPathRatio * 100);
    let note;
    if (pct >= 80) note = 'Trajectoire stable — les interactions basées sur le mouvement du téléphone fonctionnent bien.';
    else if (pct >= 50) note = 'Trajectoire correcte avec quelques écarts — une sensibilité par défaut convient.';
    else note = "Beaucoup d'écarts hors du chemin — réduire la sensibilité ou proposer une alternative peut aider.";
    return (
      <ScreenBackground>
        <TopBar label="Labyrinthe à bascule" timerText="0:00" />
        <ResultsPanel note={note}>
          <MetricRow label="Sur le chemin" value={`${pct}%`} />
          <MetricRow label="Variance de vélocité" value={finalMetrics.velocityVariance.toFixed(2)} />
          <MetricRow label="Dérive de performance" value={finalMetrics.performanceDriftOverTime.toFixed(2)} />
          <PrimaryButton onPress={handleContinue}>Continuer</PrimaryButton>
        </ResultsPanel>
      </ScreenBackground>
    );
  }

  return (
    <ScreenBackground>
      <TopBar label="Labyrinthe à bascule" timerText={stage === 'play' ? timeLeftText : '0:20'} onSkip={handleSkip} />
      <View style={s.arena} {...(stage === 'play' ? panResponder.panHandlers : {})}>
        <Svg width={ARENA_W} height={ARENA_H} viewBox={`0 0 ${ARENA_W} ${ARENA_H}`}>
          <Defs>
            <SvgLinearGradient id="corridorGrad" x1="0" y1="1" x2="0" y2="0">
              <Stop offset="0%" stopColor={COLORS.c2} stopOpacity={0.35} />
              <Stop offset="100%" stopColor={COLORS.c3} stopOpacity={0.15} />
            </SvgLinearGradient>
          </Defs>
          {pathD ? <Path d={pathD} fill="url(#corridorGrad)" stroke="rgba(207,232,255,0.4)" strokeWidth={1.5} /> : null}
        </Svg>
        <View style={[s.ball, { left: ballX - BALL_R, top: BALL_Y - BALL_R }, offPath && s.ballOffPath]} />
        {stage === 'intro' && (
          <View style={s.introOverlay}>
            <IntroArt source={require('../../assets/images/tilt.gif')} kind="gif" size={120} />
            <Text style={s.prompt}>
              Incline ton téléphone à gauche et à droite pour guider la balle. Si l'inclinaison n'est pas disponible, fais glisser ton doigt.
            </Text>
            <PrimaryButton onPress={startGame}>Commencer</PrimaryButton>
          </View>
        )}
      </View>
      <Footer scoreLabel="État" scoreValue={stage === 'play' ? (offPath ? 'Hors piste' : 'Sur piste') : '--'} />
    </ScreenBackground>
  );
}

const s = StyleSheet.create({
  arena: { height: ARENA_H, marginHorizontal: 20, borderRadius: 22, overflow: 'hidden', backgroundColor: COLORS.space },
  ball: { position: 'absolute', width: BALL_R * 2, height: BALL_R * 2, borderRadius: BALL_R, backgroundColor: COLORS.c3 },
  ballOffPath: { backgroundColor: '#e6483c' },
  introOverlay: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 24, backgroundColor: 'rgba(36,29,58,0.55)' },
  prompt: { fontSize: 13, color: '#fff', textAlign: 'center', lineHeight: 19 },
});
```

- [ ] **Step 3: Manual check**

On a physical device (tilt requires real hardware — the simulator/emulator won't report `DeviceMotion` data): render `<TiltLabyrinthGame onFinish={(r) => console.log(r)} />`. Confirm the intro overlay shows the `tilt.gif` animation before "Commencer" is tapped. Tap "Commencer", grant motion permission when prompted (iOS), tilt the device to steer the ball, confirm the corridor scrolls and the ball changes color when off-path, let the 20s timer run out, confirm results show and `onFinish`'s `data.sensorType` is `"deviceorientation"`. Then re-test in the iOS Simulator/Android emulator (no motion hardware) and confirm it falls back to `inputMode: "touch"` and dragging a finger across the arena steers the ball.

- [ ] **Step 4: Commit**

```bash
git add package.json package-lock.json components/mini-games/TiltLabyrinthGame.js
git commit -m "feat(mobile): port tilt-labyrinth mini-game to React Native with touch fallback"
```

---

### Task 13: `MiniGamesOnboarding.js`

**Files:**
- Create: `components/mini-games/MiniGamesOnboarding.js`

**Interfaces:**
- Consumes: `MINI_GAMES` (Task 2); `buildGameEnvelope`, `aggregateSession`, `exportLocally`, `sendResults` (Task 2); `createMiniGamesSessionStore` (Task 3); `generateUuidV4` (Task 1); `FollowPathGame`, `ReadingChallengeGame`, `PatternDetectiveGame`, `TiltLabyrinthGame` (Tasks 6, 8, 10, 12), each accepting `onFinish`.
- Produces: default export `MiniGamesOnboarding({ userId, onSessionFinished })` where `onSessionFinished(aggregate)` is called exactly once, whether the flow completes normally or is abandoned mid-flow (background/inactive) — consumed by Task 14 (`app/_layout.js`).
- No automated test (orchestration + `AppState` wiring around already-tested pieces) — manual QA in Task 15.

- [ ] **Step 1: Implement `MiniGamesOnboarding.js`**

```js
// components/mini-games/MiniGamesOnboarding.js
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';
import { aggregateSession, buildGameEnvelope, exportLocally, sendResults } from '@/services/MiniGamesResultsService';
import { createMiniGamesSessionStore } from '@/services/MiniGamesSessionStore';
import { MINI_GAMES } from '@/services/miniGamesConfig';
import { generateUuidV4 } from '@/services/uuid';
import FollowPathGame from './FollowPathGame';
import PatternDetectiveGame from './PatternDetectiveGame';
import ReadingChallengeGame from './ReadingChallengeGame';
import TiltLabyrinthGame from './TiltLabyrinthGame';
import { COLORS } from './theme';

const sessionStore = createMiniGamesSessionStore(AsyncStorage);

const GAME_COMPONENTS = {
  'follow-path': FollowPathGame,
  'reading-challenge': ReadingChallengeGame,
  'pattern-detective': PatternDetectiveGame,
  'tilt-labyrinth': TiltLabyrinthGame,
};

export default function MiniGamesOnboarding({ userId, onSessionFinished }) {
  const sessionIdRef = useRef(generateUuidV4());
  const startedAtRef = useRef(Date.now());
  const userIdRef = useRef(userId || 'anonymous');
  const finishedRef = useRef(false);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [games, setGames] = useState(() => MINI_GAMES.map(() => null));

  useEffect(() => {
    sessionStore.save({
      sessionId: sessionIdRef.current,
      userId: userIdRef.current,
      startedAt: startedAtRef.current,
      games,
    });
  }, [games]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      const abandoning = nextState === 'background' || nextState === 'inactive';
      const hasUnplayed = games.some((g) => g === null);
      if (abandoning && hasUnplayed && !finishedRef.current) {
        finalizeAndFinish(games);
      }
    });
    return () => sub.remove();
  }, [games]);

  async function finalizeAndFinish(currentGames) {
    if (finishedRef.current) return;
    finishedRef.current = true;

    const filledGames = currentGames.map((g, i) => {
      if (g) return g;
      const meta = MINI_GAMES[i];
      return buildGameEnvelope(meta.id, meta.name, { completed: false, skipped: true, duration: 0, data: {} });
    });

    const aggregate = aggregateSession({
      sessionId: sessionIdRef.current,
      userId: userIdRef.current,
      startedAt: startedAtRef.current,
      completedAt: Date.now(),
      games: filledGames,
    });

    if (__DEV__) exportLocally(aggregate);
    await sendResults(aggregate);
    await sessionStore.clear();
    onSessionFinished(aggregate);
  }

  function handleGameFinish(index, result) {
    const meta = MINI_GAMES[index];
    const envelope = buildGameEnvelope(meta.id, meta.name, result);
    const nextGames = games.map((g, i) => (i === index ? envelope : g));
    setGames(nextGames);
    if (nextGames.every(Boolean)) {
      finalizeAndFinish(nextGames);
    } else {
      setCurrentIndex(index + 1);
    }
  }

  const meta = MINI_GAMES[currentIndex];
  const GameComponent = GAME_COMPONENTS[meta.id];

  return (
    <View style={s.container}>
      <View style={s.progress}>
        <Text style={s.progressText}>
          {currentIndex + 1} sur {MINI_GAMES.length}
        </Text>
      </View>
      <GameComponent key={meta.id} onFinish={(result) => handleGameFinish(currentIndex, result)} />
    </View>
  );
}

const s = StyleSheet.create({
  container: { flex: 1 },
  progress: { position: 'absolute', top: 0, left: 0, right: 0, alignItems: 'center', paddingTop: 6, zIndex: 10 },
  progressText: { fontSize: 11, fontWeight: '700', color: COLORS.ink, opacity: 0.5 },
});
```

- [ ] **Step 2: Manual check**

Temporarily render `<MiniGamesOnboarding userId="test-user" onSessionFinished={(a) => console.log('finished', a)} />` in place of a tab screen. Confirm: progress reads "1 sur 4" through "4 sur 4"; completing or skipping each game advances to the next; after the 4th game, `onSessionFinished` logs an aggregate with exactly 4 `games` entries. Then background the app (press home) partway through and confirm (via the `__DEV__` console log) that `onSessionFinished` fires immediately with the remaining games marked `skipped: true, duration: 0, data: {}`.

- [ ] **Step 3: Commit**

```bash
git add components/mini-games/MiniGamesOnboarding.js
git commit -m "feat(mobile): add mini-games onboarding orchestrator with abandonment handling"
```

---

### Task 14: Wire into `app/_layout.js`

**Files:**
- Modify: `app/_layout.js`

**Interfaces:**
- Consumes: `MiniGamesOnboarding` (Task 13), `createMiniGamesSessionStore` (Task 3).

- [ ] **Step 1: Read the current file to confirm no unrelated changes have landed**

Run: view `app/_layout.js`. It should match the version quoted in the design spec (`welcome → auth → app` state machine using `supabase.auth.getSession()` / `onAuthStateChange`).

- [ ] **Step 2: Replace the file's contents**

```js
// app/_layout.js
import MiniGamesOnboarding from '@/components/mini-games/MiniGamesOnboarding';
import NaviAuthScreen from '@/components/NaviAuthScreen';
import NaviEyeTrackingBackground from '@/components/NaviEyeTrackingBackground';
import NaviFloatingMic from '@/components/NaviFloatingMic';
import naviVoice from '@/components/NaviVoice';
import NaviWelcomeScreen from '@/components/NaviWelcomeScreen';
import { supabase } from '@/lib/supabase';
import { createMiniGamesSessionStore } from '@/services/MiniGamesSessionStore';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Stack } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';

const ONBOARDING_DONE_KEY = '@navi/mini_games_onboarding_done';
const sessionStore = createMiniGamesSessionStore(AsyncStorage);

export default function RootLayout() {
  const [step, setStep] = useState('welcome');
  const [initializing, setInitializing] = useState(true);
  const userIdRef = useRef(null);

  useEffect(() => {
    async function goToPostAuthStep(session) {
      userIdRef.current = session?.user?.id || 'anonymous';
      await sessionStore.finalizeAbandonedSessionIfAny();
      const done = await AsyncStorage.getItem(ONBOARDING_DONE_KEY);
      setStep(done === 'true' ? 'app' : 'miniGames');
    }

    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session) goToPostAuthStep(session);
      setInitializing(false);
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session) goToPostAuthStep(session);
      else setStep('auth');
    });

    return () => subscription.unsubscribe();
  }, []);

  if (initializing) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#F5F3FF' }}>
        <ActivityIndicator size="large" color="#7C3AED" />
      </View>
    );
  }

  if (step === 'welcome') {
    return <NaviWelcomeScreen onGetStarted={() => setStep('auth')} />;
  }

  if (step === 'auth') {
    return <NaviAuthScreen onLogin={() => {}} />;
  }

  if (step === 'miniGames') {
    return (
      <MiniGamesOnboarding
        userId={userIdRef.current}
        onSessionFinished={async () => {
          await AsyncStorage.setItem(ONBOARDING_DONE_KEY, 'true');
          setStep('app');
        }}
      />
    );
  }

  return (
    <>
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      </Stack>
      <NaviFloatingMic
        style={{}}
        onVoiceResult={(text) => {
          naviVoice.speak("Tu as dit : " + text);
        }}
      />
      <NaviEyeTrackingBackground />
    </>
  );
}
```

Note: `onLogin` becomes a no-op because `NaviAuthScreen` (`components/NaviAuthScreen.js:106,119`) already only uses it as a post-signup/login UI callback with no navigation side effect of its own — `onAuthStateChange` firing after a successful `supabase.auth.signIn*` call is what actually drives the `step` transition, so both call sites funnelling through the same `goToPostAuthStep` avoids running divergent logic in two places.

- [ ] **Step 3: Manual check**

Run the app fresh (`npx expo start`, clear app data / uninstall-reinstall the dev build so no session or `ONBOARDING_DONE_KEY` exists yet). Sign up or log in — confirm you land on the mini-games flow, not directly on the tabs. Complete or skip all 4 games — confirm you land on the tabs afterward. Force-quit and relaunch the app (still logged in) — confirm you go straight to the tabs (not back into mini-games), since `ONBOARDING_DONE_KEY` is now set.

- [ ] **Step 4: Commit**

```bash
git add app/_layout.js
git commit -m "feat(mobile): route new sign-ins through the mini-games onboarding flow"
```

---

### Task 15: Full manual QA pass

**Files:** none (verification only).

- [ ] **Step 1: Fresh completion run**

Uninstall/reinstall the dev build (or clear its storage) so no session and no `ONBOARDING_DONE_KEY` exist. Sign up as a new user. Confirm each game shows its intro artwork before gameplay starts: `path.svg` (follow-path), `reading.svg` (reading-challenge), `gameicon.svg` (pattern-detective), `tilt.gif` (tilt-labyrinth). Play all 4 games to completion, in order (`follow-path` → `reading-challenge` → `pattern-detective` → `tilt-labyrinth`). Confirm the `__DEV__` console log (from `exportLocally`) shows one aggregate object with `games.length === 4`, all 4 with `completed: true, skipped: false`, and each `data` object populated with the fields listed in `mini-games-data-collection-doc.md` for that game (cross-check field names exactly). Confirm you land on the tabs afterward.

- [ ] **Step 2: All-skip run**

Repeat with a fresh account, tapping "Passer" on all 4 screens immediately. Confirm the logged aggregate has all 4 entries with `completed: false, skipped: true, data: {}`, and `duration` on each is a small positive number (not exactly 0, since you were briefly on each screen), not a default-looking placeholder.

- [ ] **Step 3: Mixed run**

Repeat with a fresh account: complete `follow-path`, skip `reading-challenge`, complete `pattern-detective`, skip `tilt-labyrinth`. Confirm the aggregate mixes `completed`/`skipped` entries correctly in the right array positions (index must match `MINI_GAMES` order regardless of which were skipped).

- [ ] **Step 4: Abandonment run**

Repeat with a fresh account. During `pattern-detective` (2nd or 3rd game), press the device home button to background the app. Confirm (via console log, since `__DEV__` logging happens inside `finalizeAndFinish`) that the aggregate is produced immediately with games 3 and 4 (and the unfinished current game) marked `skipped: true, duration: 0, data: {}`. Reopen the app and confirm it goes straight to the tabs (not back into mini-games, since the session was already finalized and `ONBOARDING_DONE_KEY` gets set by `onSessionFinished`... verify this: if `onSessionFinished` isn't called on the background path before the app fully suspends, check the tabs appear on next foreground/relaunch instead).

- [ ] **Step 5: Hard-kill abandonment run**

Repeat with a fresh account. During `reading-challenge`, force-quit the app process entirely (swipe away from the app switcher, not just backgrounding) before the `AppState` listener's background branch would have a chance to run. Relaunch the app. Confirm `sessionStore.finalizeAbandonedSessionIfAny()` (called from `app/_layout.js` on startup) detects the leftover `AsyncStorage` entry, finalizes it (console log), and routes to the tabs rather than restarting mini-games from scratch.

- [ ] **Step 6: Tilt fallback check**

On a simulator/emulator (no tilt hardware) or with motion permission denied, confirm `tilt-labyrinth` falls back to touch-drag steering and still produces a valid `data.inputMode: "touch"` / `data.sensorType: "touch"` result on completion.

- [ ] **Step 7: Record results**

No file changes — report the outcome of steps 1–6 (pass/fail per step, with notes on anything that didn't match) back to the user.
