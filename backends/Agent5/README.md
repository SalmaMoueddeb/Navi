# Agent 5 -- test project

A runnable implementation of Agent 5 (Need Understanding & Feasibility Agent)
from the Navi architecture, wired up for **Mistral** by default. See
**DESIGN.md** for the full design write-up; this file is just setup/usage.

## All you need to do: put your key in `.env`

A `.env` file is already included in this folder with a placeholder. Open
it and replace the placeholder with your real key:

```
MISTRAL_API_KEY=PUT-YOUR-REAL-MISTRAL-KEY-HERE
MISTRAL_MODEL=mistral-large-latest
```

becomes:

```
MISTRAL_API_KEY=sk-your-actual-key
MISTRAL_MODEL=mistral-large-latest
```

Save the file. That's the only edit required -- everything else is ready
to run.

## Step-by-step test (VS Code)

**1. Open the folder**
`File -> Open Folder...` -> select this `agent5_project` folder (the one
containing `agent5.py`, not a parent folder around it).

**2. Install the Python extension** (skip if you already have it)
Extensions icon in the sidebar -> search "Python" -> install the official
Microsoft one.

**3. Create the environment**
`Ctrl+Shift+P` (Mac: `Cmd+Shift+P`) -> **"Python: Create Environment"** ->
**Venv** -> pick a Python interpreter -> say yes when asked to install
from `requirements.txt`.

If it doesn't offer that automatically: `Ctrl+Shift+P` ->
**"Python: Create Terminal"** -> type:
```
pip install -r requirements.txt
```

**4. Edit `.env`** as described above, and save it.

**5. Run the test script**
Open `test_agent5.py` -> click the ▶ **Run** button top-right of the
editor. Check the very first line printed in the terminal:
```
Running Agent 5 in LLM (mistral) mode
```
If it says "offline stub" instead, the key wasn't picked up -- double
check `.env` is saved, in this exact folder, and the placeholder text is
fully replaced.

**6. Try your own inputs**
Two ways to do this -- pick whichever you prefer:

- **Terminal:** open `cli.py` -> click ▶ **Run** -> type any request at the
  `You:` prompt (e.g. "book a hotel in Nice next week", "take me to
  sncf-connect.com", "I want to buy a backpack"). Type `quit` to stop.
- **Browser (v2):** run `python server.py`, then open
  `http://127.0.0.1:8000/` -- a small chat console with a live view of the
  full `Agent5Output` JSON, an editable user profile, and an output-modality
  toggle (`text` / `voice`). See "Testing interface (v2)" below.

## What to expect

- A clear, specific request (named site, or a task with dates/locations)
  -> `status: "feasible"` and no further questions -- ready to hand off.
- A vague request (e.g. "buy a backpack") -> `status: "needs_clarification"`
  with a follow-up question and a few suggested options.
- A site that can't be confirmed to exist -> `status: "infeasible"` with
  an explanation.

See **DESIGN.md** for the full breakdown of the output schema and more
worked examples.

## Files

- `agent5.py` -- the agent itself (Mistral mode, Anthropic mode, offline stub)
- `schemas.py` -- the fixed output contract (`Agent5Output`), validated on
  every response so a malformed model output fails loudly here rather than
  confusing a downstream agent
- `capability_registry.py` -- the lightweight feasibility gate
- `test_agent5.py` -- runs 4 worked examples (manual, read the output)
- `test_offline.py` -- **(v2)** automated pytest tests, run entirely
  offline/stub-mode -- `pytest test_offline.py -v`
- `cli.py` -- interactive terminal chat to test your own inputs
- `server.py` -- **(v2)** stdlib-only dev web server (`python server.py`)
  powering the browser test console at `static/index.html`
- `static/index.html` -- **(v2)** the browser test console itself
- `DESIGN.md` -- full design write-up + worked examples
- `.env` -- your API key goes here (already created, just edit the value)
- `.env.example` -- reference/reset copy if you ever need to recreate `.env`
- `requirements.txt`

## Testing interface (v2)

```bash
python server.py            # http://127.0.0.1:8000, or --port to change it
```

Open the URL in a browser. Left column is a normal chat. Middle column lets
you edit the `user_profile` JSON and toggle `output_modality` between `text`
and `voice` before sending the next message. Right column shows the full
`Agent5Output` for the last turn (status, intent_type, confidence bar,
target_site, task_description, parameters, proposed_options, and the raw
JSON). "Reset" clears server-side conversation history so you can start a
fresh scenario without restarting the process.

Built on Python's standard-library `http.server` only -- no new web
framework dependency was introduced, in keeping with how light the rest of
this project is.

## What's new in v2 (behavior-preserving)

- **Recommendation moderation** -- the prompt now explicitly tells the model
  to only offer `proposed_options`/advice when the request is vague, the
  user sounds uncertain, or they ask for advice -- and to leave a precise
  request alone rather than piling on unsolicited suggestions.
- **More natural conversation** -- explicit tone guidance (concise, warm,
  non-repetitive), plus the model now receives the `message_for_user` values
  it already sent this conversation (`already_asked_messages`) so it won't
  repeat itself.
- **Knows when to stop asking** -- a new `consecutive_clarifications` signal
  (and a matching, keyword-based `uncertainty_detected` signal) tells the
  model when it's already asked a couple of times, or the user sounds like
  they have no strong preference -- past that point it should make a
  reasonable default and proceed rather than asking again. The offline stub
  mirrors this behavior too, so you can see and test it without an API key.
- **More resilient `handle()`** -- an LLM call is retried once on failure,
  then falls back to a valid, schema-compliant `needs_clarification`
  response instead of raising an exception out of `handle()`. Same for a
  malformed/invalid LLM response. All failures are logged
  (`AGENT5_LOG_LEVEL=INFO` for more detail).
- **`Agent5.reset()`** -- clears conversation state without recreating the
  object; used by the new web console's "Reset" button.
- **Fixed two real bugs found while reading the codebase:**
  1. `agent5.py` imports `mistralai` for Mistral mode, but it was missing
     from `requirements.txt` (only `anthropic` was listed) -- Mistral mode
     would `ImportError` on a clean install. Added to `requirements.txt`.
  2. `cli.py` and `test_agent5.py` both hardcoded the mode label as
     `"LLM (Anthropic API)"` regardless of which provider was actually
     active -- so running in Mistral mode (this project's default) printed
     a misleading label. Now shows the real provider, e.g. `LLM (mistral)`.
- **JSON contract unchanged** -- `schemas.py` and the `Agent5Output` fields
  are exactly the same as before; nothing new was added to the schema, and
  every existing field behaves as documented in `DESIGN.md`.


## Notes

- To switch back to Anthropic instead of Mistral: put `ANTHROPIC_API_KEY=...`
  in `.env` instead (and remove/comment the `MISTRAL_API_KEY` line, or set
  `LLM_PROVIDER=anthropic` to force it explicitly).
- `capability_registry.site_exists()` does a real DNS lookup and needs
  actual internet access.
- `KNOWN_TASK_TYPES` and `KNOWN_SITE_ALIASES` in `capability_registry.py`
  are small illustrative lists -- extend with your team's real ones.
- Conversation state (`Agent5.history`) is in-memory per process -- fine
  for testing, not a production session store.
