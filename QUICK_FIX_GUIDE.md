# Quick Fix Guide - Agent Issues

## 🚨 **DO THESE FIRST** (Critical Security & Functionality)

### 1. Rotate Exposed API Keys (5 minutes)
```bash
# Files affected:
# - backends/Agent8/app.py
# - backends/Agent8/navi.py

# Action:
1. Go to Gemini API Console → Rotate GEMINI_API_KEY
2. Go to Firecrawl Dashboard → Rotate FIRECRAWL_API_KEY  
3. Update .env files
4. Update CI/CD secrets
5. Add to .gitignore: *_API_KEY*
```

### 2. Fix Invalid Model Name (2 minutes)
```python
# File: backends/Agent8/app.py line 21
# Change:
gemini_model: str = "gemini-3.5-flash-lite"  # ❌ DOESN'T EXIST

# To:
gemini_model: str = "gemini-1.5-flash"  # ✅ VALID MODEL
```

### 3. Verify Device History Format (15 minutes)
```javascript
// File: apps/mobile/services/NaviBrowserAgent.js
// Ensure sending FLAT structure:

// ❌ WRONG (causes planner amnesia):
{
  action: { type: "click", ref: "5" },
  result: { ok: true, error: null }
}

// ✅ CORRECT:
{
  type: "click",
  ref: "5", 
  ok: true,
  error: null
}
```

---

## ⚡ **Quick Wins** (High Impact, Low Effort)

### 4. Add Error Handling to Streamlit App (10 minutes)
```python
# File: backends/Agent8/app.py line 142
# Wrap in try-catch:

try:
    result = run_async(browser_agent.execute(prompt))
    response = f"✅ **Résultat :**\n{result}" if result else "❌ Action terminée sans résultat."
except Exception as e:
    logger.error(f"Agent execution failed: {e}")
    response = f"❌ Une erreur s'est produite. Veuillez réessayer."
```

### 5. Add Casual French Variants (10 minutes)
```python
# File: backends/Agent5/agent5.py
# Add to UNCERTAINTY_MARKERS:

UNCERTAINTY_MARKERS = [
    # ... existing ...
    # Add casual variants:
    "chais pas", "sais pas", "j'sais pas",  # Very casual French
    "jsp",  # Text speak
    "aucune idee",  # Already unaccented - good!
]
```

### 6. Fix Element Count Mismatch (5 minutes)
```python
# File: backends/browser_planner.py line 47
# Verify value matches device cap:

MAX_ELEMENTS_IN_PROMPT = 100  # Should be >= device's MAX_ELEMENTS_TO_SEND

# Then check: apps/mobile/snapshotCap.js
# Ensure it's set to 80 or 100, not conflicting
```

---

## 🎯 **The Big Three Bugs**

### Bug #1: History Amnesia (Planner)
**Symptom**: Agent repeats same action 14+ times
**Root Cause**: Device sends nested structure, server expects flat
**Status**: ✅ Fixed on server (accepts both), ⚠️ verify device updated

### Bug #2: Multi-Step Parsing Failure (Agent 5)
**Symptom**: "Open Wikipedia, search X, click first result" → only does 2 steps
**Root Cause**: Model doesn't generate sub_goals, regex fallback misses steps
**Fix Needed**: Force model to ALWAYS return sub_goals array

```python
# File: backends/Agent5/agent5.py
# In system prompt, make sub_goals REQUIRED field:
"For multi-step requests, you MUST populate sub_goals array with each action."
```

### Bug #3: Wrong Task Classification (Agent 5)
**Symptom**: "Show me laptop list" → classified as "buy_product", wastes budget
**Root Cause**: Model sees product + shopping site = assumes purchase
**Fix**: Already implemented via `_clamp_transactional_to_search()`, verify it's working

---

## 🧹 **Cleanup Tasks** (Prevent Future Issues)

### Clean Up Deprecated Files (30 minutes)
```bash
cd backends/Agent8
mkdir archive
move app.py archive/
move navi.py archive/
move gemini.py archive/
move nvidia.py archive/
move test.py archive/
move interactive.py archive/
move last.py archive/

# Update DEPRECATED.md to point to archive/
```

### Add Schema Validation (1 hour)
```python
# Create: backends/schemas/shared.py
from pydantic import BaseModel

class HistoryEntry(BaseModel):
    """Enforced shape for device→server history"""
    type: str
    ref: Optional[str] = None
    ok: bool
    error: Optional[str] = None
    # ... etc

# Use in both device and server code
```

---

## 📊 **Test These Scenarios After Fixes**

```python
# Test 1: Verify history memory works
"Search for 'laptop', then filter by price under $1000"
# ✅ Should NOT re-search after filtering
# ❌ Before fix: Would search again and again

# Test 2: Multi-step requests
"Go to Wikipedia, search 'Python programming', open first result"
# ✅ Should complete all 3 steps
# ❌ Before fix: Would stop after search

# Test 3: Classification accuracy  
"Show me gaming laptops on Amazon"
# ✅ Should classify as: search_general or browse_product
# ❌ Before fix: Classified as buy_product, wasted steps

# Test 4: API calls succeed
(Monitor logs during any Agent8 operation)
# ✅ No 404/400 errors
# ❌ Before fix: "gemini-3.5-flash-lite not found"
```

---

## 🔍 **Quick Diagnostic Commands**

```bash
# Check which model is configured
grep -r "gemini_model" backends/Agent8/

# Check for exposed keys
grep -r "API_KEY.*=" backends/ --include="*.py"

# Find all agent test files
find backends/tests -name "*agent*"

# Check element count settings
grep -r "MAX_ELEMENTS" backends/ apps/mobile/

# Verify history shape in logs
# Look for: "normalized N of N history entries" 
# If N < N, shapes don't match
```

---

## 📞 **Still Broken? Check This**

| Symptom | Likely Cause | Quick Fix |
|---------|--------------|-----------|
| Agent repeats same action | History format mismatch | Check device sends flat structure |
| "Model not found" error | Invalid model name | Use "gemini-1.5-flash" |
| Streamlit crashes | No error handling | Add try-catch around agent.execute() |
| Multi-step requests fail | sub_goals not generated | Check Agent5 prompt forces sub_goals |
| Over-commits to purchase | Wrong classification | Verify _clamp_transactional_to_search() |
| "Element not found" | Truncated element list | Check MAX_ELEMENTS_IN_PROMPT >= device cap |
| Rate limit errors | Vision overload | Add fallback to text-only planning |

---

## ✅ **Success Checklist**

After applying fixes, verify:

- [ ] No API key errors in logs
- [ ] Gemini API calls succeed (no 404)
- [ ] History shows as "normalized N of N" (not "N of M where M > N")
- [ ] Multi-step requests complete all steps
- [ ] Shopping browse requests don't trigger buy_product classification
- [ ] Agent doesn't repeat same action >2 times
- [ ] Streamlit app shows user-friendly errors on failure
- [ ] Element counts match between device and server

---

## 📚 **For Full Details**

See `AGENT_ISSUES_ANALYSIS.md` for:
- Complete problem descriptions
- Code examples
- Architectural recommendations
- Long-term fixes
- Success metrics
