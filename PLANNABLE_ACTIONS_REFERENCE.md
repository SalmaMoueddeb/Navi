# PLANNABLE_ACTIONS Reference

## Current Action Types (browser_planner.py)

The `PLANNABLE_ACTIONS` set defines all action types that Agent 8 (the browser planner) can suggest and execute.

```python
PLANNABLE_ACTIONS = {
    "click",      # Click an element by ref
    "type",       # Type text into an input field
    "select",     # Select an option from a dropdown
    "scroll",     # Scroll the page (up/down)
    "scrollTo",   # Scroll to a specific element
    "openAndPick",# Open menu and pick option (combined action)
    "submit",     # Submit a form (press Enter)
    "navigate",   # Navigate to a URL
    "wait",       # Wait for page changes
    "ask",        # Ask user for help
    "done",       # Task complete
}
```

## Action Descriptions

### Manipulation Actions

| Action | Purpose | Parameters | Example |
|--------|---------|------------|---------|
| `click` | Click an interactive element | `ref` (required), `why` | Click button ref "14" |
| `type` | Type text into input field | `ref`, `text`, `why` | Type "aspirateur" in search box |
| `select` | Choose dropdown option | `ref`, `value`, `why` | Select "Prix croissant" |
| `submit` | Submit form (Enter key) | `ref`, `why` | Submit search form |
| `openAndPick` | Open menu + select option | `ref`, `value`, `why` | Open "Trier" and pick "Prix croissant" |

### Navigation Actions

| Action | Purpose | Parameters | Example |
|--------|---------|------------|---------|
| `navigate` | Go to URL | `url`, `why` | Navigate to search results page |
| `scroll` | Scroll page | `direction` (up/down), `amount` | Scroll down to see more |
| `scrollTo` | Scroll to element | `ref`, `why` | Scroll to "Load More" button |

### Flow Control Actions

| Action | Purpose | Parameters | Example |
|--------|---------|------------|---------|
| `wait` | Wait for page to settle | `why`, `duration` (optional) | Wait for results to load |
| `ask` | Request user help | `question`, `why` | "Où est le bouton de tri?" |
| `done` | Mark task complete | `why` | Task completed successfully |

## How Actions Are Validated

```python
def sanitize_plan_response(action: dict[str, Any], ...) -> dict[str, Any]:
    """
    Validates and cleans planner response.
    """
    action_type = action.get("type")
    
    # Step 1: Check if action type is recognized
    if action_type not in PLANNABLE_ACTIONS:
        return {
            "type": "ask",
            "question": "Je ne sais pas comment continuer sur cette page. Que faut-il faire ?",
            "why": f"action non reconnue: {action_type!r}",
        }
    
    # Step 2: Validate parameters based on type
    # (click needs ref, type needs text, etc.)
    
    # Step 3: Return sanitized action
```

## Common Issues

### ❌ Issue: "action non reconnue"

**Cause**: Planner suggested an action type not in `PLANNABLE_ACTIONS`

**Examples of INVALID actions**:
- `"hover"` (not supported)
- `"drag"` (not supported)
- `"rightClick"` (not supported)
- `"pressKey"` (use `submit` instead)

**Solution**: Planner will automatically fall back to `"ask"` action

### ❌ Issue: Action suggested but not executed

**Cause**: Action is in `PLANNABLE_ACTIONS` but execution failed

**Common reasons**:
- Element ref not found (stale ref)
- Element covered by another element
- Element disabled or not clickable
- Network/page timeout

**Solution**: Recovery strategy triggers, may use vision or ask user

## Integration with Shopping Heuristic

The shopping heuristic can suggest actions **before** the planner runs:

```javascript
// In shoppingHeuristics.js
function suggestShoppingAction(...) {
  return {
    type: 'click',      // ← Must be in PLANNABLE_ACTIONS
    ref: String(ref),
    why: 'Reason',
    confidence: 0.85,
    source: 'shopping_heuristic',  // ← Marks as heuristic
  };
}
```

**Key constraint**: Heuristic actions must also use types from `PLANNABLE_ACTIONS`

**Current heuristic usage**:
- ✅ `navigate` - Jump to search results URL
- ✅ `type` - Fill search box
- ✅ `submit` - Submit search form  
- ✅ `click` - Click buttons (sort, filter, search submit)

## Why This Set Is Complete

### All Core Web Actions Covered:
- ✅ Click elements
- ✅ Type text
- ✅ Select from dropdowns
- ✅ Submit forms
- ✅ Navigate to URLs
- ✅ Scroll

### Flow Control Included:
- ✅ Wait for changes
- ✅ Ask for help
- ✅ Mark task done

### Not Included (By Design):
- ❌ Hover (not reliable on mobile)
- ❌ Drag/drop (not needed for search/shop)
- ❌ Right-click (desktop-specific)
- ❌ Multiple selections (rare in target use cases)

## Conclusion

**The `PLANNABLE_ACTIONS` set is complete and does not need additions.**

The Fnac.com sort loop issue was **not** caused by missing actions in `PLANNABLE_ACTIONS`. It was caused by:
1. Heuristic suggesting `click` on menu button (valid action ✅)
2. Detection logic failing to see menu was already open ❌
3. Same `click` action suggested again → loop ❌

**Fix applied**: Improved detection in `shoppingHeuristics.js`, not changes to `PLANNABLE_ACTIONS`.

---

**File**: `backends/browser_planner.py`  
**Lines**: 49-60  
**Status**: ✅ Complete, no changes needed  
**Related**: `FNAC_SORT_LOOP_FIX_COMPLETE.md`
