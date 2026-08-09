# Agent Flow & Issue Visualization

## 🔄 **Normal Flow (How It Should Work)**

```
User Request
    ↓
┌─────────────────────────────────────────────────────────────┐
│ AGENT 5 - Understanding & Feasibility                       │
│                                                              │
│ Input:  "Go to mytek.tn and search gaming laptops"         │
│ Output: {                                                    │
│   status: "feasible",                                       │
│   intent_type: "specific_task",                             │
│   task_description: "search_general",                       │
│   target_site: "mytek.tn",                                  │
│   parameters: { query: "gaming laptops" },                  │
│   sub_goals: [                                              │
│     { order: 1, action: "navigate", what: "go to mytek" }, │
│     { order: 2, action: "search", what: "gaming laptops" } │
│   ]                                                          │
│ }                                                            │
└─────────────────────────────────────────────────────────────┘
    ↓
┌─────────────────────────────────────────────────────────────┐
│ AGENT 6 - Site Analysis (Not shown in detail)              │
│ Analyzes page structure, identifies search elements         │
└─────────────────────────────────────────────────────────────┘
    ↓
┌─────────────────────────────────────────────────────────────┐
│ BROWSER PLANNER (Agent 8) - Step Planning                   │
│                                                              │
│ Input:  Task from Agent 5 + Current page snapshot           │
│         + History of past actions                           │
│                                                              │
│ Process:                                                     │
│  1. Read admitted task                                      │
│  2. Read element list (refs 1-100)                          │
│  3. Check history - what's already done?                    │
│  4. Plan NEXT action only                                   │
│                                                              │
│ Output: {                                                    │
│   type: "type",                                             │
│   ref: "12",                                                │
│   text: "gaming laptops",                                   │
│   why: "Fill search field",                                 │
│   confidence: 0.9                                           │
│ }                                                            │
└─────────────────────────────────────────────────────────────┘
    ↓
┌─────────────────────────────────────────────────────────────┐
│ DEVICE EXECUTOR - Performs Action                           │
│                                                              │
│ Executes: Types "gaming laptops" into ref 12                │
│                                                              │
│ Returns: {                                                   │
│   type: "type",                                             │
│   ref: "12",                                                │
│   ok: true,                                                 │
│   error: null,                                              │
│   effect: "value_change"                                    │
│ }                                                            │
└─────────────────────────────────────────────────────────────┘
    ↓
    └─> Loop back to Browser Planner with updated history
        Until task complete or max steps reached
```

---

## ❌ **Broken Flow (History Amnesia Bug)**

```
Step 1: User asks to search
    ↓
PLANNER: "Type 'laptop' in ref 5"
    ↓
DEVICE EXECUTES: Types successfully
    ↓
DEVICE SENDS NESTED HISTORY:  ❌ WRONG FORMAT
{
  action: { type: "type", ref: "5" },
  result: { ok: true }
}
    ↓
PLANNER RECEIVES: Can't parse nested format
Sees: type=None, ref=None, ok=None
Interprets as: "Nothing worked!"
    ↓
PLANNER: "Type 'laptop' in ref 5"  ← REPEATS SAME ACTION
    ↓
DEVICE: "Already filled, skipping"
    ↓
PLANNER: "Type 'laptop' in ref 5"  ← REPEATS AGAIN
    ↓
... 14 times ...
    ↓
PLANNER: "Max steps reached, giving up"
    ↓
USER: "It's stuck in a loop!"
```

**Fix**: Device must send flat structure:
```javascript
// ✅ CORRECT FORMAT:
{
  type: "type",
  ref: "5",
  ok: true,
  error: null
}
```

---

## ❌ **Broken Flow (Multi-Step Parsing Failure)**

```
USER: "Open Wikipedia, search Rome wars, open first result"
    ↓
┌─────────────────────────────────────────────────────────────┐
│ AGENT 5 - Parsing Request                                   │
│                                                              │
│ LLM Output: {                                               │
│   task_description: "search_general",                       │
│   target_site: "wikipedia.org",                             │
│   parameters: { query: "Rome wars" },                       │
│   sub_goals: []  ← ❌ EMPTY! Model didn't generate         │
│ }                                                            │
└─────────────────────────────────────────────────────────────┘
    ↓
Fallback: Regex parsing attempts to extract steps
    ↓
Regex finds:
  "ouvre wikipedia" → navigate
  "cherche rome wars" → search
  "ouvre le premier" → ??? (pattern mismatch)
    ↓
Only 2 of 3 steps extracted
    ↓
┌─────────────────────────────────────────────────────────────┐
│ Result sent to Planner:                                      │
│ sub_goals: [                                                │
│   { order: 1, action: "navigate", what: "open wikipedia" }, │
│   { order: 2, action: "search", what: "search rome wars" }  │
│   ❌ MISSING: { order: 3, action: "open_result", ... }      │
│ ]                                                            │
└─────────────────────────────────────────────────────────────┘
    ↓
PLANNER: Completes navigate + search
Sees: Both steps done, success criteria met?
Decision: "Done" (but user wanted result opened!)
    ↓
USER: "Why didn't it open the result?"
```

**Fix**: Force LLM to always generate sub_goals, don't rely on regex fallback

---

## ❌ **Broken Flow (Wrong Classification)**

```
USER: "Show me gaming laptops on mytek.tn"
    ↓
┌─────────────────────────────────────────────────────────────┐
│ AGENT 5 - Intent Classification                             │
│                                                              │
│ LLM sees:                                                    │
│   - Product name: "gaming laptops"                          │
│   - Shopping site: "mytek.tn"                               │
│   - Conclusion: User wants to BUY                           │
│                                                              │
│ Output: {                                                    │
│   task_description: "buy_product",  ← ❌ WRONG!            │
│   ... 14-step budget assigned                               │
│ }                                                            │
└─────────────────────────────────────────────────────────────┘
    ↓
PLANNER: Has 14 steps to "complete purchase"
    ↓
Executes: Navigate → Search → Filter → Sort → 
         View product → Compare → Add to cart → ...
    ↓
12 steps later...
    ↓
PLANNER: "Budget exhausted"
    ↓
USER: "I just wanted to SEE the list, not buy!"
```

**Fix**: Check for exploratory verbs ("show", "voir", "liste") and downgrade to `search_general`

---

## 🔧 **Fixed Flow (With Corrections)**

```
USER: "Show me gaming laptops on mytek.tn"
    ↓
┌─────────────────────────────────────────────────────────────┐
│ AGENT 5 - Intent Classification                             │
│                                                              │
│ LLM Output: { task_description: "buy_product" }            │
│     ↓                                                        │
│ _clamp_transactional_to_search() runs:                     │
│   Checks: Is "buy_product" in _TRANSACTIONAL_TASKS? YES    │
│   Checks: Any transactional verbs? NO                       │
│   Checks: Any exploratory verbs? YES ("show")               │
│   Decision: DOWNGRADE to "search_general"                   │
│     ↓                                                        │
│ Final Output: {                                             │
│   task_description: "search_general",  ✅ CORRECTED        │
│   ... 4-step budget (not 14)                                │
│ }                                                            │
└─────────────────────────────────────────────────────────────┘
    ↓
PLANNER: Navigate → Search → Display results → Done
    ↓
USER: "Perfect, that's what I wanted!"
```

---

## 🔄 **Data Flow Diagram**

```
┌──────────────┐
│ USER INPUT   │
│ (Voice/Text) │
└──────┬───────┘
       │
       ▼
┌──────────────────────────────────────────────────────┐
│              AGENT 5 PIPELINE                        │
│                                                      │
│  ┌──────────────┐      ┌─────────────────┐        │
│  │ Normalize    │  →   │ Extract Intent  │        │
│  │ (bilingual)  │      │ & Slots         │        │
│  └──────────────┘      └────────┬────────┘        │
│                                  │                  │
│                                  ▼                  │
│                         ┌─────────────────┐        │
│                         │ Feasibility     │        │
│                         │ Check           │        │
│                         └────────┬────────┘        │
│                                  │                  │
│              ┌───────────────────┼───────────────┐ │
│              ▼                   ▼               ▼ │
│      ┌──────────┐        ┌──────────┐   ┌──────────┐
│      │ Feasible │        │ Needs    │   │ Infea-   │
│      │          │        │ Clarify  │   │ sible    │
│      └────┬─────┘        └────┬─────┘   └────┬─────┘
└───────────┼───────────────────┼──────────────┼─────┘
            │                   │              │
            │                   └──> USER <────┘
            │                        (ask question
            │                         or explain)
            ▼
┌────────────────────────────────────────────────────┐
│         BROWSER PLANNER (Agent 8)                  │
│                                                    │
│  Input:                                            │
│   - Admitted task (from Agent 5)                   │
│   - Page snapshot (elements 1-100)                 │
│   - History (past actions)                         │
│   - Screenshot (optional, vision mode)             │
│                                                    │
│  Processing:                                       │
│   1. Parse sub_goals (what's left to do?)         │
│   2. Check history (what already worked?)          │
│   3. Read elements (what can I interact with?)     │
│   4. Plan next action (ONE step only)              │
│                                                    │
│  Output:                                           │
│   { type, ref, text/value, why, confidence }       │
└────────────┬───────────────────────────────────────┘
             │
             ▼
┌────────────────────────────────────────────────────┐
│           DEVICE EXECUTOR                          │
│                                                    │
│  1. Validate action (guards)                       │
│  2. Execute (click/type/scroll)                    │
│  3. Observe result (DOM change?)                   │
│  4. Return outcome (ok/error)                      │
│                                                    │
│  Output Format: ✅ MUST BE FLAT                    │
│  {                                                 │
│    type: "click",                                  │
│    ref: "5",                                       │
│    ok: true,                                       │
│    error: null,                                    │
│    effect: "dom_change"                            │
│  }                                                 │
└────────────┬───────────────────────────────────────┘
             │
             └──> Back to Planner with updated history
                  (loop until done or max steps)
```

---

## 🐛 **Issue Injection Points**

```
┌─────────────────────────────────────────────────────────┐
│                     ISSUE MAP                           │
├─────────────────────────────────────────────────────────┤
│                                                         │
│  USER INPUT                                             │
│      ↓                                                  │
│  ┌─ Issue #5.2: Bilingual gaps (missing casual French) │
│  │                                                      │
│  ▼                                                      │
│  AGENT 5 - Understanding                               │
│      ↓                                                  │
│  ┌─ Issue #5.1: Multi-step parsing fails              │
│  ┌─ Issue #5.3: Wrong classification (buy vs search)   │
│  ┌─ Issue #5.4: Confirmation trap (loses context)      │
│  │                                                      │
│  ▼                                                      │
│  TASK OUTPUT                                            │
│      ↓                                                  │
│  ┌─ Issue #Integration.1: Schema mismatch between      │
│  │  Agent 5 output and Planner input                   │
│  │  (sub_goals may be dropped)                         │
│  │                                                      │
│  ▼                                                      │
│  BROWSER PLANNER                                        │
│      ↓                                                  │
│  ┌─ Issue #Planner.1: History amnesia (nested format)  │
│  ┌─ Issue #Planner.2: Element truncation (cap mismatch)│
│  ┌─ Issue #Planner.4: Prompt too long (18 rules)       │
│  │                                                      │
│  ▼                                                      │
│  ACTION PLAN                                            │
│      ↓                                                  │
│  ┌─ Issue #Integration.2: Device sends wrong format    │
│  │                                                      │
│  ▼                                                      │
│  DEVICE EXECUTOR                                        │
│      ↓                                                  │
│  └─> History returned ──> Back to Planner              │
│                                                         │
│  CONFIGURATION ISSUES:                                  │
│  ┌─ Issue #8.2: Exposed API keys                       │
│  ┌─ Issue #8.3: Invalid model name                     │
│  └─ Issue #8.5: No error recovery                      │
│                                                         │
└─────────────────────────────────────────────────────────┘
```

---

## 📊 **Issue Severity Matrix**

```
┌──────────────────────────────────────────────────────────┐
│                  IMPACT vs EFFORT                        │
│                                                          │
│  High Impact │  🔴 Rotate Keys      🔴 Fix History     │
│              │  (5 min)              (15 min)          │
│              │                                          │
│              │  🟡 Multi-Step      🟡 Classification   │
│              │  (2 hours)           (1 hour)           │
│              ├─────────────────────────────────────────│
│  Low Impact  │  🟢 Bilingual       🔵 Clean Deprecated │
│              │  (30 min)            (30 min)           │
│              │                                          │
│              └──────────────┬───────────────────────────│
│                     Low Effort      High Effort         │
│                                                          │
│  Priority: Fix top-left first (High Impact, Low Effort) │
└──────────────────────────────────────────────────────────┘
```

---

## ✅ **Success Indicators**

After fixes, the flow should work like this:

```
USER: "Open Wikipedia, search Rome wars, click first result"
    ↓
AGENT 5:
  ✅ Generates 3 sub_goals (not 2)
  ✅ All steps have valid actions
    ↓
PLANNER Step 1:
  Reads sub_goals: [navigate, search, open_result]
  Sees: navigate NOT done
  Plans: Navigate to wikipedia.org
    ↓
DEVICE: Executes navigate
  Returns: { type: "navigate", ok: true } ✅ FLAT FORMAT
    ↓
PLANNER Step 2:
  Reads history: Navigate succeeded ✅ SEES IT
  Reads sub_goals: navigate [DONE], search [TODO]
  Plans: Type "Rome wars" in search
    ↓
DEVICE: Executes type
  Returns: { type: "type", ref: "3", ok: true }
    ↓
PLANNER Step 3:
  Reads history: Navigate + Type succeeded ✅ SEES BOTH
  Reads sub_goals: search [DONE], open_result [TODO]
  Plans: Click first result link
    ↓
DEVICE: Executes click
  Returns: { type: "click", ref: "7", ok: true }
    ↓
PLANNER Step 4:
  Reads history: All actions succeeded ✅
  Reads sub_goals: ALL DONE ✅
  Plans: { type: "done", why: "All 3 steps completed" }
    ↓
USER: "Perfect! It worked!"
```

---

## 🎯 **Monitoring Points**

Add logging at these decision points:

```python
# Agent 5
logger.info("classification", {
    "intent": result.intent_type,
    "task": result.task_description,
    "sub_goals_count": len(result.sub_goals),
    "downgraded": was_clamped  # Track if _clamp_transactional_to_search fired
})

# Browser Planner  
logger.info("plan_step", {
    "step_number": current_step,
    "history_entries": len(history),
    "history_parsed": parsed_count,  # Should equal len(history)
    "elements_available": len(elements),
    "sub_goal_working_on": current_sub_goal_index,
    "action_planned": action.type
})

# Device
logger.info("action_result", {
    "action": action.type,
    "ref": action.ref,
    "success": result.ok,
    "effect": result.effect,
    "format_version": "flat_v2"  # Track which format we're sending
})
```

Watch for:
- `history_parsed < len(history)` → Format mismatch still happening
- `sub_goals_count == 0` on multi-step requests → Parsing failure
- `downgraded == true` on exploratory requests → Classification working
- Repeated same action >2 times → Loop detection needed

---

## 📞 **Emergency Rollback**

If fixes cause regressions:

```bash
# 1. Revert to known working state
git revert <commit-hash>

# 2. Disable vision planner (fallback to text-only)
export VISION_PLANNER_ENABLED=false

# 3. Increase max steps (temporary workaround for loops)
# In browser_planner.py:
MAX_STEPS = 20  # Was 10, gives more retries

# 4. Enable verbose logging
export AGENT5_LOG_LEVEL=DEBUG
export PLANNER_LOG_LEVEL=DEBUG

# 5. Monitor error rates
grep "error\|failed\|retry" logs/*.log | wc -l
```
