# Agent 5 — Need Understanding & Feasibility Agent

## Role in the system

Per the Navi architecture, Agent 5 sits between the **chatbot** (where the user expresses what they want, in text or voice-transcribed text) and **Agent 6** (which performs the actual web search / site analysis). Its job is narrow but load-bearing:

1. Take the user's raw request.
2. Figure out what they actually want to do on the web.
3. Decide whether that's something the system can attempt.
4. Respond appropriately — either handing off a structured task to Agent 6, asking a clarifying question, or explaining why the request can't be fulfilled.

It never touches the web itself and never adapts anything — it's purely the understanding-and-routing layer. Everything downstream (Agent 6, 7, 8) depends on getting a clean, structured signal from here rather than raw text.

## Why this needs to be an LLM-based agent, not rules

The requests this agent handles vary enormously in how precise they are:
- **Fully precise:** "take me to sncf-connect.com"
- **Precise task:** "book a train ticket from Paris to Lyon tomorrow"
- **Vague task:** "I want to buy a backpack"
- **Out of scope / impossible:** "buy me a flight to the moon", or a site that doesn't exist

A rule-based intent matcher would break immediately on the vague and precise-task cases, which is most of what a PMR user is actually likely to say (they're describing a goal, not a URL). This calls for an LLM doing intent extraction with structured output — but the *output* still needs to be a fixed schema, not free text, because Agent 6 has to parse it programmatically.

## Internal pipeline

**1. Input.** Raw user utterance + the current user profile (from Agent 4 / the profile store) + short conversation history if this is a follow-up turn.

**2. Intent & slot extraction.** The model classifies the utterance into one of:
   - `direct_navigation` — a specific site was named
   - `specific_task` — a task with enough detail to act on (has origin/destination/date, or a named product/store)
   - `vague_task` — a goal without enough detail to act (e.g. "buy a backpack" — no store, no specifics)
   - `unclear` — doesn't parse as a web task at all

   It also extracts whatever slots are present (site name, task type, parameters like dates/locations/product type).

**3. Feasibility check.** This is *not* "can Agent 6 actually complete this" — that's determined later, downstream. Agent 5's feasibility check is a lighter gate:
   - Is this a request the system is even designed to handle (a web task), or something entirely outside scope?
   - Is a named site plausible/real, or obviously fabricated/typo'd?
   - Is the request something the system shouldn't attempt (unsafe, nonsensical, contradictory)?

   A simple, practical way to implement this without over-engineering it: keep a small **capability registry** (a list/whitelist of task categories and a fast site-existence check — e.g. a DNS/HEAD request or a quick call to Agent 6 in "verify only" mode) rather than trying to have the LLM itself "know" whether the whole internet is reachable.

**4. Branch:**
   - **`vague_task`** → don't hand off yet. Generate a clarifying question or — better, per the "force de proposition" requirement — proactively propose 2–3 concrete options, then loop back to the chatbot for the user's answer.
   - **`feasible`** (direct_navigation or specific_task with enough detail) → emit a structured task object for Agent 6.
   - **`infeasible`** → emit a clear, non-technical explanation (e.g. site not found) plus, where possible, an alternative suggestion, and return that to the chatbot rather than a dead end.

## Output contract (what Agent 6 receives)

Keep this a fixed JSON schema so Agent 6 never has to interpret free text:

```json
{
  "status": "feasible" | "needs_clarification" | "infeasible",
  "intent_type": "direct_navigation" | "specific_task" | "vague_task" | "unclear",
  "target_site": "string or null",
  "task_description": "string or null",
  "parameters": { "...": "task-specific key/value pairs" },
  "confidence": 0.0,
  "message_for_user": "string or null — only set when status is needs_clarification or infeasible",
  "proposed_options": ["string", "..."]
}
```

`message_for_user` and `proposed_options` are what the chatbot actually speaks/displays; `target_site` / `task_description` / `parameters` are what Agent 6 consumes when `status` is `feasible`.

## Worked examples

**A. Direct, precise request**
> User: "Take me to the SNCF website"

```json
{
  "status": "feasible",
  "intent_type": "direct_navigation",
  "target_site": "sncf-connect.com",
  "task_description": null,
  "parameters": {},
  "confidence": 0.95,
  "message_for_user": null,
  "proposed_options": []
}
```

**B. Specific task, enough detail to act**
> User: "I need to book a train ticket from Paris to Lyon tomorrow"

```json
{
  "status": "feasible",
  "intent_type": "specific_task",
  "target_site": null,
  "task_description": "book_train_ticket",
  "parameters": { "origin": "Paris", "destination": "Lyon", "date": "tomorrow" },
  "confidence": 0.88,
  "message_for_user": null,
  "proposed_options": []
}
```
(`target_site` is left null here — finding the right site for the task is Agent 6's job, not Agent 5's.)

**C. Vague task — needs clarification**
> User: "I want to buy a backpack"

```json
{
  "status": "needs_clarification",
  "intent_type": "vague_task",
  "target_site": null,
  "task_description": "buy_backpack",
  "parameters": {},
  "confidence": 0.6,
  "message_for_user": "Do you have a store in mind, or would you like me to suggest a few options?",
  "proposed_options": ["Amazon", "Decathlon", "a specific brand you have in mind"]
}
```
This goes back to the chatbot, not to Agent 6. The user's answer becomes the next turn's input, re-entering Agent 5.

**D. Infeasible request**
> User: "Take me to refundmytaxes-now123.biz"

```json
{
  "status": "infeasible",
  "intent_type": "direct_navigation",
  "target_site": "refundmytaxes-now123.biz",
  "task_description": null,
  "parameters": {},
  "confidence": 0.9,
  "message_for_user": "I couldn't verify that site exists or is safe to visit. Did you mean a specific service, or would you like me to search for something similar?",
  "proposed_options": []
}
```

## Handling voice, text, or whatever the user prefers

The user can talk to the chatbot however they prefer — voice or text (and potentially other modalities later). This should be handled **before** and **after** Agent 5, not inside it:

- **Before:** if the input is voice, it gets transcribed to text (ASR) upstream of Agent 5. Agent 5's intent/slot extraction always works on text — it doesn't need to know or care whether that text came from typing or speech.
- **After:** the profile (from Agent 4) should carry the user's preferred output modality, so the layer that delivers `message_for_user` back to the user knows whether to speak it (TTS) or display it. Agent 5 just produces the text; it doesn't do the speaking/displaying itself.

The one place modality *does* matter to Agent 5's own output is phrasing style, not mechanism: a voice-first user benefits from shorter, more conversational `message_for_user` text and fewer simultaneous `proposed_options` (hard to hold a list of five in your head from audio alone), while a text/visual user can comfortably be given a longer list of tappable options. Worth passing "output modality" as a light piece of context into Agent 5's prompt so it phrases clarifying questions and options accordingly — but the underlying JSON schema and decision logic (feasible / needs_clarification / infeasible) stay identical regardless of input/output modality.

## Practical notes for building it

- **Use structured/function-call output**, not free text parsing on the receiving end — have the LLM call a "return_task" function with the schema above rather than emit JSON in prose, which is far more reliable to parse in production.
- **Keep conversation state.** Clarification is inherently multi-turn — Agent 5 needs the last 1–2 turns of context, not just the current message, or it'll re-ask questions the user already answered.
- **Don't put profile-based phrasing logic here.** The profile is useful context for *how* to phrase `message_for_user` (shorter sentences for cognitive-load profiles, for instance), but the heavy adaptation work stays in Agent 7. Agent 5 should stay focused on understanding + feasibility, not styling.
- **Log every `infeasible` and `needs_clarification` case.** These are exactly the cases worth reviewing manually early on — they'll tell you fast whether your feasibility gate is too strict (blocking real requests) or too loose (passing garbage to Agent 6).
