/**
 * Local product filter / sort for session results (no new navigation).
 *
 * Mirrors backends/filters/product_filters.py so voice follow-ups like
 * "moins cher" / "sous 300€" can update the card without a planner round-trip.
 */

function toNumber(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const cleaned = String(value).replace(',', '.').replace(/[^\d.-]/g, '');
  if (!cleaned || cleaned === '-' || cleaned === '.') return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function filterByPrice(products, { min = null, max = null } = {}) {
  return (products || []).filter((p) => {
    const price = toNumber(p?.price);
    if (price == null) return true;
    if (min != null && price < min) return false;
    if (max != null && price > max) return false;
    return true;
  });
}

function filterByBrand(products, brands = []) {
  const wanted = (brands || []).map((b) => String(b).toLowerCase());
  if (!wanted.length) return products || [];
  return (products || []).filter((p) => {
    const brand = String(p?.brand || '').toLowerCase();
    const name = String(p?.name || '').toLowerCase();
    return wanted.some((b) => brand.includes(b) || name.includes(b));
  });
}

function filterByMinRating(products, minRating) {
  const min = toNumber(minRating);
  if (min == null) return products || [];
  return (products || []).filter((p) => {
    const rating = toNumber(p?.rating);
    return rating == null || rating >= min;
  });
}

function sortByPrice(products, direction = 'asc') {
  const list = [...(products || [])];
  const dir = direction === 'desc' ? -1 : 1;
  list.sort((a, b) => {
    const pa = toNumber(a?.price);
    const pb = toNumber(b?.price);
    if (pa == null && pb == null) return 0;
    if (pa == null) return 1;
    if (pb == null) return -1;
    return (pa - pb) * dir;
  });
  return list;
}

function sortByRating(products, direction = 'desc') {
  const list = [...(products || [])];
  const dir = direction === 'asc' ? 1 : -1;
  list.sort((a, b) => {
    const ra = toNumber(a?.rating) ?? 0;
    const rb = toNumber(b?.rating) ?? 0;
    return (ra - rb) * dir;
  });
  return list;
}

/**
 * Parse French follow-ups into filter/sort ops.
 * @returns {null|{filters: object, sort: string|null, label: string}}
 */
function parseFilterCommand(text) {
  const raw = String(text || '').trim().toLowerCase();
  if (!raw) return null;

  const filters = {};
  let sort = null;
  const parts = [];

  const under = raw.match(
    /(?:moins\s+de|sous|en\s+dessous\s+de|max(?:imum)?|jusqu'?a|jusqu'?à)\s*(\d+(?:[.,]\d+)?)\s*(?:€|euros?)?/
  );
  if (under) {
    filters.maxPrice = Number(under[1].replace(',', '.'));
    parts.push(`moins de ${filters.maxPrice}€`);
  }

  const over = raw.match(
    /(?:plus\s+de|au[\s-]?dessus\s+de|min(?:imum)?)\s*(\d+(?:[.,]\d+)?)\s*(?:€|euros?)?/
  );
  if (over) {
    filters.minPrice = Number(over[1].replace(',', '.'));
    parts.push(`plus de ${filters.minPrice}€`);
  }

  if (
    /\bmoins\s*(cher|couteux|coûteux|chers|cheres)\b/.test(raw) ||
    /\bprix\s*croissant\b/.test(raw) ||
    /\btri(er)?\s*(par\s*)?prix\b/.test(raw) ||
    /\bfiltre\s*(selon|par)\s*(le\s*)?prix\b/.test(raw)
  ) {
    sort = 'price_asc';
    parts.push('triés du moins cher au plus cher');
  }

  if (
    /\bplus\s*cher\b/.test(raw) ||
    /\bprix\s*decroissant\b/.test(raw) ||
    /\bprix\s*décroissant\b/.test(raw)
  ) {
    sort = 'price_desc';
    parts.push('triés du plus cher au moins cher');
  }

  if (
    /\bmieux\s*not/.test(raw) ||
    /\bmeilleure?\s*note\b/.test(raw) ||
    /\btri(er)?\s*(par\s*)?note\b/.test(raw)
  ) {
    sort = 'rating_desc';
    parts.push('triés par note');
  }

  const rating = raw.match(/(?:note|étoiles?|etoiles?)\s*(?:de\s*)?(\d(?:[.,]\d)?)/);
  if (rating) {
    filters.minRating = Number(rating[1].replace(',', '.'));
    parts.push(`note ≥ ${filters.minRating}`);
  } else if (/\b4\s*\+\b/.test(raw) || /\bau\s*moins\s*4\b/.test(raw)) {
    filters.minRating = 4;
    parts.push('note ≥ 4');
  }

  // Brand / marque follow-ups belong on the live page (Boulanger Filtrer sheet),
  // not this in-memory card re-sort. The vague « filtr… » fallback below used to
  // turn « filtrer aussi selon marque Beko » into price_asc and leave the WebView
  // untouched — user sees "Navi did nothing".
  if (/\bmarque\b|\bbrand\b|\bfabricant\b/.test(raw)) {
    if (!Object.keys(filters).length && !sort) return null;
    // Keep price/rating ops if also present, but do not invent a default sort.
  } else if (!Object.keys(filters).length && !sort) {
    if (/\bfiltr/.test(raw) || /\btri(er)?\b/.test(raw) || /\bmontre[- ]moi\b/.test(raw)) {
      // Vague filter ask — default to cheapest when results exist.
      sort = 'price_asc';
      parts.push('triés par prix');
    } else {
      return null;
    }
  }

  if (!Object.keys(filters).length && !sort) {
    return null;
  }

  return {
    filters,
    sort,
    label: parts.length ? parts.join(', ') : 'filtrés',
  };
}

function applyProductFilters(products, command) {
  if (!command) return products || [];
  let list = [...(products || [])];
  const f = command.filters || {};

  if (f.minPrice != null || f.maxPrice != null) {
    list = filterByPrice(list, { min: f.minPrice ?? null, max: f.maxPrice ?? null });
  }
  if (f.brands?.length) list = filterByBrand(list, f.brands);
  if (f.minRating != null) list = filterByMinRating(list, f.minRating);

  if (command.sort === 'price_asc') list = sortByPrice(list, 'asc');
  else if (command.sort === 'price_desc') list = sortByPrice(list, 'desc');
  else if (command.sort === 'rating_desc') list = sortByRating(list, 'desc');
  else if (command.sort === 'rating_asc') list = sortByRating(list, 'asc');

  return list;
}

/** Turn link labels from result_sample into minimal product objects. */
function productsFromResultSample(sample = [], { query = '', site = '' } = {}) {
  return (sample || [])
    .map((label, i) => {
      const name = String(label || '').trim();
      if (!name) return null;
      const priceMatch = name.match(/(\d+[.,]\d{2})\s*€?/);
      return {
        id: `sample-${i}`,
        name,
        price: priceMatch ? Number(priceMatch[1].replace(',', '.')) : null,
        query,
        site,
      };
    })
    .filter(Boolean);
}

module.exports = {
  filterByPrice,
  filterByBrand,
  filterByMinRating,
  sortByPrice,
  sortByRating,
  parseFilterCommand,
  applyProductFilters,
  productsFromResultSample,
  toNumber,
};
