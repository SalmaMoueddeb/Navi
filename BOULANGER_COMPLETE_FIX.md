# Boulanger Complete Fix Plan

## 🐛 The Complete Problem

### Boulanger Sort Flow (3 Steps):
1. **Click "Filtrer" button** → Opens filter panel
2. **Click "Trier par" dropdown** → Opens sort options menu
3. **Click "Prix croissant" option** → Applies sort

### What's Happening Now (FAILING):
```
Step 1: Navigate ✅ 
  → URL: boulanger.com/resultats?tr=aspirateur

Step 2: Heuristic clicks "Filtrer" (ref 13) ⚠️
  → effect: "no_effect" (panel opening not detected)
  → Marked as recovery

Step 3: Heuristic tries to click "Prix croissant" (ref 15) ❌
  → error: "covered" (option is hidden, dropdown not open)
  → Keeps retrying same ref → LOOP DETECTED
```

### Why It Fails:
1. **Missing Middle Step**: Heuristic jumps from "Filtrer" → "Prix croissant", skipping "Trier par" dropdown
2. **"covered" error**: Can't click option that's inside a closed dropdown
3. **Loop detection**: Keeps retrying ref 15 which is always covered

---

## ✅ The Complete Solution

### Fix 1: Add "Trier par" Dropdown Detection
The heuristic needs to recognize when it's IN the filter panel and needs to open "Trier par" dropdown.

### Fix 2: Sequence the Actions Properly
```
State 1: On results page, sort needed
  → Action: Click "Filtrer" button

State 2: Filter panel open, "Trier par" visible but closed
  → Action: Click "Trier par" dropdown

State 3: Sort options visible
  → Action: Click "Prix croissant" option

State 4: Option selected
  → Action: Close panel or wait for auto-apply
```

### Fix 3: Handle "covered" Error
When ref is covered, don't retry immediately. Check if there's a blocking element (dropdown/panel) that needs to be opened first.

---

## 🔧 Implementation

### Code Changes Needed

**File**: `apps/mobile/services/calculations/shoppingHeuristics.js`

#### Change 1: Improve Sort Control Detection

The current `findPriceSortControl()` should:
1. First check if options are directly visible (already handled ✅)
2. If not, check if "Trier par" dropdown exists but is closed
3. Return the dropdown itself, not the hidden option

```javascript
// CURRENT BEHAVIOR (WRONG):
// Returns ref 15 (Prix croissant option) even when it's hidden

// NEEDED BEHAVIOR:
// Returns ref for "Trier par" dropdown when options are hidden
```

#### Change 2: Add State Detection

Add function to detect current filter panel state:

```javascript
/**
 * Detect if we're inside a filter panel that needs expanding.
 * 
 * Boulanger pattern:
 * - Filter panel is open (has "Filtrer" heading or "Famille de produits")
 * - "Trier par" dropdown exists but isn't expanded
 * - Sort options are not visible
 */
function isInFilterPanelNeedsExpanding(elements, sortDirection) {
  // Check if filter panel is open
  const hasFilterPanel = elements.some((el) => {
    const text = normalizeIdentifier(elementText(el));
    return text && (/\bfamille\s+de\s+produits\b/i.test(text) || 
                    /\bfiltrer\b.*\bpar\b/i.test(text));
  });
  
  if (!hasFilterPanel) return null;
  
  // Check if "Trier par" dropdown exists
  const trierParDropdown = elements.find((el) => {
    const text = normalizeIdentifier(elementText(el));
    return text && /\btrier\s+par\b/i.test(text) && 
           (el.tag === 'button' || el.role === 'button' || el.tag === 'div');
  });
  
  if (!trierParDropdown) return null;
  
  // Check if sort options are NOT visible
  const hasSortOptions = elements.some((el) => {
    const text = normalizeIdentifier(elementText(el));
    if (!text) return false;
    const re = sortDirection === 'desc' ? SORT_LABEL_RE.desc : SORT_LABEL_RE.asc;
    return re.test(text) && (el.role === 'option' || el.role === 'menuitem');
  });
  
  // If dropdown exists but options not visible, we need to expand
  if (!hasSortOptions) {
    return trierParDropdown;
  }
  
  return null;
}
```

#### Change 3: Update suggestShoppingAction Logic

```javascript
// AFTER checking for direct sort controls and visible options...

// NEW SECTION: Handle filter panel dropdown expansion
if (sortDirection && onResults) {
  // Check if we're in filter panel with closed dropdown
  const needsExpanding = isInFilterPanelNeedsExpanding(elements, sortDirection);
  if (needsExpanding) {
    return {
      type: 'click',
      ref: String(needsExpanding.ref),
      why: 'Ouvrir le menu "Trier par"',
      confidence: 0.85,
      source: 'shopping_heuristic',
    };
  }
}
```

#### Change 4: Improve findPriceSortControl

Make it NOT return hidden/covered options:

```javascript
function findPriceSortControl(elements, direction = 'asc') {
  const list = Array.isArray(elements) ? elements : [];
  const want = direction === 'desc' ? 'desc' : 'asc';
  const other = want === 'desc' ? 'asc' : 'desc';
  let best = null;
  let bestScore = 0;

  for (const el of list) {
    if (!el || el.disabled) continue;
    if (isProductLink(el)) continue;
    
    // SKIP elements that are not visible/accessible
    // Options inside closed dropdowns typically have specific roles
    if (el.role === 'option' || el.role === 'menuitem') {
      // Only accept if explicitly marked as visible or in viewport
      if (el.inViewport === false) continue;
      // Skip if hidden attribute is set
      if (el.hidden === true) continue;
    }

    const text = normalizeIdentifier(elementText(el));
    if (!text) continue;

    const tag = String(el.tag || '').toLowerCase();
    const type = String(el.type || '').toLowerCase();
    if (tag === 'input' && (type === 'number' || type === 'range' || type === 'text')) {
      continue;
    }

    let score = 0;
    if (SORT_LABEL_RE[want].test(text)) score += 5;
    if (SORT_LABEL_RE[other].test(text)) score -= 4;
    if (/\btri/.test(text) || /\bsort/.test(text)) score += 1;
    if (tag === 'select') score += 2;
    else if (tag === 'button' || el.role === 'option' || el.role === 'menuitem') score += 1;

    if (score > bestScore) {
      bestScore = score;
      best = el;
    }
  }

  return bestScore >= 5 ? best : null;
}
```

---

## 🎯 Expected New Flow

### With All Fixes Applied:

```
User: "cherche aspirateur sur boulanger et trie par prix"

Step 0: Navigate
  Heuristic: Use search URL template
  Action: navigate → boulanger.com/resultats?tr=aspirateur
  Result: ✅ On results page

Step 1: Open filter panel
  Heuristic detects:
    - onResults = true
    - sortDirection = 'asc'
    - findPriceSortControl() = null (options not visible)
    - hasVisibleSortOptions = false
    - hasSortMenu = false (main page, dropdown not visible)
    - findFilterButton() = ref 13 ("Filtrer")
  Action: click ref 13 ("Filtrer")
  Result: ✅ Filter panel opens

Step 2: Expand "Trier par" dropdown
  Heuristic detects:
    - onResults = true
    - sortDirection = 'asc'
    - isInFilterPanelNeedsExpanding() = ref 14 ("Trier par")
  Action: click ref 14 ("Trier par" dropdown)
  Result: ✅ Sort options become visible

Step 3: Click sort option
  Heuristic detects:
    - onResults = true
    - sortDirection = 'asc'
    - findPriceSortControl() = ref 15 ("Prix croissant")
      → Now visible and clickable
  Action: click ref 15 ("Prix croissant")
  Result: ✅ Sort applied, results re-order

Step 4: Done (or close panel)
  Heuristic returns null (task complete)
  Planner can optionally close panel or continue
  Result: ✅ Task complete
```

---

## 🧪 Test Cases

### Test 1: Direct Sort (No Filter Panel)
```
Given: Site with direct sort dropdown (like Fnac)
When: Sort requested
Then: Should click sort option directly ✅
  (Existing behavior preserved)
```

### Test 2: Filter Panel + Closed Dropdown
```
Given: Boulanger results page
  And: "Filtrer" button visible
  And: "Trier par" inside panel but closed
When: Sort requested
Then: 
  Step 1: Click "Filtrer" ✅
  Step 2: Click "Trier par" ✅
  Step 3: Click "Prix croissant" ✅
```

### Test 3: Filter Panel Already Open
```
Given: Filter panel already open (from previous action)
  And: "Trier par" dropdown visible but closed
When: Sort requested
Then: 
  Step 1: Skip "Filtrer" (already open) ✅
  Step 2: Click "Trier par" ✅
  Step 3: Click "Prix croissant" ✅
```

### Test 4: Dropdown Already Expanded
```
Given: Filter panel open
  And: "Trier par" dropdown expanded
  And: Sort options visible
When: Sort requested
Then:
  Step 1: Click "Prix croissant" directly ✅
  (Skips unnecessary clicks)
```

---

## 🔍 Debugging the "covered" Error

### Why ref 15 Returns "covered":

The device-side executor (`performActionJs`) checks if element is covered:

```javascript
// In naviAgentScripts.js or similar
function isElementCovered(element) {
  const rect = element.getBoundingClientRect();
  const centerX = rect.left + rect.width / 2;
  const centerY = rect.top + rect.height / 2;
  
  const topElement = document.elementFromPoint(centerX, centerY);
  
  return topElement !== element && !element.contains(topElement);
}
```

**In this case**:
- ref 15 is "Prix croissant" option
- It's inside a CLOSED dropdown
- The dropdown container is on top of it
- Click lands on dropdown container, not the option
- Returns: `covered: true`

### Solution:
Don't try to click hidden options. Click the dropdown container first.

---

## 📊 Metrics to Track

After implementing:

```javascript
// Monitor these events:
1. shopping_heuristic with why="Ouvrir le menu Trier par"
   → Should appear on Boulanger after opening filter panel

2. act { error: "covered" } on ref matching sort options
   → Should decrease to near 0%

3. loop_detected on boulanger.com
   → Should decrease significantly

4. Session success on search_general + sort tasks
   → Should increase to >80%
```

---

## 🚀 Implementation Priority

### Phase 1: Critical Fix (Do First)
- ✅ Add `isInFilterPanelNeedsExpanding()` function
- ✅ Update `suggestShoppingAction()` to use it
- ✅ Deploy and test

### Phase 2: Robustness (Do Second)
- ✅ Improve `findPriceSortControl()` to skip hidden elements
- ✅ Add better detection of panel state
- ✅ Handle edge cases (panel already open, etc.)

### Phase 3: Generalization (Do Later)
- 🔲 Apply same pattern to other filter-panel sites
- 🔲 Create reusable "nested menu" detection
- 🔲 Add learning from failures

---

## 🎓 Key Insight

**The Problem**: Thinking of sort as a 1-step or 2-step action

**The Reality**: Boulanger sort is a **3-step nested action**:
1. Container level: Filter panel
2. Menu level: "Trier par" dropdown  
3. Option level: "Prix croissant"

**The Solution**: State machine approach:
- Detect which level we're at
- Take the next action in sequence
- Don't skip levels
- Don't retry covered elements without opening their container

---

## 📁 Files to Modify

1. **apps/mobile/services/calculations/shoppingHeuristics.js**
   - Add `isInFilterPanelNeedsExpanding()`
   - Update `suggestShoppingAction()` flow
   - Improve `findPriceSortControl()` visibility checks

2. **(Optional)** **apps/mobile/services/calculations/actionEvaluation.js**
   - Could add special handling for "covered" errors
   - Suggest opening container instead of retrying

3. **(Documentation)** **Update FIX_BOULANGER_SORT.md**
   - Add this 3-step flow explanation
   - Update test cases

---

**Status**: 🔴 **Needs Implementation**
**Impact**: 🔴 **HIGH** - Blocking Boulanger sort completely
**Complexity**: 🟡 **MEDIUM** - Well-defined problem, clear solution
**Estimated Time**: 2-3 hours
