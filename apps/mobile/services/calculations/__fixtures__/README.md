# Real motion traces

Every threshold in `tremorDetection.js` is currently justified by synthetic
sinusoids. Synthetic signals validate the maths; they cannot validate the
thresholds, because they were written by the same person who chose them. These
fixtures are what turns the gates from plausible into falsifiable.

## Capturing a trace

On a real device, in a `__DEV__` build:

```js
import { getSharedNaviUserStateAgent } from '@/services/NaviUserStateAgent';

getSharedNaviUserStateAgent().recordRawTrace('held-still', 5);
```

The file lands at `<documentDirectory>/navi/user-state-trace-<label>.json`.
Pull it off the device:

```bash
# Android debug build
adb exec-out run-as <package> cat files/navi/user-state-trace-held-still.json > held-still.json
```

On iOS, use the Files app share sheet or Xcode's device container download.

## The three traces the classifier must get right

Capture each for ~5 seconds and drop it in this directory:

| File | How to produce it | Expected verdict |
| --- | --- | --- |
| `held-still.json` | Hold the phone normally, tap once, then hold as still as you can | qualifies — a reading is produced |
| `flat-and-buzzed.json` | Lay the phone flat on a table and tap/shake the table without touching the phone | rejected — a vibrating surface is not a hand |
| `walking-while-scrolling.json` | Walk at a normal pace while scrolling a page | rejected — gait motion makes the window unmeasurable |

## Adding the expectation

Add an `expect` block to the top level of each captured file:

```json
{
  "label": "held-still",
  "expect": { "qualifies": true },
  "rateHz": 62.5,
  "accelerometer": [{ "x": 0.4, "y": 0.3, "z": 0.85, "timestamp": 0.016 }],
  "gyroscope": []
}
```

Supported keys: `qualifies` (boolean, required), `minIndex`, `maxIndex`,
`frequencyHzNear`, `frequencyToleranceHz`.

Then run `node services/calculations/__manual__/tremorTraces.check.js`. With no
fixtures present it reports that and exits successfully, so it never blocks on
hardware that is not to hand — but the gates stay unproven until the three
traces above are committed.
