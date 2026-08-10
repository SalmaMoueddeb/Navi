/**
 * NAVI — local shopping steps that must not wait on the planner.
 *
 * WHY THIS EXISTS. On Boulanger (and similar shops) the planner often:
 *   - invents a stale ref → "Cette page a changé. Où cliquer ?"
 *   - highlights a price *filter* input instead of sorting by cheapest
 *   - fails entirely → "joindre son planificateur"
 *
 * When the user already said what to search (`parameters.query`) or asked for
 * the cheapest results, those steps are rule-shaped: find the search box /
 * "prix croissant" control and act. Skipping a round-trip is faster and more
 * reliable than asking the user to repeat "aspirateur".
 *
 * BINDINGS WIN. On directory sites (med.tn) fieldBinding may map `query` to a
 * specialty field while findSearchField prefers a header searchbox — typing the
 * wrong box triggers wrong_field forever. Prefer boundRef when present.
 */

const { normalizeIdentifier } = require('./textNormalize');
const { boundRefForValue } = require('./fieldBinding');

/** Labels that mean "type a search here". */
const SEARCH_FIELD_RE =
  /\b(recherche|rechercher|search|chercher| mot.?cle|keyword|que recherchez)\b/;

/** Buttons that launch a search — not store locators. */
const SEARCH_SUBMIT_RE =
  /\b(rechercher|search|chercher|lancer|valider|voir les resultats)\b|\btrouver\b.{0,24}\b(resultat|recherch|search)|\b(resultat|recherch|search).{0,24}\btrouver\b/;

/** « Trouver mon magasin » / geolocation — never a search submit. */
const STORE_LOCATOR_RE = /\b(magasin|store|localiser|geoloc|geolocalis)\b/;

/** Known search-results URL templates (mirrors backends/search_urls.py). */
// Kept in parity with `backends/search_urls.py::SEARCH_URL_TEMPLATES` — same
// hosts, same template strings. `test_search_url_table_parity.py` fails the
// build if the two drift apart; edit both together.
const SEARCH_URL_TEMPLATES = {
  'fnac.com': 'https://www.fnac.com/SearchResult/ResultList.aspx?Search={query}',
  'boulanger.com': 'https://www.boulanger.com/resultats?tr={query}',
  'darty.com': 'https://www.darty.com/nav/recherche?text={query}',
  'cdiscount.com': 'https://www.cdiscount.com/search/10/{query}.html',
  'amazon.fr': 'https://www.amazon.fr/s?k={query}',
  'leboncoin.fr': 'https://www.leboncoin.fr/recherche?text={query}',
  'decathlon.fr': 'https://www.decathlon.fr/search?Ntt={query}',
  'leroymerlin.fr': 'https://www.leroymerlin.fr/recherche?query={query}',
  'fr.wikipedia.org': 'https://fr.wikipedia.org/w/index.php?search={query}',
  'en.wikipedia.org': 'https://en.wikipedia.org/w/index.php?search={query}',
  'service-public.fr': 'https://www.service-public.fr/particuliers/recherche?keyword={query}',
  'mytek.tn': 'https://www.mytek.tn/catalogsearch/result/?q={query}',
};

/** Results-page URL signal (aligned with subGoalProgress.SEARCH_URL_RE). */
const RESULTS_URL_RE =
  /[?&](q|query|search|s|k|text|recherche|search_query|tr)=|\/search\/result|\/searchresult|\/search|\/recherche|\/resultats|special:search|\/results\b|resultlist\.aspx/i;
const CHEAPEST_SORT_RE =
  /\b(prix\s*croissant|croissant|moins\s*cher|moins\s*couteux|lowest\s*price|price\s*asc|tri.*prix|sort.*price|croissant.*prix)\b/;

/** Facet / filter boxes we must not treat as the main search field. */
const FACET_RE = /filtr|facet|\btri\b|\bsort\b|\bmin\b|\bmax\b|slider|budget|fourchette/;

const SHOPPING_TASKS = new Set([
  'buy_product',
  'buy_backpack',
  'compare_prices',
  'add_to_cart',
]);

const DIRECTORY_TASKS = new Set(['search_professional', 'search_general']);

/**
 * Which way the user wants the prices sorted: 'asc' | 'desc' | null.
 *
 * WHY A DIRECTION AND NOT A BOOLEAN. « trie par prix décroissant » had no local
 * handler at all — `detectCheapestIntent` only knows cheapest-first — so it fell
 * through to the planner, which clicked a product card believing it was the sort
 * control. `productFilters.js` already reads both directions for re-sorting a
 * list in memory; these are the same words, read for driving the page.
 *
 * DESCENDING IS TESTED FIRST, and that ordering is the whole correctness of this
 * function: "décroissant" contains "croissant". Anchors alone are not enough to
 * rely on, because a sentence like « pas croissant, décroissant » would match
 * both — and sorting the user the wrong way round looks like it worked.
 */
function detectPriceSortIntent(text) {
  const n = normalizeIdentifier(text);
  if (!n) return null;

  if (
    /\bprix\s*decroissant\b/.test(n) ||
    /\bdecroissant\b/.test(n) ||
    /\bplus\s*chers?\b/.test(n) ||
    /\bdu\s*plus\s*cher\b/.test(n) ||
    /\bprice\s*desc\b|\bhighest\s*price\b|\bmost\s*expensive\b/.test(n)
  ) {
    return 'desc';
  }

  // « filtrer selon le prix » / « filtre prix » — ascending by default.
  if (/\bfiltr\w*\b.{0,40}\bprix\b|\bprix\b.{0,40}\bfiltr\w*\b/.test(n)) {
    return 'asc';
  }

  // « trier selon (le) prix » / « tri selon prix croissant »
  if (
    /\btri(er|s|se)?\b.{0,40}\bprix\b|\bprix\b.{0,24}\bcroissant\b/.test(n) ||
    /\bselon\s+(le\s+)?prix\b/.test(n)
  ) {
    return 'asc';
  }

  return detectCheapestIntent(text) ? 'asc' : null;
}

/**
 * User asked for cheapest / least expensive results (typos included).
 * "couteaux" is a common autocorrect of "coûteux".
 *
 * ASCENDING ONLY. `detectPriceSortIntent` is the one that understands both, and
 * this must stay false for « décroissant » or a descending request would trigger
 * a cheapest-first sort.
 */
function detectCheapestIntent(text) {
  const n = normalizeIdentifier(text);
  if (!n) return false;
  // « trie par prix décroissant » matches the generic `tri … prix` pattern
  // below. Without this line it reads as cheapest-first and sorts the user
  // backwards — a wrong answer that looks like a right one.
  if (/\bdecroissant\b|\bplus\s*chers?\b|\bhighest\s*price\b|\bprice\s*desc\b/.test(n)) {
    return false;
  }
  return (
    /\bmoins\s*(cher|couteux|couteaux|cheres|chers)\b/.test(n) ||
    /\b(les\s*)?(moins\s*chers?|moins\s*couteux|moins\s*couteaux)\b/.test(n) ||
    /\bprix\s*croissant\b/.test(n) ||
    /\bcheapest\b|\blowest\s*price\b/.test(n) ||
    /\btri(er)?\s*(par\s*)?prix\b/.test(n)
  );
}

/**
 * Extract a brand / marque name from a follow-up (« filtre marque Bako »).
 * Returns the raw brand token or null — not a boolean.
 */
function detectBrandFilterIntent(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  const patterns = [
    /\bmarques?\s*[:=]?\s+([A-Za-z0-9][\w.&'-]*)/i,
    /\bbrands?\s*[:=]?\s+([A-Za-z0-9][\w.&'-]*)/i,
    /\b(?:filtre[rs]?|filtrer|filter)\s+(?:aussi\s+)?(?:selon\s+|par\s+)?(?:la\s+)?marque\s+([A-Za-z0-9][\w.&'-]*)/i,
    /\b(?:seulement|uniquement|que)\s+(?:de\s+)?(?:la\s+)?marque\s+([A-Za-z0-9][\w.&'-]*)/i,
    /\bselon\s+(?:la\s+)?marque\s+([A-Za-z0-9][\w.&'-]*)/i,
  ];
  for (const re of patterns) {
    const m = raw.match(re);
    if (!m || !m[1]) continue;
    const brand = String(m[1]).trim();
    // Reject filler words that look like tokens.
    if (/^(par|selon|aussi|de|la|le|les|des|du|et|ou|a|au)$/i.test(brand)) continue;
    if (brand.length < 2) continue;
    return brand;
  }
  return null;
}

/**
 * True when the results URL already encodes the requested price sort
 * (Boulanger: sorting_price_*=asc|desc). Prevents follow-ups like
 * « aussi marque X » from re-opening the sort panel.
 */
function urlAlreadyHasRequestedSort(url, direction = 'asc') {
  const u = String(url || '').toLowerCase();
  if (!u) return false;
  if (direction === 'desc') {
    return (
      /sorting[^&]*=desc\b/.test(u) ||
      /[?&](?:sort|order|tri)[^&=]*=(?:desc|price_desc|prix_desc)\b/.test(u) ||
      /price[^&]*=desc\b/.test(u)
    );
  }
  return (
    /sorting[^&]*=asc\b/.test(u) ||
    /[?&](?:sort|order|tri)[^&=]*=(?:asc|price_asc|prix_asc)\b/.test(u) ||
    /price[^&]*=asc\b/.test(u)
  );
}

function elementText(element) {
  return normalizeIdentifier(
    [element?.label, element?.name, element?.placeholder, element?.ariaLabel]
      .filter(Boolean)
      .join(' ')
  );
}

function isFacetControl(element) {
  return FACET_RE.test(elementText(element));
}

function findSearchField(elements = []) {
  const list = Array.isArray(elements) ? elements : [];
  let best = null;
  let bestScore = 0;

  for (const el of list) {
    if (!el || el.disabled || el.sensitive) continue;
    const tag = String(el.tag || '').toLowerCase();
    const type = String(el.type || '').toLowerCase();
    const role = String(el.role || '').toLowerCase();
    const text = elementText(el);

    if (isFacetControl(el) && !SEARCH_FIELD_RE.test(text)) continue;

    let score = 0;
    if (role === 'searchbox') score += 5;
    if (type === 'search') score += 4;
    if (SEARCH_FIELD_RE.test(text)) score += 3;
    if (tag === 'input' && (type === 'text' || type === '' || type === 'search')) {
      score += 1;
    }
    if (role === 'combobox' && SEARCH_FIELD_RE.test(text)) score += 2;
    // Closed-shadow search widgets (e.g. boulanger bl-search) stamped as hosts.
    if (el.customHost || tag === 'bl-search') score += 5;
    if (tag.indexOf('search') !== -1 || /\bsearch\b/.test(String(el.id || '').toLowerCase())) {
      score += 3;
    }
    // Prefer empty / not-yet-filled search boxes.
    if (el.filled) score -= 2;

    if (score > bestScore) {
      bestScore = score;
      best = el;
    }
  }

  return bestScore >= 3 ? best : null;
}

function findSearchSubmit(elements = [], nearRef = null) {
  const list = Array.isArray(elements) ? elements : [];
  let best = null;
  let bestScore = 0;

  for (const el of list) {
    if (!el || el.disabled) continue;
    const tag = String(el.tag || '').toLowerCase();
    const type = String(el.type || '').toLowerCase();
    const text = elementText(el);
    if (STORE_LOCATOR_RE.test(text)) continue;

    let score = 0;

    if (type === 'submit') score += 3;
    if (SEARCH_SUBMIT_RE.test(text)) score += 4;
    if (tag === 'button' && SEARCH_SUBMIT_RE.test(text)) score += 2;
    if (nearRef != null && String(el.ref) === String(nearRef)) score -= 5;
    // Prefer real submit controls over loosely labelled links.
    if (tag === 'a' && SEARCH_SUBMIT_RE.test(text)) score -= 1;

    if (score > bestScore) {
      bestScore = score;
      best = el;
    }
  }

  return bestScore >= 3 ? best : null;
}

function hostKey(siteOrUrl) {
  const raw = String(siteOrUrl || '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .split('/')[0]
    .replace(/\.$/, '');
  return raw;
}

function searchUrlForSite(siteOrUrl, query) {
  const q = String(query || '').trim();
  if (!q) return null;
  const host = hostKey(siteOrUrl);
  if (!host) return null;
  const template =
    SEARCH_URL_TEMPLATES[host] ||
    Object.entries(SEARCH_URL_TEMPLATES).find(([key]) => host === key || host.endsWith(`.${key}`))?.[1];
  if (!template) return null;
  return template.replace('{query}', encodeURIComponent(q));
}

function looksLikeResultsUrl(url) {
  return RESULTS_URL_RE.test(String(url || ''));
}

/**
 * An href that leads to one product rather than to a sorted list.
 *
 * THE MIS-CLICK THIS CLOSES. On the fnac results page the agent clicked
 * `ref=18`, whose label carried a price, and landed on
 * `/mp49559018/Pc-Gaming-Greed-MK2-…`. Scoring on text alone cannot tell a sort
 * option from a product card, because a product card is full of the word
 * « prix » — but its href says exactly what it is.
 *
 * The shapes are the common French retail ones: `/mp<digits>/`, `/a<digits>/`,
 * and a trailing `-<digits>` slug. A sort control is a button, a select or a
 * link back to the same listing with a query parameter; none of those match.
 */
const PRODUCT_HREF_RE = /\/(mp|a|p|prod|product|produit)\d{4,}|-\d{6,}(?:\.html?)?$/i;

function isProductLink(element) {
  const href = String((element && element.href) || '').trim();
  if (!href) return false;
  return PRODUCT_HREF_RE.test(href.split('?')[0]);
}

/** Words that name each direction on a sort control. */
const SORT_LABEL_RE = {
  asc: /\b(prix\s*croissant|croissant|moins\s*cher|price\s*asc|lowest)\b/,
  desc: /\b(prix\s*decroissant|decroissant|plus\s*cher|price\s*desc|highest)\b/,
};

/**
 * True when an element is a plausible click/select target for sort — not a
 * bare label/span sitting in a closed menu (Boulanger "Prix croissant" trap).
 */
function isSortClickTarget(el) {
  if (!el) return false;
  const tag = String(el.tag || '').toLowerCase();
  const role = String(el.role || '').toLowerCase();
  if (
    tag === 'select' ||
    tag === 'button' ||
    tag === 'a' ||
    tag === 'li' ||
    tag === 'option' ||
    tag === 'summary'
  ) {
    return true;
  }
  if (
    role === 'option' ||
    role === 'menuitem' ||
    role === 'button' ||
    role === 'radio' ||
    role === 'listbox' ||
    role === 'combobox'
  ) {
    return true;
  }
  return !!el.clickable;
}

/**
 * The control that sorts this listing in the requested direction, or null.
 *
 * Supersedes `findCheapestSortControl`, which could only ask for ascending and
 * whose name stopped being true once both directions existed. That one stays as
 * a thin wrapper so existing callers keep working.
 */
function findPriceSortControl(elements, direction = 'asc') {
  const list = Array.isArray(elements) ? elements : [];
  const want = direction === 'desc' ? 'desc' : 'asc';
  const other = want === 'desc' ? 'asc' : 'desc';
  let best = null;
  let bestScore = 0;

  for (const el of list) {
    if (!el || el.disabled) continue;
    // A product card is never a sort control, however much it talks about price.
    if (isProductLink(el)) continue;
    // Labels / closed-menu text must not win over opening "Trier par".
    if (!isSortClickTarget(el)) continue;
    // Present in DOM inside a closed <details> — not physically clickable yet.
    if (isClosedDetailsContent(el)) continue;

    const text = normalizeIdentifier(elementText(el));
    if (!text) continue;
    // « Filtrer par Prix croissant » is a facet/filter chrome label, not a sort
    // option inside « Trier par » — the Boulanger vision mis-click.
    if (/\bfiltrer?\s+par\b/.test(text) || /\bfiltre[rs]?\s+par\b/.test(text)) {
      continue;
    }

    const tag = String(el.tag || '').toLowerCase();
    const type = String(el.type || '').toLowerCase();
    if (tag === 'input' && (type === 'number' || type === 'range' || type === 'text')) {
      // Empty min/max price boxes are a filter, not a sort — the Boulanger
      // failure mode.
      continue;
    }

    let score = 0;
    if (SORT_LABEL_RE[want].test(text)) score += 5;
    // Naming the opposite direction means this is the wrong option in a real
    // sort menu — worth finding, never worth clicking.
    if (SORT_LABEL_RE[other].test(text)) score -= 4;
    if (/\btri/.test(text) || /\bsort/.test(text)) score += 1;
    // A select carries every option at once, so it is the safest target when
    // the individual options are not exposed as separate elements.
    if (tag === 'select') score += 2;
    else if (
      tag === 'button' ||
      el.role === 'option' ||
      el.role === 'menuitem' ||
      el.role === 'radio'
    ) {
      score += 1;
    }
    // Boulanger: radiogroup options — prefer the unchecked target direction.
    if (el.role === 'radio') {
      score += 2;
      const checked = String(el.ariaChecked ?? el.checked ?? '').toLowerCase();
      if (checked === 'false' && SORT_LABEL_RE[want].test(text)) score += 3;
      else if (checked === 'false') score += 1;
      if (checked === 'true') score -= 5;
    }

    if (score > bestScore) {
      bestScore = score;
      best = el;
    }
  }

  return bestScore >= 5 ? best : null;
}

function findCheapestSortControl(elements = []) {
  const list = Array.isArray(elements) ? elements : [];
  let best = null;
  let bestScore = 0;

  for (const el of list) {
    if (!el || el.disabled) continue;
    const text = elementText(el);
    if (!text) continue;

    // Prefer clickable sort options over number inputs labelled "prix".
    const tag = String(el.tag || '').toLowerCase();
    const type = String(el.type || '').toLowerCase();
    if (tag === 'input' && (type === 'number' || type === 'range' || type === 'text')) {
      // Empty price filter boxes are the Boulanger failure mode — skip them.
      if (!CHEAPEST_SORT_RE.test(text)) continue;
    }

    let score = 0;
    if (CHEAPEST_SORT_RE.test(text)) score += 5;
    if (/\bprix\b/.test(text) && /\bcroissant\b/.test(text)) score += 4;
    if (/\bmoins\s*cher\b/.test(text)) score += 4;
    if (tag === 'a' || tag === 'button' || el.role === 'option' || el.role === 'menuitem') {
      score += 1;
    }
    // Penalize filter/facet chrome that is not clearly a sort option.
    if (isFacetControl(el) && score < 5) score -= 2;

    if (score > bestScore) {
      bestScore = score;
      best = el;
    }
  }

  return bestScore >= 4 ? best : null;
}

/** Opens a sort menu when the direction option is not yet stamped. */
const SORT_MENU_RE = /\b(trier|tris?\b|sort(er|ing)?|classer|ordonner)\b/;

/**
 * Content trapped in a closed <details>. The <summary> is the opener itself —
 * never treat it as hidden content (that made findClosedSortDetailsOpener
 * skip "Trier par" and fall through to re-open loops).
 */
function isClosedDetailsContent(el) {
  if (!el || !el.insideClosedDetails) return false;
  return String(el.tag || '').toLowerCase() !== 'summary';
}

function historyOpenedSortContainer(history = []) {
  return (history || []).some(
    (step) => step && step.ok !== false && step.effect === 'opened_container'
  );
}

/**
 * Boulanger exposes sort choices as role=radio inside an open radiogroup.
 * Prefer that over opening Filtrer / Trier par / re-clicking Pertinence.
 */
function findVisiblePriceSortRadio(elements = [], direction = 'asc', { allowClosed = false } = {}) {
  const list = Array.isArray(elements) ? elements : [];
  const want = direction === 'desc' ? SORT_LABEL_RE.desc : SORT_LABEL_RE.asc;
  let best = null;
  let bestScore = 0;
  for (const el of list) {
    if (!el || el.disabled) continue;
    if (!allowClosed && isClosedDetailsContent(el)) continue;
    if (String(el.role || '').toLowerCase() !== 'radio') continue;
    const text = normalizeIdentifier(elementText(el));
    if (!text || !want.test(text)) continue;
    if (/\bfiltr/.test(text)) continue;
    let score = 5;
    const checked = String(el.ariaChecked ?? el.checked ?? '').toLowerCase();
    if (checked === 'false') score += 3;
    if (checked === 'true') score -= 5;
    if (score > bestScore) {
      bestScore = score;
      best = el;
    }
  }
  return bestScore >= 5 ? best : null;
}

/**
 * Sort option stamped inside a closed <details> — return the opener (summary /
 * "Trier par") so we expand before clicking the option.
 */
function findClosedSortDetailsOpener(elements = [], sortDirection = 'asc') {
  const list = Array.isArray(elements) ? elements : [];
  const want = sortDirection === 'desc' ? SORT_LABEL_RE.desc : SORT_LABEL_RE.asc;
  const hidden = list.find((el) => {
    if (!el || !isClosedDetailsContent(el) || el.disabled) return false;
    const role = String(el.role || '').toLowerCase();
    if (role !== 'radio' && role !== 'option' && role !== 'menuitem') return false;
    const text = normalizeIdentifier(elementText(el));
    return !!(text && want.test(text) && !/\bfiltr/.test(text));
  });
  if (!hidden) return null;

  const detailsLabel = normalizeIdentifier(hidden.detailsLabel || '');
  const opener = list.find((el) => {
    if (!el || el.disabled) return false;
    // Summary lives inside the closed details — that is expected.
    if (isClosedDetailsContent(el)) return false;
    if (isProductLink(el)) return false;
    if (!isSortClickTarget(el)) return false;
    const text = normalizeIdentifier(elementText(el));
    if (!text || /\bfiltr/.test(text)) return false;
    if (detailsLabel && text === detailsLabel) return true;
    return /\btrier\s+par\b/.test(text);
  });
  return opener || null;
}

/** Filter button that opens a panel containing sort options (Boulanger pattern). */
const FILTER_BUTTON_RE = /\b(filtr(er|e)?|filter|affiner)\b/;

/**
 * Sticky footer on Boulanger filter sheet: « Afficher les 838 résultats ».
 * Patterns run on normalizeIdentifier output (accents already stripped).
 */
const APPLY_FILTER_RE =
  /\b(afficher|voir)\s+(les?\s+)?\d+\s+resultats?\b|\bappliquer\b|\bapply\b|\bshow\s+\d+\s+results?\b/;

function isRequestedSortSelected(elements = [], sortDirection = 'asc') {
  const list = Array.isArray(elements) ? elements : [];
  const want = sortDirection === 'desc' ? SORT_LABEL_RE.desc : SORT_LABEL_RE.asc;
  return list.some((el) => {
    if (!el || String(el.role || '').toLowerCase() !== 'radio') return false;
    const text = normalizeIdentifier(elementText(el));
    if (!text || !want.test(text) || /\bfiltr/.test(text)) return false;
    return String(el.ariaChecked ?? el.checked ?? '').toLowerCase() === 'true';
  });
}

/** Boulanger chip row sometimes shows the chosen sort before aria-checked updates. */
function facetChipShowsSort(elements = [], sortDirection = 'asc') {
  const list = Array.isArray(elements) ? elements : [];
  const want = sortDirection === 'desc' ? SORT_LABEL_RE.desc : SORT_LABEL_RE.asc;
  return list.some((el) => {
    if (!el || el.hidden === true) return false;
    const id = String(el.id || '').toLowerCase();
    const cls = String(el.className || '').toLowerCase();
    if (id !== 'facets-selected' && !/facets-selected/.test(cls)) return false;
    // is--hidden chips are stale DOM (sid szsot2) — do not treat as selected.
    if (/\bis--hidden\b|\bhidden\b/.test(cls)) return false;
    const text = normalizeIdentifier(elementText(el));
    return !!(text && want.test(text) && !/\bfiltr/.test(text));
  });
}

/**
 * We already clicked the sort radio/option this session — next step is Afficher,
 * even when aria-checked still reads false (silent Boulanger radio clicks).
 */
function historyChoseSortOption(history = [], elements = [], sortDirection = 'asc') {
  const want = sortDirection === 'desc' ? SORT_LABEL_RE.desc : SORT_LABEL_RE.asc;
  const sortRefs = new Set();
  for (const el of Array.isArray(elements) ? elements : []) {
    if (!el || el.ref == null) continue;
    const text = normalizeIdentifier(elementText(el));
    if (!text || !want.test(text) || /\bfiltr/.test(text)) continue;
    const role = String(el.role || '').toLowerCase();
    const tag = String(el.tag || '').toLowerCase();
    if (
      role === 'radio' ||
      role === 'option' ||
      role === 'menuitem' ||
      tag === 'li' ||
      /facets-items__link--sort/.test(String(el.className || ''))
    ) {
      sortRefs.add(String(el.ref));
    }
  }
  if (!sortRefs.size) return false;
  return (history || []).some(
    (step) =>
      step &&
      step.type === 'click' &&
      step.ok !== false &&
      step.ref != null &&
      sortRefs.has(String(step.ref))
  );
}

function findApplyFilterButton(elements = []) {
  const list = Array.isArray(elements) ? elements : [];
  let best = null;
  let bestScore = 0;
  for (const el of list) {
    if (!el || el.disabled) continue;
    if (el.ref == null) continue;
    const text = normalizeIdentifier(elementText(el));
    const cls = String(el.className || '').toLowerCase();
    let score = 0;
    if (text && APPLY_FILTER_RE.test(text)) score += 6;
    if (/facets-popin__btn-search|btn-search|js-facets.*search/.test(cls)) score += 5;
    if (!score) continue;
    const tag = String(el.tag || '').toLowerCase();
    const role = String(el.role || '').toLowerCase();
    if (tag === 'button' || tag === 'a' || tag === 'bl-button' || role === 'button') {
      score += 2;
    }
    const rect = el.rect;
    const onScreen =
      el.inViewport !== false &&
      !(
        rect &&
        typeof rect.width === 'number' &&
        typeof rect.height === 'number' &&
        (rect.width <= 0 || rect.height <= 0)
      );
    if (onScreen) score += 3;
    else score -= 2;
    if (score > bestScore) {
      bestScore = score;
      best = el;
    }
  }
  return bestScore >= 6 ? best : null;
}

/**
 * True when the filter / facets sheet is already open (Boulanger pattern).
 * Clicking Filtrer again would close it or no-op — never bootstrap while open.
 *
 * IMPORTANT: Boulanger keeps Afficher / Famille / Marque nodes in the DOM while
 * the popin is closed (often inViewport=false or zero rect). Counting those as
 * "open" skipped Filtrer and the agent asked about Beko (sid jvytyk / uwpfuc).
 */
function isFilterPanelOpen(elements = []) {
  const list = Array.isArray(elements) ? elements : [];
  return list.some((el) => {
    if (!el || el.hidden === true) return false;
    if (el.inViewport === false) return false;
    const rect = el.rect;
    if (
      rect &&
      typeof rect.width === 'number' &&
      typeof rect.height === 'number' &&
      (rect.width <= 0 || rect.height <= 0)
    ) {
      return false;
    }
    const text = normalizeIdentifier(elementText(el));
    if (!text) return false;
    return (
      /\bfamille\s+de\s+produits?\b/.test(text) ||
      (/\bfiltrer?\s+par\b/.test(text) && /\bprix|marque|disponib/.test(text)) ||
      /\bafficher\s+les?\s+\d+\s+resultats?\b/.test(text)
    );
  });
}

/**
 * Detect if we're inside a filter panel with a closed "Trier par" dropdown.
 * 
 * Boulanger.com pattern:
 * 1. Filter panel is open (has filter-related headings)
 * 2. "Trier par" dropdown/button exists
 * 3. But sort options are NOT visible yet (dropdown is closed)
 * 
 * Returns the "Trier par" element that needs to be clicked to expand options.
 */
function findSortDropdownNeedsOpening(elements = [], sortDirection = 'asc') {
  const list = Array.isArray(elements) ? elements : [];
  
  // Check if we're in a filter panel context
  const hasFilterPanelContext = list.some((el) => {
    const text = normalizeIdentifier(elementText(el));
    // Look for "Famille de produit(s)", "Filtrer par", or other filter panel indicators
    return (
      text &&
      (/\bfamille\s+de\s+produits?\b/.test(text) ||
        /\bfiltrer?\s+par\b/.test(text) ||
        /\bfiltre[rs]?\s+par\b/.test(text) ||
        /\bfiltres?\b/.test(text))
    );
  });
  
  if (!hasFilterPanelContext) return null;
  
  // Look for "Trier par" dropdown/button (prefer exact label over bare "Tri")
  const trierParElement = list.find((el) => {
    if (!el || el.disabled) return false;
    if (isProductLink(el)) return false;
    if (!isSortClickTarget(el)) return false;
    const text = normalizeIdentifier(elementText(el));
    // Must match "Trier par" specifically — not "Filtrer par"
    return text && /\btrier\s+par\b/.test(text) && !/\bfiltr/.test(text);
  });
  
  if (!trierParElement) return null;
  
  // Check if sort options are already visible (not merely stamped in closed details)
  const re = sortDirection === 'desc' ? SORT_LABEL_RE.desc : SORT_LABEL_RE.asc;
  const hasSortOptionsVisible = list.some((el) => {
    if (!el || isClosedDetailsContent(el)) return false;
    const text = normalizeIdentifier(elementText(el));
    if (!text) return false;
    // Must be a menu item / radio AND match the sort direction
    if (el.role === 'option' || el.role === 'menuitem' || el.role === 'radio') {
      return re.test(text) || /\bprix\b/.test(text);
    }
    return false;
  });
  
  // If "Trier par" exists but options aren't visible, we need to open it
  return hasSortOptionsVisible ? null : trierParElement;
}

function findFilterButton(elements = []) {
  const list = Array.isArray(elements) ? elements : [];
  let best = null;
  let bestScore = 0;
  for (const el of list) {
    if (!el || el.disabled) continue;
    if (el.ref == null) continue;
    if (isProductLink(el)) continue;
    const text = normalizeIdentifier(elementText(el));
    const id = String(el.id || '').toLowerCase();
    const cls = String(el.className || '').toLowerCase();
    if (!text && !id) continue;
    let score = 0;
    if (id === 'filterbtn' || /js-open-facet-popin|button--filter/.test(cls)) {
      score += 8;
    }
    if (text && FILTER_BUTTON_RE.test(text)) score += 5;
    // Exact « Filtrer » chrome — not « Filtrer par Prix… » facet labels.
    if (text && /^\s*filtr(er|e)?\s*$/.test(text)) score += 3;
    if (text && /\bfiltrer?\s+par\b/.test(text)) score -= 4;
    const tag = String(el.tag || '').toLowerCase();
    if (tag === 'button' || tag === 'bl-button' || el.role === 'button') score += 1;
    if (el.inViewport !== false) score += 1;
    if (score > bestScore) {
      bestScore = score;
      best = el;
    }
  }
  return bestScore >= 5 ? best : null;
}

const MARQUE_OPENER_RE = /\b(marque|brand|fabricant|vendeur)\b/;

function brandMatches(elementTextNorm, brandNorm) {
  if (!elementTextNorm || !brandNorm) return false;
  if (elementTextNorm === brandNorm) return true;
  // Whole-token match so "bosch" does not hit "boschmann" via loose includes alone —
  // still allow "bako (12)" style facet labels.
  const escaped = brandNorm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|\\b)${escaped}(?:\\b|\\s|\\(|$)`).test(elementTextNorm);
}

function findBrandOption(elements = [], brand, { allowClosed = false } = {}) {
  const brandNorm = normalizeIdentifier(brand);
  if (!brandNorm) return null;
  const list = Array.isArray(elements) ? elements : [];
  let best = null;
  let bestScore = 0;
  for (const el of list) {
    if (!el || el.disabled) continue;
    if (el.ref == null) continue;
    if (!allowClosed && isClosedDetailsContent(el)) continue;
    if (isProductLink(el)) continue;
    const text = normalizeIdentifier(elementText(el));
    if (!text || !brandMatches(text, brandNorm)) continue;
    // Skip the Marque accordion title itself.
    if (/^\s*(marque|brand|fabricant)\s*$/.test(text)) continue;
    if (MARQUE_OPENER_RE.test(text) && text.length <= brandNorm.length + 10) {
      if (!brandMatches(text, brandNorm)) continue;
    }
    const role = String(el.role || '').toLowerCase();
    const tag = String(el.tag || '').toLowerCase();
    const cls = String(el.className || '').toLowerCase();
    let score = 4;
    if (role === 'checkbox' || role === 'radio' || role === 'option' || role === 'menuitem') {
      score += 4;
    }
    if (tag === 'input' && /checkbox|radio/.test(String(el.type || ''))) score += 4;
    if (/facets-items__link|facets-items__item|facets-items__label/.test(cls)) score += 3;
    if (tag === 'label' || tag === 'li' || tag === 'div' || tag === 'span' || tag === 'button') {
      score += 1;
    }
    if (/\bfiltr/.test(text) && !brandMatches(text, brandNorm)) continue;
    // Prefer short facet rows ("BEKO (2)") over long product titles.
    if (text.length <= brandNorm.length + 12) score += 2;
    if (text.length > 48) score -= 3;
    const checked = String(el.ariaChecked ?? el.checked ?? '').toLowerCase();
    if (checked === 'false') score += 2;
    if (checked === 'true') score -= 4;
    if (el.inViewport !== false) score += 1;
    if (score > bestScore) {
      bestScore = score;
      best = el;
    }
  }
  return bestScore >= 5 ? best : null;
}

function elementHasOnScreenBox(el) {
  if (!el) return false;
  if (el.inViewport === false) return false;
  if (el.hidden === true) return false;
  // Closed accordion content is stamped but not clickable yet.
  if (isClosedDetailsContent(el)) return false;
  const rect = el.rect;
  if (
    rect &&
    typeof rect.width === 'number' &&
    typeof rect.height === 'number' &&
    (rect.width <= 0 || rect.height <= 0)
  ) {
    return false;
  }
  return true;
}

function isRequestedBrandSelected(elements = [], brand) {
  const brandNorm = normalizeIdentifier(brand);
  if (!brandNorm) return false;
  const list = Array.isArray(elements) ? elements : [];
  return list.some((el) => {
    if (!el) return false;
    const text = normalizeIdentifier(elementText(el));
    if (!text || !brandMatches(text, brandNorm)) return false;
    const role = String(el.role || '').toLowerCase();
    const type = String(el.type || '').toLowerCase();
    if (role !== 'checkbox' && role !== 'radio' && type !== 'checkbox' && type !== 'radio') {
      return false;
    }
    return String(el.ariaChecked ?? el.checked ?? '').toLowerCase() === 'true';
  });
}

function urlAlreadyHasBrand(url, brand) {
  const brandNorm = normalizeIdentifier(brand);
  if (!brandNorm || brandNorm.length < 2) return false;
  const raw = String(url || '');
  if (!raw) return false;

  // Percent-decode before testing, in addition to the raw string. For
  // `brand%7Ebeko=`, the raw substring test already happens to work — the
  // brand's own letters survive encoding untouched. That is luck, not a
  // guarantee: a brand with a space or an accented character (`Beko Plus`,
  // `Ubaldi`) can have ITS OWN letters split across an escape sequence in the
  // raw string, so the coincidence stops the moment the brand name itself
  // needs encoding. try/catch: a malformed percent-sequence must not throw
  // out of a heuristic.
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    /* keep raw */
  }

  const escaped = brandNorm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const paramRe = new RegExp(`[?&/=]${escaped}(?:&|$|%|/)`, 'i');
  return (
    paramRe.test(raw) ||
    paramRe.test(decoded) ||
    normalizeIdentifier(raw).includes(brandNorm) ||
    normalizeIdentifier(decoded).includes(brandNorm)
  );
}

function findMarqueOpener(elements = [], brand = '') {
  const list = Array.isArray(elements) ? elements : [];
  const brandNorm = normalizeIdentifier(brand);
  // Prefer opener when brand option is trapped in closed details.
  if (brandNorm) {
    const hidden = list.find((el) => {
      if (!el || !isClosedDetailsContent(el) || el.disabled) return false;
      const text = normalizeIdentifier(elementText(el));
      return !!(text && brandMatches(text, brandNorm));
    });
    if (hidden) {
      const detailsLabel = normalizeIdentifier(hidden.detailsLabel || '');
      const opener = list.find((el) => {
        if (!el || el.disabled) return false;
        if (isClosedDetailsContent(el) && String(el.tag || '').toLowerCase() !== 'summary') {
          return false;
        }
        const text = normalizeIdentifier(elementText(el));
        if (!text) return false;
        if (detailsLabel && text === detailsLabel) return true;
        return (
          String(el.tag || '').toLowerCase() === 'summary' && MARQUE_OPENER_RE.test(text)
        );
      });
      if (opener) return opener;
    }
  }

  let best = null;
  let bestScore = 0;
  for (const el of list) {
    if (!el || el.disabled) continue;
    if (isProductLink(el)) continue;
    const text = normalizeIdentifier(elementText(el));
    if (!text || !MARQUE_OPENER_RE.test(text)) continue;
    // Exact-ish "Marque" chrome, not "marque Bako" option rows.
    if (brandNorm && brandMatches(text, brandNorm) && text !== 'marque') continue;
    const tag = String(el.tag || '').toLowerCase();
    let score = 0;
    if (/^\s*marque\s*$/.test(text) || /^\s*brand\s*$/.test(text)) score += 6;
    else if (MARQUE_OPENER_RE.test(text) && text.length < 24) score += 4;
    if (tag === 'summary' || tag === 'button' || el.role === 'button') score += 2;
    if (el.inViewport !== false) score += 1;
    if (score > bestScore) {
      bestScore = score;
      best = el;
    }
  }
  return bestScore >= 5 ? best : null;
}

function findSortMenuControl(elements = []) {
  const list = Array.isArray(elements) ? elements : [];
  let best = null;
  let bestScore = 0;
  for (const el of list) {
    if (!el || el.disabled) continue;
    if (isProductLink(el)) continue;
    const text = elementText(el);
    if (!text || STORE_LOCATOR_RE.test(text)) continue;
    let score = 0;
    if (SORT_MENU_RE.test(text)) score += 4;
    if (/\bprix\b/.test(text) && SORT_MENU_RE.test(text)) score += 2;
    const tag = String(el.tag || '').toLowerCase();
    if (tag === 'button' || tag === 'select' || el.role === 'button') score += 1;
    if (score > bestScore) {
      bestScore = score;
      best = el;
    }
  }
  return bestScore >= 4 ? best : null;
}

function historyHasTypeQuery(history, query) {
  // History never stores the characters (privacy) — only length + ok.
  const len = String(query || '').length;
  if (!len) return false;
  return (history || []).some(
    (step) =>
      step &&
      step.type === 'type' &&
      step.ok !== false &&
      step.blocked == null &&
      step.textLength === len
  );
}

function historyHasSearchSubmit(history) {
  return (history || []).some(
    (step) =>
      step &&
      (step.type === 'submit' || step.type === 'click') &&
      step.ok !== false &&
      step.blocked == null &&
      step.source === 'shopping_heuristic'
  );
}

function elementByRef(elements, ref) {
  if (ref == null) return null;
  const key = String(ref);
  return (elements || []).find((el) => el && String(el.ref) === key) || null;
}

/**
 * One shopping action the device can take without calling the planner, or null.
 *
 * @returns {object|null} action shaped like a planner action
 */
function suggestShoppingAction({
  elements = [],
  parameters = {},
  userInput = null,
  history = [],
  steps = 0,
  queryTyped = false,
  searchSubmitted = false,
  bindings = [],
  taskDescription = null,
  disabled = false,
  pageUrl = '',
  targetSite = null,
  avoidRefs = [],
} = {}) {
  if (disabled) return null;

  const avoided = new Set(
    (Array.isArray(avoidRefs) ? avoidRefs : []).map((r) => String(r))
  );
  const notAvoided = (el) => el && el.ref != null && !avoided.has(String(el.ref));

  const query =
    (typeof parameters.query === 'string' && parameters.query.trim()) ||
    (typeof parameters.produit === 'string' && parameters.produit.trim()) ||
    '';

  // BOTH DIRECTIONS. Only cheapest-first was read here, so « trie par prix
  // décroissant » produced nothing local and fell through to the planner — which
  // clicked a product card believing it was the sort control.
  const sortFromInput = detectPriceSortIntent(userInput || '');
  const sortDirection =
    sortFromInput ||
    detectPriceSortIntent(parameters.tri || '') ||
    detectPriceSortIntent(parameters.sort || '');

  const brandFromInput = detectBrandFilterIntent(userInput || '');
  const brand =
    brandFromInput ||
    (typeof parameters.marque === 'string' && parameters.marque.trim()) ||
    (typeof parameters.brand === 'string' && parameters.brand.trim()) ||
    '';

  const task = String(taskDescription || '');
  const shoppingShaped =
    SHOPPING_TASKS.has(task) ||
    !!(typeof parameters.produit === 'string' && parameters.produit.trim());
  const directoryShaped = DIRECTORY_TASKS.has(task);
  const onResults = looksLikeResultsUrl(pageUrl) || !!searchSubmitted;

  // Follow-up « aussi marque X » must not re-run sort when the listing is
  // already sorted, or when this turn is brand-only.
  const sortAlreadyOnUrl =
    !!(sortDirection && urlAlreadyHasRequestedSort(pageUrl, sortDirection));
  const skipSortForBrandFollowUp = !!(brandFromInput && !sortFromInput);
  const runSort = !!(sortDirection && onResults && !sortAlreadyOnUrl && !skipSortForBrandFollowUp);

  // 1) Sort — only once on a results page (never on the homepage chrome).
  if (runSort) {
    const openedSort = historyOpenedSortContainer(history);
    const sortReady =
      isRequestedSortSelected(elements, sortDirection) ||
      facetChipShowsSort(elements, sortDirection) ||
      historyChoseSortOption(history, elements, sortDirection);

    // Sort chosen (or we already clicked the option) → Afficher les N résultats.
    if (sortReady) {
      const applyButton = findApplyFilterButton(elements);
      if (applyButton && notAvoided(applyButton)) {
        return {
          type: 'click',
          ref: String(applyButton.ref),
          why: 'Afficher les résultats filtrés',
          confidence: 0.97,
          source: 'shopping_heuristic',
        };
      }
      // Selected but Afficher missing/covered — do not re-click the radio.
      if (isRequestedSortSelected(elements, sortDirection)) {
        return null;
      }
    }

    // BOULANGER: facet sort chrome (Trier par / radios) stays in the DOM with
    // 0×0 rects while the filter popin is closed. Clicking them yields a false
    // opened_container then ask (sid ve0isr). Open Filtrer first.
    if (!isFilterPanelOpen(elements)) {
      const filterButton = findFilterButton(elements);
      if (filterButton && notAvoided(filterButton)) {
        return {
          type: 'click',
          ref: String(filterButton.ref),
          why: 'Ouvrir le panneau de filtres (contient le tri)',
          confidence: 0.9,
          source: 'shopping_heuristic',
        };
      }
    }

    // FIRST: click the stamped sort radio even if parent <details> looks closed.
    // Actuator opens closed details (opened_container) before selecting — sid 1t28vd
    // looped on "Ouvrir Trier par" while ref 16 was already stamped.
    // Skip re-click when we already chose this option (next step is Afficher).
    const radio = findVisiblePriceSortRadio(elements, sortDirection, {
      allowClosed: true,
    });
    if (
      radio &&
      notAvoided(radio) &&
      !historyChoseSortOption(history, elements, sortDirection)
    ) {
      return {
        type: 'click',
        ref: String(radio.ref),
        why:
          sortDirection === 'desc'
            ? 'Choisir Prix décroissant'
            : 'Choisir Prix croissant',
        confidence: 0.98,
        source: 'shopping_heuristic',
      };
    }

    const sortControl = findPriceSortControl(elements, sortDirection);
    if (sortControl && notAvoided(sortControl)) {
      return {
        type: 'click',
        ref: String(sortControl.ref),
        why:
          sortDirection === 'desc'
            ? 'Trier du plus cher au moins cher'
            : 'Trier du moins cher au plus cher',
        confidence: 0.97,
        source: 'shopping_heuristic',
      };
    }

    // ONLY if no stamped radio/option yet — open the menu.
    // Never re-open after opened_container or a silent click on the same opener.
    const openerCandidate =
      findClosedSortDetailsOpener(elements, sortDirection) ||
      findSortDropdownNeedsOpening(elements, sortDirection);
    const alreadyTriedOpen = (history || []).some(
      (step) =>
        step &&
        step.type === 'click' &&
        (step.effect === 'opened_container' ||
          (step.effect === 'no_effect' &&
            openerCandidate &&
            String(step.ref) === String(openerCandidate.ref)))
    );
    if (!openedSort && !alreadyTriedOpen) {
      if (openerCandidate && notAvoided(openerCandidate)) {
        const isClosedOpener = !!findClosedSortDetailsOpener(elements, sortDirection);
        return {
          type: 'click',
          ref: String(openerCandidate.ref),
          why: isClosedOpener ? 'Ouvrir Trier par' : 'Ouvrir le menu Trier par',
          confidence: isClosedOpener ? 0.97 : 0.86,
          source: 'shopping_heuristic',
        };
      }
    }
    
    // DON'T TRY TO OPEN AN ALREADY-OPEN MENU.
    // When the sort control isn't found but options ARE visible (role=option,
    // role=menuitem, role=radio, or text matches sort labels), the menu is already open.
    // Clicking the menu button again would close it. Instead, return null and
    // let the planner choose among the visible options.
    // Detection ignores avoidRefs — a covered opener must not hide that radios exist.
    const hasVisibleSortOptions = elements.some((el) => {
      if (!el || isClosedDetailsContent(el)) return false;
      const text = normalizeIdentifier(elementText(el));
      if (!text) return false;
      // Filter chrome is not an open sort menu.
      if (/\bfiltr/.test(text)) return false;
      
      // Check for role-based menu items (strict check)
      if (el.role === 'option' || el.role === 'menuitem' || el.role === 'radio') {
        // Must mention "prix" or "price" or one of the sort directions
        if (/\bprix\b|\bprice\b/.test(text)) return true;
        if (SORT_LABEL_RE.asc.test(text) || SORT_LABEL_RE.desc.test(text)) return true;
      }
      
      // BROADENED DETECTION: Check for clickable elements with sort keywords
      // even if they don't have explicit role attributes (Fnac.com pattern).
      // Must be clickable (button, link, or interactive) AND match sort patterns.
      const tag = String(el.tag || '').toLowerCase();
      const isClickable = (tag === 'button' || tag === 'a' || tag === 'li' || el.clickable);
      
      if (isClickable && !isProductLink(el)) {
        // Look for specific sort direction keywords combined with "prix"
        if (SORT_LABEL_RE.asc.test(text) && /\bprix\b/.test(text)) return true;
        if (SORT_LABEL_RE.desc.test(text) && /\bprix\b/.test(text)) return true;
        // Also detect just the direction words in a sort context
        if (/\bprix\s*(croissant|decroissant)\b/.test(text)) return true;
      }
      
      return false;
    });
    
    // Check if sort menu ("Trier par") exists but needs opening
    const hasSortMenu = elements.some((el) => {
      if (!el) return false;
      const text = normalizeIdentifier(elementText(el));
      return text && SORT_MENU_RE.test(text);
    });
    
    // BOULANGER PATTERN: Filter button opens a panel with sort controls.
    // When we need to sort but don't see sort controls OR the sort menu,
    // look for a "Filtrer" button that likely contains the sort panel.
    // Never click Filtrer when the panel is already open (no_effect / toggle).
    if (!openedSort && !hasVisibleSortOptions && !hasSortMenu && !isFilterPanelOpen(elements)) {
      const filterButton = findFilterButton(elements);
      if (filterButton && notAvoided(filterButton)) {
        return {
          type: 'click',
          ref: String(filterButton.ref),
          why: 'Ouvrir le panneau de filtres (contient le tri)',
          confidence: 0.82,
          source: 'shopping_heuristic',
        };
      }
    }
    
    // Two-step: open « Trier » / « Tri » when the direction option is hidden
    // BUT ONLY IF the menu is not already open — and never after opened_container.
    if (!openedSort && !hasVisibleSortOptions) {
      const menu = findSortMenuControl(elements);
      if (menu && notAvoided(menu)) {
        return {
          type: 'click',
          ref: String(menu.ref),
          why: 'Ouvrir le menu de tri',
          confidence: 0.8,
          source: 'shopping_heuristic',
        };
      }
    }
  }

  // 1b) Brand / marque facet — stay on results: Filtrer → Marque → brand → Afficher.
  if (brand && onResults && !urlAlreadyHasBrand(pageUrl, brand)) {
    const brandOption = findBrandOption(elements, brand, { allowClosed: true });
    const brandNorm = normalizeIdentifier(brand);
    const historyChoseBrand = (history || []).some((step) => {
      if (!step || step.type !== 'click' || step.ok === false || step.ref == null) {
        return false;
      }
      if (brandOption && String(step.ref) === String(brandOption.ref)) return true;
      // Ref may change after re-stamp — match any prior click on a brand-like node.
      const prev = (elements || []).find((el) => el && String(el.ref) === String(step.ref));
      if (!prev) return false;
      const t = normalizeIdentifier(elementText(prev));
      return !!(t && brandMatches(t, brandNorm));
    });

    if (isRequestedBrandSelected(elements, brand) || historyChoseBrand) {
      const applyButton = findApplyFilterButton(elements);
      if (applyButton && notAvoided(applyButton)) {
        return {
          type: 'click',
          ref: String(applyButton.ref),
          why: 'Afficher les résultats filtrés',
          confidence: 0.97,
          source: 'shopping_heuristic',
        };
      }
      if (isRequestedBrandSelected(elements, brand)) {
        return null;
      }
    }

    // Open Filtrer first when the sheet is closed (same page — never navigate away).
    if (!isFilterPanelOpen(elements)) {
      const filterButton = findFilterButton(elements);
      if (filterButton && notAvoided(filterButton)) {
        return {
          type: 'click',
          ref: String(filterButton.ref),
          why: 'Ouvrir le panneau de filtres (contient la marque)',
          confidence: 0.9,
          source: 'shopping_heuristic',
        };
      }
    }

    const brandOnScreen = !!(brandOption && elementHasOnScreenBox(brandOption));
    const marqueOpener = findMarqueOpener(elements, brand);
    const alreadyTriedMarque = (history || []).some(
      (step) =>
        step &&
        step.type === 'click' &&
        marqueOpener &&
        String(step.ref) === String(marqueOpener.ref) &&
        step.effect === 'opened_container'
    );

    // Brand row not visible yet → open Marque accordion (checkbox / list lives inside).
    if (
      !brandOnScreen &&
      marqueOpener &&
      notAvoided(marqueOpener) &&
      !alreadyTriedMarque
    ) {
      return {
        type: 'click',
        ref: String(marqueOpener.ref),
        why: 'Ouvrir le filtre Marque',
        confidence: 0.92,
        source: 'shopping_heuristic',
      };
    }

    // Choose the brand (checkbox, radio, list option, facet link, …).
    if (brandOption && notAvoided(brandOption) && !historyChoseBrand) {
      return {
        type: 'click',
        ref: String(brandOption.ref),
        why: `Choisir la marque « ${brand} »`,
        confidence: 0.97,
        source: 'shopping_heuristic',
      };
    }

    // Panel open, still no option stamped — keep trying Marque once.
    if (
      isFilterPanelOpen(elements) &&
      marqueOpener &&
      notAvoided(marqueOpener) &&
      !alreadyTriedMarque
    ) {
      return {
        type: 'click',
        ref: String(marqueOpener.ref),
        why: 'Ouvrir le filtre Marque',
        confidence: 0.88,
        source: 'shopping_heuristic',
      };
    }
  }

  // Do not re-bootstrap search when already on a results URL.
  if (looksLikeResultsUrl(pageUrl)) {
    return null;
  }

  // 2) Known shop templates (Fnac SearchResult) — prefer URL navigate over
  // typing a fragile header ref. `search_general` used to return null when a
  // field existed (directory guard), which left the planner to type →
  // ref_not_found after clutter inject.
  const templateUrlEarly = searchUrlForSite(targetSite || pageUrl, query);
  if (
    query &&
    templateUrlEarly &&
    steps < 6 &&
    !searchSubmitted &&
    !looksLikeResultsUrl(pageUrl)
  ) {
    return {
      type: 'navigate',
      url: templateUrlEarly,
      why: `Recherche directe « ${query} »`,
      confidence: 0.93,
      source: 'shopping_heuristic',
    };
  }

  // 3) Search bootstrap — type the authorised query, then Enter / submit / URL.
  //
  // Directory tasks (Wikipedia, search_general, search_professional) keep an
  // empty header searchbox on result/article pages; device-side re-bootstrap
  // would send the user back to search. So they never TYPE here.
  //
  // THEY MAY STILL SUBMIT, and that distinction is the fnac.com fix. That run
  // arrived as `search_general` — a shop, classified as a directory — so this
  // returned null outright and left the whole flow to the planner, which then
  // proposed `type` into an already-filled box four times running, each time
  // claiming a value it is never shown was wrong.
  //
  // What separates the two cases is not the task name, it is the page in front
  // of us: Wikipedia's header box on an article is EMPTY, and fnac's is FILLED
  // with the query the agent just typed. `field.filled` is that observation, so
  // the guard below keys on it rather than on how Agent 5 labelled the request.
  const typeBootstrapAllowed = !(directoryShaped && !shoppingShaped);

  if (query && steps < 6 && !searchSubmitted) {
    const boundRef = boundRefForValue(bindings, query);

    let field = null;
    if (boundRef) {
      field = elementByRef(elements, boundRef);
    }
    if (!field) {
      field = findSearchField(elements);
    }
    // If binding exists but points elsewhere than findSearchField, keep binding.
    if (boundRef && field && String(field.ref) !== String(boundRef)) {
      const boundEl = elementByRef(elements, boundRef);
      if (boundEl) field = boundEl;
    }

    const alreadyTyped =
      queryTyped || historyHasTypeQuery(history, query) || !!(field && field.filled);

    if (field && !alreadyTyped) {
      if (!typeBootstrapAllowed) return null;
      return {
        type: 'type',
        ref: String(field.ref),
        text: query,
        why: `Rechercher « ${query} »`,
        confidence: 0.9,
        source: 'shopping_heuristic',
      };
    }

    // A directory task may only submit a box that is filled RIGHT NOW. On a
    // Wikipedia article the header box is empty and `alreadyTyped` is true only
    // because the history remembers the original search — submitting there would
    // re-run it. `field.filled` is what tells the two apart.
    if (field && alreadyTyped && !typeBootstrapAllowed && !field.filled) {
      return null;
    }

    if (field && alreadyTyped) {
      // Prefer Enter on the field before any free click (avoids « Trouver mon
      // magasin »). Filtered submit click is second; Fnac template URL is last.
      if (!historyHasSearchSubmit(history)) {
        return {
          type: 'submit',
          ref: String(field.ref),
          why: 'Lancer la recherche',
          confidence: 0.9,
          source: 'shopping_heuristic',
          pressEnter: true,
        };
      }

      const submit = findSearchSubmit(elements, field.ref);
      if (submit) {
        return {
          type: 'click',
          ref: String(submit.ref),
          why: 'Lancer la recherche',
          confidence: 0.88,
          source: 'shopping_heuristic',
        };
      }

      const templateUrl = searchUrlForSite(targetSite || pageUrl, query);
      if (templateUrl && !looksLikeResultsUrl(pageUrl)) {
        return {
          type: 'navigate',
          url: templateUrl,
          why: `Recherche directe « ${query} »`,
          confidence: 0.92,
          source: 'shopping_heuristic',
        };
      }

      return {
        type: 'submit',
        ref: String(field.ref),
        why: 'Lancer la recherche',
        confidence: 0.8,
        source: 'shopping_heuristic',
        pressEnter: true,
      };
    }

    // No usable field on a known shop: jump to the results template.
    if (!field) {
      const templateUrl = searchUrlForSite(targetSite || pageUrl, query);
      if (templateUrl) {
        return {
          type: 'navigate',
          url: templateUrl,
          why: `Recherche directe « ${query} »`,
          confidence: 0.9,
          source: 'shopping_heuristic',
        };
      }
    }

    // No usable field: jump straight to a known results URL when available.
    if (alreadyTyped || queryTyped) {
      const templateUrl = searchUrlForSite(targetSite || pageUrl, query);
      if (templateUrl && !looksLikeResultsUrl(pageUrl)) {
        return {
          type: 'navigate',
          url: templateUrl,
          why: `Recherche directe « ${query} »`,
          confidence: 0.9,
          source: 'shopping_heuristic',
        };
      }
    }
  }

  return null;
}

/**
 * Soften follow-up typos so "moins couteaux" still means cheapest.
 */
function normalizeShoppingFollowUp(text) {
  let out = String(text || '').trim();
  if (!out) return out;
  out = out.replace(/\bcouteaux\b/gi, 'coûteux');
  out = out.replace(/\bcouteux\b/gi, 'coûteux');
  // Common STT / typo: flitrer → filtrer (still keep « marque X » detectable).
  out = out.replace(/\bflitrer?\b/gi, 'filtrer');
  out = out.replace(/\bflitre[rs]?\b/gi, 'filtre');
  return out;
}

/**
 * Whether a successful action means "search was launched" — planner or heuristic.
 * Used so Wikipedia/directory sessions do not re-bootstrap after a result opens.
 */
function marksSearchSubmitted(action, result, snapshot = null) {
  if (!result?.ok || !action) return false;
  if (action.type === 'submit') {
    // Enter with an explicit no_effect must NOT lock the session — Fnac often
    // needs the filtered click or the SearchResult template as a follow-up.
    if (result.effect === 'no_effect' && result.changed !== true) return false;
    if (looksLikeResultsUrl(snapshot?.url)) return true;
    return true;
  }
  if (action.type === 'navigate' && action.source === 'shopping_heuristic') {
    return looksLikeResultsUrl(action.url);
  }
  if (action.type !== 'click') return false;
  const why = String(action.why || '');
  if (/lancer la recherche|soumettre|submit|rechercher|search|recherche directe/i.test(why)) {
    return true;
  }
  const target = (snapshot?.elements || []).find(
    (el) => String(el?.ref) === String(action.ref)
  );
  if (!target) return false;
  const haystack = `${target.label || ''} ${target.name || ''} ${target.type || ''}`;
  return /recherch|search\b|lancer\s+la\s+recherche/i.test(haystack) || target.type === 'submit';
}

/**
 * Shared search-progress signal for the agent loop and sub-goal tracker.
 */
function markSearchProgress(action, result, snapshot = null) {
  return marksSearchSubmitted(action, result, snapshot);
}

module.exports = {
  detectCheapestIntent,
  detectPriceSortIntent,
  detectBrandFilterIntent,
  urlAlreadyHasRequestedSort,
  findSearchField,
  findSearchSubmit,
  findCheapestSortControl,
  findPriceSortControl,
  findSortMenuControl,
  findSortDropdownNeedsOpening,
  findVisiblePriceSortRadio,
  findClosedSortDetailsOpener,
  findApplyFilterButton,
  findBrandOption,
  findMarqueOpener,
  isRequestedSortSelected,
  isRequestedBrandSelected,
  isFilterPanelOpen,
  isProductLink,
  suggestShoppingAction,
  normalizeShoppingFollowUp,
  isFacetControl,
  marksSearchSubmitted,
  markSearchProgress,
  searchUrlForSite,
  looksLikeResultsUrl,
  urlAlreadyHasBrand,
  STORE_LOCATOR_RE,
  SEARCH_SUBMIT_RE,
};
