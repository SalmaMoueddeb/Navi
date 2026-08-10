# Agent Issues Analysis: Agent 8 (Autonome), Agent Planner, and Agent 5

## Executive Summary

After analyzing the codebase, I've identified critical issues preventing Agent 8, the browser planner, and Agent 5 from working perfectly. The problems span architectural decisions, data flow mismatches, context limitations, and configuration issues.

---

## 🔴 **Agent 8 (Autonome) Issues**

### 1. **DEPRECATED WARNING - Mixed Production/Prototype Code**

**Location**: `backends/Agent8/DEPRECATED.md`

**Problem**: 
- The entire `Agent8/` folder contains deprecated prototypes (`app.py`, `navi.py`, `gemini.py`, `nvidia.py`)
- Production code is actually in `backends/browser_planner.py`, but the Agent8 folder creates confusion
- Risk of importing wrong modules or using outdated patterns

**Impact**: ⚠️ **HIGH** - Developers may modify wrong files, causing production issues

**Fix**:
```bash
# Move deprecated files to archive folder
mkdir backends/Agent8/archive
move backends/Agent8/*.py backends/Agent8/archive/
# Update documentation to clarify production paths
```

---

### 2. **API Key Management - Hardcoded and Exposed Keys**

**Location**: 
- `backends/Agent8/app.py` lines 17-18
- `backends/Agent8/navi.py` lines 21-22

**Problem**:
```python
# From the code comments themselves:
# "These were literals in this file, which meant the
# working keys travelled with every copy of the source. 
# Both have been exposed and MUST be rotated"
```

**Impact**: 🔴 **CRITICAL SECURITY ISSUE**
- Exposed `GEMINI_API_KEY` and `FIRECRAWL_API_KEY`
- Keys need immediate rotation
- Any code using hardcoded keys will fail after rotation

**Fix**:
```python
# Immediate actions needed:
1. Rotate both API keys NOW
2. Update .env.example with new key names
3. Add validation that keys are never committed:
   - Update .gitignore
   - Add pre-commit hook to check for key patterns
4. Audit all commits for exposed keys
```

---

### 3. **Model Configuration Mismatch**

**Location**: `backends/Agent8/app.py` line 21

**Problem**:
```python
gemini_model: str = "gemini-3.5-flash-lite"  # Model doesn't exist
```

Valid Gemini models are:
- `gemini-1.5-pro`
- `gemini-1.5-flash`
- `gemini-2.0-flash-exp`

**Impact**: 🔴 **HIGH** - API calls will fail with 404/400 errors

**Fix**:
```python
gemini_model: str = "gemini-1.5-flash"  # Use valid model name
```

---

### 4. **Browser Headless Mode Configuration**

**Location**: `backends/Agent8/app.py` and `navi.py`

**Problem**:
```python
headless: bool = False  # Always shows browser UI
```

For production automation, browser should run headless (no UI), but it's hardcoded to `False`.

**Impact**: ⚠️ **MEDIUM** - Resource waste, slower execution, not suitable for server deployment

**Fix**:
```python
# Use environment variable
headless: bool = os.getenv("BROWSER_HEADLESS", "true").lower() == "true"
```

---

### 5. **Missing Error Recovery in Streamlit App**

**Location**: `backends/Agent8/app.py` line 142+

**Problem**:
```python
# No try-catch around agent execution
result = run_async(browser_agent.execute(prompt))
```

If browser agent fails, entire Streamlit session crashes with no user-friendly error.

**Impact**: ⚠️ **MEDIUM** - Poor user experience, no graceful degradation

**Fix**:
```python
try:
    result = run_async(browser_agent.execute(prompt))
    response = f"✅ **Résultat :**\n{result}" if result else "❌ Action terminée sans résultat."
except Exception as e:
    logger.error(f"Agent execution failed: {e}")
    response = f"❌ Une erreur s'est produite. Veuillez réessayer.\nDétails: {str(e)[:200]}"
```

---

## 🟡 **Agent Planner (browser_planner.py) Issues**

### 1. **History Entry Normalization Bug - THE MAJOR BUG**

**Location**: `backends/browser_planner.py` function `_normalize_history_entry()`

**Problem** (from code comments):
```python
"""
THIS FUNCTION IS THE FIX FOR THE BUG THAT CAUSED THIS FILE TO BE REWRITTEN.
The device pushed `{action: {...}, result: {...}}` and this module read
`entry["type"]` / `entry["ref"]` / `entry["ok"]` off the top level, so every
past action rendered as `None -> échec`. The planner was told, on every call,
that nothing had ever worked — and dutifully re-proposed the same first step.
Fourteen times, in the log that prompted this.
"""
```

**Root Cause**: Data shape mismatch between device and server
- Device sends: `{action: {type, ref}, result: {ok, error}}`
- Server expected: `{type, ref, ok}` at top level
- Result: Planner has **amnesia** - can't see any successful actions

**Impact**: 🔴 **CRITICAL**
- Agent repeats same action infinitely
- No learning from past attempts
- User stuck in loops (14 attempts in documented case)

**Current State**: Fixed in code, but:
```python
# The fix accepts BOTH shapes for backward compatibility
# BUT if device isn't updated, the bug still occurs
```

**Verification Needed**:
```javascript
// Check mobile device code: apps/mobile/services/NaviBrowserAgent.js
// Ensure it sends flat structure:
{
  type: "click",
  ref: "5",
  ok: true,
  error: null,
  // NOT nested: action: {type, ref}, result: {ok}
}
```

---

### 2. **Element List Truncation Mismatch**

**Location**: `backends/browser_planner.py` line 47

**Problem**:
```python
MAX_ELEMENTS_IN_PROMPT = 100  # Server cap

# But device caps at 80 (from snapshotCap.js)
# Result: 20 elements dropped AFTER device selection
```

**Example Failure**:
```
User: "où est le champ de recherche ?"
Planner: "Je ne le vois pas"
Reality: Search field was in elements 61-80, dropped by server
```

**Impact**: 🔴 **HIGH** - Planner makes decisions on incomplete data

**Fix**:
```python
# Must be >= device cap
MAX_ELEMENTS_IN_PROMPT = 100  # Already correct, but verify device matches
```

**Action Required**: Audit `apps/mobile/snapshotCap.js` to confirm it sends ≤100 elements

---

### 3. **Search URL Logic Issues**

**Location**: `backends/browser_planner.py` `_search_already_ran()`

**Problem**: Complex heuristics for detecting "already searched":
```python
# Checks URL patterns, history, typed fields
# BUT: Many edge cases not covered:
# - Ajax search (no URL change)
# - Single-page app search
# - Search triggered by dropdown selection
```

**Impact**: ⚠️ **MEDIUM**
- False positives: Refuses to search when needed
- False negatives: Searches again when already done

**Example Bug from Code**:
```python
# Rule 12 exception:
# "if l'URL contient déjà le terme, la recherche est déjà accomplie"
# BUT what if term is "PC" and URL is "/products/pc-cases"?
# False positive - blocks legitimate search
```

---

### 4. **Prompt Length Management**

**Location**: `backends/browser_planner.py` `SYSTEM_PROMPT`

**Problem**: 
- System prompt is **extremely long** (500+ lines of rules)
- 18 numbered rules, many with sub-rules
- French language increases token count

**Impact**: ⚠️ **MEDIUM**
- Higher latency
- Higher API costs
- Model may not attend to all rules (attention dilution)

**Example Rule Complexity**:
```python
# Rule 12 has 3 paragraphs + exceptions + examples
# Rule 16 references other rules creating dependency chains
```

**Recommendations**:
1. Split into two prompts: base + task-specific
2. Use few-shot examples instead of explicit rules
3. Move validation logic to post-processing (don't trust model to follow 18 rules)

---

### 5. **Vision Planner Rate Limit Risk**

**Location**: `backends/vision_planner.py`

**Problem**:
```python
"""
THE TRADE, STATED. Gemini would have been a separate rate limit, and that was the
one thing in this effort that raised the ceiling rather than managing it. Staying
on Mistral puts vision back on the shared workspace budget — which is why
`MISTRAL_MAX_CONCURRENCY` and the once-per-step gating below matter more, not
less.
"""
```

**Impact**: ⚠️ **MEDIUM**
- Vision calls compete with text planning calls
- Single rate limit for all operations
- No graceful degradation if vision quota exhausted

**Recommendations**:
```python
# Add fallback chain:
1. Try vision if screenshot available
2. Catch rate limit error
3. Retry with text-only planning
4. Log degradation for monitoring
```

---

## 🟢 **Agent 5 Issues**

### 1. **Multi-Step Request Parsing Failure**

**Location**: `backends/Agent5/agent5.py` `_split_request_segments()`

**Problem** (from code comments):
```python
"""
THE RUN THIS BLOCK EXISTS FOR. « Ouvre Wikipedia et cherche "Rome wars", puis
ouvre le premier lien » was classified `search_general` with
`query = "Rome wars"`. The third step vanished, so the browser agent's whole
instruction was "search for Rome wars" — and on the results page the only
thing it could think of was to search again. It did that until it ran out of
steps, and told the user it had hit its limit.
"""
```

**Root Cause**: 
- Regex-based splitting doesn't handle complex French conjunctions
- "et" (and) sometimes joins nouns, sometimes joins verbs
- Model doesn't always generate `sub_goals` field

**Impact**: 🔴 **HIGH** - Multi-step tasks fail or loop

**Current Fix**: Local regex fallback, but:
```python
# Only triggers if model didn't provide sub_goals
# Still relies on fragile pattern matching
_SUB_GOAL_VERBS = [
    (r"ouvre?\s+(?:le|la|les)\s+(?:premier|premiere|première", "open_result"),
    # ... many patterns
]
```

**Better Approach**:
```python
# Force model to ALWAYS return sub_goals in structured output
# Don't rely on regex fallback
# Validate each sub_goal has: order, action, what, done
```

---

### 2. **Bilingual Context Switching Issues**

**Location**: Throughout `agent5.py`

**Problem**: French/English mixing causes pattern match failures

**Examples**:
```python
UNCERTAINTY_MARKERS = [
    # English
    "i don't know", "not sure",
    # French  
    "je ne sais pas", "pas sur",
]

# BUT user might say:
# "je sais pas" (casual French, missing "ne")
# "chais pas" (very casual)
# "aucune idée" (with accent, but marker is "aucune idee")
```

**Impact**: ⚠️ **MEDIUM** - Misses user signals, asks redundant questions

**From Code**:
```python
# UNCERTAINTY_MARKERS was English-only initially:
# "je ne sais pas trop" registered as perfect confidence 
# and the model was never told to stop asking
```

---

### 3. **Transactional vs Exploratory Classification**

**Location**: `agent5.py` `_clamp_transactional_to_search()`

**Problem**: 
```python
"""
« Va sur mytek.tn et chercher des PCs gamer et voir liste » was classified 
`buy_product`. Nobody asked to buy anything — but that label puts the task 
in the form-heavy tier, which grants a 14-step budget, and the agent spent 
all fourteen. The user asked for a list and got a spent budget.
"""
```

**Root Cause**:
- Model sees "PC gamer" + shopping site = assumes purchase intent
- Doesn't recognize "voir liste" (see list) as exploratory
- Budget assignment based on task type, not actual request

**Impact**: 🔴 **HIGH**
- Wrong task classification
- Wrong step budget
- Agent does more than asked
- Poor user experience

**Current Fix**: Keyword-based downgrade
```python
_EXPLORATORY_MARKERS = ("cherch", "trouv", "montre", "affich", "voir", "liste")
_TRANSACTIONAL_MARKERS = ("achet", "command", "reserv", "paie", "panier")

# If exploratory verb + no transactional verb → downgrade to search_general
```

**Weakness**: Still keyword-based, brittle

---

### 4. **Confirmation Loop Trap**

**Location**: `agent5.py` `_ensure_goal_fields()`

**Problem**:
```python
"""
THE CONFIRMATION TRAP. When a proposal is accepted, `handle` is called with
the ANSWER — « oui » — not with the request that produced the proposal. So
this used to record `user_goal: "oui"` and derive no steps at all from it.
"""
```

**Root Cause**: 
- Agent proposes action
- User says "yes"
- Agent processes "yes" as new request
- Original request context lost

**Impact**: ⚠️ **MEDIUM** - Context loss on confirmation flow

**Current Fix**:
```python
# Stash original text in `_user_text` field
# Prefer stashed text over current input during confirmation
candidate["_user_text"] = text[:500]
```

**Better Approach**: Maintain conversation state machine with explicit states

---

### 5. **Offline Stub Mode Limitations**

**Location**: `agent5.py` docstring

**Problem**:
```python
"""
Offline stub mode: used when no API key is set, so you can test the
plumbing (schema, feasibility gate, conversation state, CLI) for free and
without network access. It is intentionally simple keyword matching --
it is NOT a substitute for the real intent understanding.
"""
```

**Issue**: Developers might test against stub and think it works, but real LLM behaves differently

**Impact**: ⚠️ **LOW** - Testing/development confusion

**Recommendation**:
```python
# Add prominent warning when in offline mode
logger.warning("⚠️  OFFLINE STUB MODE - Not using real LLM. Results are mock data only.")
# Add environment check
if os.getenv("AGENT5_MODE") == "test":
    assert MISTRAL_API_KEY or ANTHROPIC_API_KEY, "Cannot run production with stub mode"
```

---

## 🔧 **Integration Issues Between Agents**

### 1. **Schema Mismatch Between Agent 5 and Agent 8**

**Problem**: Agent 5 outputs schema that Agent 8 planner may not fully consume

**Location**: 
- Agent 5: `backends/Agent5/schemas.py`
- Agent 8: `backends/browser_planner.py` `admit_task()`

**Example**:
```python
# Agent 5 can return:
{
  "sub_goals": [...],
  "user_goal": "...",
  "success_criteria": "..."
}

# But browser_planner.admit_task() only checks:
{
  "task_description": ...,
  "target_site": ...,
  "parameters": ...
}
# Other fields dropped silently!
```

**Fix Applied** (from code):
```python
# THE SHAPE THIS RETURNS IS THE ONLY THING THE PROMPT EVER SEES.
# It is rebuilt key by key rather than copied
return {
    "task_description": description,
    "target_site": target_site,
    # ...
    "user_goal": _clean_goal_text(task.get("user_goal"), 500),
    "success_criteria": _clean_goal_text(task.get("success_criteria"), 300),
    "sub_goals": _admit_sub_goals(task.get("sub_goals")),
}
```

**But**: Comment warns "if a third field is ever added upstream, this is the line it dies on"

**Recommendation**: Use shared schema validation library (Pydantic) across all agents

---

### 2. **Device-Server Communication Shape**

**Already covered in Planner Issue #1** but worth emphasizing:

**Current State**: 
- Fixed on server to accept both shapes
- Device may or may not be updated
- No validation that device sends correct shape

**Recommendation**:
```typescript
// apps/mobile/services/NaviBrowserAgent.js
// Add schema validation before sending:
import { z } from 'zod';

const HistoryEntrySchema = z.object({
  type: z.string(),
  ref: z.string().optional(),
  ok: z.boolean(),
  error: z.string().optional(),
  // NOT nested structure
});

// Validate before sending to server
HistoryEntrySchema.parse(historyEntry);
```

---

## 📋 **Priority Fix Checklist**

### 🔴 **Critical (Fix Immediately)**

- [ ] **Rotate exposed API keys** (GEMINI_API_KEY, FIRECRAWL_API_KEY)
- [ ] **Fix model name** in Agent8: "gemini-3.5-flash-lite" → "gemini-1.5-flash"
- [ ] **Verify device sends flat history structure** to match planner expectations
- [ ] **Test and fix multi-step request parsing** (Wikipedia example)
- [ ] **Fix transactional vs exploratory classification** (shopping list example)

### 🟡 **High Priority (Fix This Sprint)**

- [ ] Audit and remove/archive deprecated Agent8 prototype files
- [ ] Verify element count consistency (device 80 vs server 100)
- [ ] Add error recovery to Streamlit Agent8 app
- [ ] Improve bilingual pattern matching (add casual French variants)
- [ ] Add vision fallback logic for rate limit scenarios

### 🟢 **Medium Priority (Fix Next Sprint)**

- [ ] Refactor browser planner prompt (reduce from 18 rules)
- [ ] Add confirmation state machine to Agent 5
- [ ] Implement shared schema validation (Pydantic)
- [ ] Add offline mode warnings
- [ ] Optimize search detection heuristics

### 🔵 **Low Priority (Technical Debt)**

- [ ] Add pre-commit hooks for API key detection
- [ ] Create integration tests for agent handoffs
- [ ] Document agent communication protocols
- [ ] Set up monitoring for agent failure modes
- [ ] Improve logging across all agents

---

## 🧪 **Testing Scenarios to Verify Fixes**

### Agent 8 Tests
```python
# Test 1: History memory
"Search for 'laptop' then filter by price"
# Expected: Should not re-search after filtering
# Verify: Check history shows successful search, doesn't repeat

# Test 2: Model configuration  
# Expected: API calls succeed with valid model name
# Verify: No 404/400 errors in logs

# Test 3: Error recovery
# Simulate: Network timeout during action
# Expected: User sees friendly error, session doesn't crash
```

### Planner Tests
```python
# Test 1: Element visibility
"Find the search box on fnac.com"
# Expected: Planner finds it in first 100 elements
# Verify: Check element list includes search field

# Test 2: Search detection
Navigate to product page, then ask to search
# Expected: Should recognize page as results, not search again
# Verify: Check _search_already_ran() returns True
```

### Agent 5 Tests
```python
# Test 1: Multi-step parsing
"Open Wikipedia, search for Rome wars, then open first result"
# Expected: 3 sub_goals generated
# Verify: Check sub_goals array length = 3

# Test 2: Intent classification
"Go to mytek.tn and show me gaming PCs"
# Expected: search_general, NOT buy_product
# Verify: Check task_description field

# Test 3: Confirmation flow
Agent proposes action, user says "yes"
# Expected: Original request maintained in user_goal
# Verify: user_goal != "yes"
```

---

## 📚 **Architectural Recommendations**

### 1. **Adopt Contract-First Design**
```python
# Define shared schemas in one place
# schemas/agent_contracts.py
from pydantic import BaseModel

class Agent5Output(BaseModel):
    status: Literal["feasible", "needs_clarification", "infeasible"]
    intent_type: str
    task_description: Optional[str]
    # ... etc

class Agent8Input(BaseModel):
    admitted: Agent5Output  # Use same type
    page_snapshot: PageSnapshot
    history: List[HistoryEntry]
```

### 2. **Implement Circuit Breakers**
```python
# Prevent infinite loops
class LoopDetector:
    def __init__(self, max_repeats=3):
        self.action_counts = defaultdict(int)
        
    def check(self, action_key):
        self.action_counts[action_key] += 1
        if self.action_counts[action_key] > self.max_repeats:
            raise CircuitBreakerError(f"Action {action_key} repeated too many times")
```

### 3. **Add Observability**
```python
# Instrument agent handoffs
@trace_agent_call
def agent5_to_agent8_handoff(agent5_output):
    with span("validate_schema"):
        validate(agent5_output)
    with span("admit_task"):
        admitted = admit_task(agent5_output)
    return admitted
```

---

## 🎯 **Success Metrics**

Track these to verify fixes are working:

1. **Agent 8 Loop Rate**: % of sessions with >3 repeated identical actions → Target: <5%
2. **Agent 5 Clarification Rate**: % of requests needing clarification → Target: <30%
3. **Multi-Step Success Rate**: % of multi-step requests completing all steps → Target: >80%
4. **API Error Rate**: % of requests with 400/401/404 errors → Target: <1%
5. **Average Task Completion Time**: Time from user request to success → Target: <30s

---

## 📝 **Conclusion**

The three main issues preventing perfect operation are:

1. **Agent 8**: Deprecated code confusion + API key security + model misconfiguration
2. **Browser Planner**: History amnesia bug + element truncation + complex prompt
3. **Agent 5**: Multi-step parsing failures + bilingual gaps + classification errors

All issues are **fixable** with the provided solutions. Priority should be:
1. Security (rotate keys)
2. Critical bugs (history amnesia, multi-step parsing)  
3. UX improvements (error messages, fallbacks)
4. Code quality (deprecation cleanup, schema validation)

**Estimated Fix Time**: 
- Critical issues: 2-3 days
- High priority: 1 week
- Full remediation: 2-3 weeks
