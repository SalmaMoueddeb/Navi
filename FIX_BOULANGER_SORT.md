# Fix: Boulanger.com Sort Detection

## 🐛 Problem Description

**Symptoms** (from logs):
- Agent navigates to Boulanger search results ✅
- Planner says: "Je ne vois pas de bouton pour trier par prix croissant"
- Agent asks user for help: "Pouvez-vous m'indiquer où il se trouve?"
- User can see the sort is hidden behind "Filtrer" button
- Agent loops asking same question

**Root Cause**:
Boulanger.com uses a **two-step filter panel pattern**:
1. Click "Filtrer" button to open filter panel
2. Inside panel: "Trier par" dropdown contains sort options

The agent couldn't find the sort control because:
- Shopping heuristic didn't detect Boulanger search URLs
- Heuristic didn't recognize the "Filtrer" button pattern
- Direct sort options not visible until panel is opened

---

## 📊 Log Analysis

```
Step 1: Navigate to Boulanger search ✅
  url: https://www.boulanger.com/resultats?tr=aspirateur
  
Step 2: Planner asks for help ❌
  type: "ask"
  why: "Je ne vois pas de bouton pour trier par prix croissant"
  
  Planner sees: 100 elements
  Shopping heuristic: heuristicAttempts=0 (didn't run!)
  
  Problem: No recognition of:
    - Boulanger results URL pattern
    - "Filtrer" button as gateway to sort
    
Step 3: User says "continuer"
  Same ask action repeated
  Loop detected → Manual intervention required
```

---

## 📸 UI Structure (from screenshots)

### Main Results Page:
```
Header: "842 résultats pour 'aspirateur'"
Button: "☰ Filtrer" ← NEED TO CLICK THIS FIRST
Products: Listed below
```

### Filter Panel (after clicking Filtrer):
```
Close: ✕
Title: "Filtrer"
Section 1: "Trier par" ▼ ← THEN CLICK THIS
  Options: (hidden until dropdown clicked)
    - Pertinence
    - Prix croissant ← GOAL
    - Prix décroissant
    - Meilleures ventes
    
Section 2: "Famille de produits" ▲
  Checkboxes: Various vacuum types
```

---

## ✅ The Fixes

### Fix 1: Add Boulanger Search URL Detection

**File**: `apps/mobile/services/calculations/shoppingHeuristics.js`

**Before**:
```javascript
const SEARCH_URL_TEMPLATES = {
  'fnac.com': 'https://www.fnac.com/SearchResult/ResultList.aspx?Search={query}',
};

const RESULTS_URL_RE =
  /[?&](q|query|search|s|k|text|recherche|search_query)=|\/search\/result|.../i;
```

**After**:
```javascript
const SEARCH_URL_TEMPLATES = {
  'fnac.com': 'https://www.fnac.com/SearchResult/ResultList.aspx?Search={query}',
  'boulanger.com': 'https://www.boulanger.com/resultats?tr={query}',  // ← ADDED
};

const RESULTS_URL_RE =
  /[?&](q|query|search|s|k|text|recherche|search_query|tr)=|\/search\/result|\/resultats|.../i;
  //                                                   ^^  ← ADDED tr param
  //                                                            ^^^^^^^^^^^ ADDED /resultats path
```

**Impact**: Now recognizes Boulanger URLs as search results pages

---

### Fix 2: Add Filter Button Detection

**Added Function**:
```javascript
/** Filter button that opens a panel containing sort options (Boulanger pattern). */
const FILTER_BUTTON_RE = /\b(filtr(er|e)?|filter|affiner)\b/;

function findFilterButton(elements = []) {
  const list = Array.isArray(elements) ? elements : [];
  let best = null;
  let bestScore = 0;
  for (const el of list) {
    if (!el || el.disabled) continue;
    if (isProductLink(el)) continue;
    const text = normalizeIdentifier(elementText(el));
    if (!text) continue;
    let score = 0;
    if (FILTER_BUTTON_RE.test(text)) score += 5;
    const tag = String(el.tag || '').toLowerCase();
    if (tag === 'button' || el.role === 'button') score += 1;
    if (el.inViewport !== false) score += 1;
    if (score > bestScore) {
      bestScore = score;
      best = el;
    }
  }
  return bestScore >= 5 ? best : null;
}
```

**Impact**: Can now identify "Filtrer" button

---

### Fix 3: Add Filter Panel Opening Logic

**Added to `suggestShoppingAction`**:
```javascript
// After checking for direct sort controls and visible sort options...

// Check if sort menu ("Trier par") exists but needs opening
const hasSortMenu = elements.some((el) => {
  if (!el) return false;
  const text = normalizeIdentifier(elementText(el));
  return text && SORT_MENU_RE.test(text);
});

// BOULANGER PATTERN: Filter button opens a panel with sort controls.
// When we need to sort but don't see sort controls OR the sort menu,
// look for a "Filtrer" button that likely contains the sort panel.
if (!hasVisibleSortOptions && !hasSortMenu) {
  const filterButton = findFilterButton(elements);
  if (filterButton) {
    return {
      type: 'click',
      ref: String(filterButton.ref),
      why: 'Ouvrir le panneau de filtres (contient le tri)',
      confidence: 0.82,
      source: 'shopping_heuristic',
    };
  }
}
```

**Impact**: Heuristic now suggests clicking "Filtrer" when sort not directly visible

---

## 🎯 Expected Flow After Fix

### Scenario: "Trouve des aspirateurs et trie par prix"

**Step 1**: Navigate to search
```
Heuristic: detect search_general + query="aspirateur" + sort intent
Action: navigate to https://www.boulanger.com/resultats?tr=aspirateur
Result: ✅ Search results page loaded
```

**Step 2**: Open filter panel
```
Heuristic: detect sort direction + on results page
  - findPriceSortControl() → null (not visible yet)
  - hasVisibleSortOptions → false
  - hasSortMenu → false (not visible on main page)
  - findFilterButton() → finds "Filtrer" button
Action: click "Filtrer" button
Result: ✅ Filter panel opens
```

**Step 3**: Find sort in panel
```
Heuristic: detect sort direction + on results page
  - Now sees "Trier par" element in snapshot
  - findSortMenuControl() → finds "Trier par" dropdown
Action: click "Trier par" dropdown
Result: ✅ Sort options become visible
```

**Step 4**: Select sort option
```
Heuristic: detect sort direction + on results page
  - hasVisibleSortOptions → true (dropdown is open)
  - Returns null (let planner choose specific option)
Planner: sees "Prix croissant" in elements
Action: click "Prix croissant" option
Result: ✅ Results sorted by price ascending
```

---

## 🧪 Testing Checklist

### Test 1: Boulanger URL Recognition
```
Given: User says "cherche aspirateur sur boulanger.com"
When: Agent navigates
Then: Should recognize resultats?tr=aspirateur as search results ✅
  And: Should run shopping heuristic
```

### Test 2: Filter Button Detection
```
Given: On Boulanger results page
  And: Sort requested but not visible
  And: "Filtrer" button exists
When: Shopping heuristic runs
Then: Should click "Filtrer" button ✅
  And: Filter panel should open
```

### Test 3: Complete Sort Flow
```
Given: User says "trie par prix croissant"
  And: On Boulanger results
When: Agent runs
Then: Step 1: Click "Filtrer" ✅
  And: Step 2: Click "Trier par" ✅
  And: Step 3: Click "Prix croissant" ✅
  And: Results should be sorted
```

### Test 4: Filter Already Open
```
Given: Filter panel already open (from previous action)
  And: "Trier par" visible
When: Shopping heuristic runs
Then: Should NOT click "Filtrer" again ✅
  And: Should click "Trier par" directly
```

---

## 📈 Expected Metrics Improvement

**Before Fix**:
- Boulanger sort success rate: 0% (always asked user)
- Heuristic attempts on Boulanger: 0 (didn't recognize site)
- Average steps to sort: N/A (manual intervention)

**After Fix**:
- Boulanger sort success rate: >80%
- Heuristic attempts on Boulanger: >0 (now recognized)
- Average steps to sort: 3-4 (Filtrer → Trier par → Option → Done)

---

## 🔄 Similar Patterns on Other Sites

This "filter panel" pattern appears on:

### Amazon.fr
- "Filtrer" button opens sidebar
- Sort options in sidebar

### Cdiscount.fr
- "Affiner" button opens panel
- "Trier par" in panel

### Darty.com
- Similar filter panel pattern

**Recommendation**: Monitor these sites and apply same pattern if needed.

---

## 🚀 Deployment Notes

### Files Changed:
- ✅ `apps/mobile/services/calculations/shoppingHeuristics.js`

### Changes Made:
1. Added `boulanger.com` to `SEARCH_URL_TEMPLATES`
2. Added `tr` parameter to `RESULTS_URL_RE`
3. Added `/resultats` path to `RESULTS_URL_RE`
4. Created `findFilterButton()` function
5. Added filter button logic to `suggestShoppingAction()`

### No Breaking Changes:
- All changes are additive
- Existing Fnac.com flow unchanged
- Falls back to planner if heuristic fails

### Rollback Plan:
If regressions occur, revert in `shoppingHeuristics.js`:
```bash
git revert <commit-hash>
```

---

## 💡 Key Insights

### Multi-Step UI Patterns:
1. **Direct Sort** (simple):
   - Sort control visible on main page
   - Example: Amazon homepage filters

2. **Menu Sort** (one toggle):
   - Click menu button → options appear
   - Example: Fnac.com "Trier" dropdown

3. **Panel Sort** (two steps):
   - Click panel button → panel opens
   - Click sort control in panel → options appear
   - Example: **Boulanger.com** "Filtrer" → "Trier par"

### Detection Strategy:
```javascript
if (direct_sort_found) {
  → Click it directly
} else if (sort_options_visible) {
  → Let planner choose (menu already open)
} else if (sort_menu_visible) {
  → Click menu to open options
} else if (filter_button_exists && !sort_menu_visible) {
  → Click filter button (may contain sort) ← NEW
} else {
  → Return null, let planner handle
}
```

---

## 🔍 Debugging Tips

### If Sort Still Fails on Boulanger:

**Check 1: URL Recognition**
```javascript
// In logs, look for:
LOG shopping_heuristic { onResults: true/false }

// If false, check that URL matches RESULTS_URL_RE
```

**Check 2: Filter Button Found**
```javascript
// Add temporary log:
const filterButton = findFilterButton(elements);
console.log('[heuristic] filterButton:', filterButton?.ref, filterButton?.label);
```

**Check 3: Element Snapshot**
```javascript
// Check that "Filtrer" button is in elements array
// Look for: label/text containing "filtr" or role="button"
```

---

## 📚 Related Files

- Shopping heuristics: `apps/mobile/services/calculations/shoppingHeuristics.js`
- Text normalization: `apps/mobile/services/calculations/textNormalize.js`
- Field binding: `apps/mobile/services/calculations/fieldBinding.js`
- Browser agent: `apps/mobile/services/NaviBrowserAgent.js`

---

**Status**: ✅ Fixed
**Tested**: Pending deployment
**Impact**: High (enables sort on Boulanger.com and similar filter-panel sites)
**Related**: FIX_SORT_MENU_LOOP.md (Fnac.com menu toggle fix)
