/**
 * NAVI — which authorised value belongs in which box on the page.
 *
 * WHAT WAS MISSING. The agent already had both halves and never joined them. The
 * snapshot says a field is called « Ville de départ », is a text input and is
 * required; Agent 5's `parameters` say `depart = Paris`. Nothing connected the
 * two, so the planner was handed two unrelated lists and left to guess, and
 * `agentGuards` checked only that the typed text was SOME authorised value —
 * never that it was the RIGHT one for that box. `Paris` going into
 * « Destination » passed every check in the system.
 *
 * THREE OUTPUTS, EACH WITH A DIFFERENT JOB.
 *
 *   bound     value -> field. Sent to the planner as explicit guidance, and used
 *             by `checkAction` to refuse a value aimed at the wrong box.
 *   unbound   authorised values with no field that plausibly wants them. The
 *             planner may still place these; we simply have no opinion.
 *   missing   required fields no value answers. These are the questions worth
 *             asking, and they are knowable BEFORE the first click rather than
 *             discovered one blocked action at a time.
 *
 * WHY IT IS ADVISORY BY CONSTRUCTION. Label matching on arbitrary third-party
 * markup is heuristic and always will be. So a confident match constrains the
 * agent and a failure to match constrains nothing — an unrecognised layout
 * degrades to exactly today's behaviour instead of blocking a working page. The
 * `wrong_field` verdict fires only where a binding was actually derived.
 *
 * WHY IT IS PURE AND COMMONJS. `npm run check` runs under bare node — same
 * reason as `agentGuards`, with which this shares `normalizeIdentifier` so both
 * agree on what "the same word" means. That shared half lives in
 * `./textNormalize` rather than in `agentGuards`, because `agentGuards` needs
 * `boundRefForValue` from here and the two requiring each other would resolve to
 * a half-initialised module under Metro.
 */

const { normalizeIdentifier } = require('./textNormalize');

/**
 * Fields a value can be typed or selected into.
 *
 * Buttons, links and checkboxes are excluded: they are operated, not filled, and
 * binding a value to one would produce guidance the planner cannot act on.
 */
const NON_FILLABLE_INPUT_TYPES = new Set([
  'button',
  'submit',
  'reset',
  'image',
  'file',
  'checkbox',
  'radio',
  'hidden',
  'range',
  'color',
]);

/**
 * What each parameter name is called on a real form.
 *
 * French sites label in French and name their inputs in English, often on the
 * same element — « Ville de départ » with `name="from"`. Matching one spelling
 * only would bind roughly half the forms this app exists to fill.
 *
 * Keys and values are all accent-free: they are compared against
 * `normalizeIdentifier` output, which strips diacritics. An accented entry here
 * would be silently dead.
 */
const FIELD_SYNONYMS = {
  depart: ['depart', 'from', 'origine', 'origin', 'aller', 'ville de depart', 'source'],
  arrivee: ['arrivee', 'to', 'destination', 'vers', 'arrival', 'ville d arrivee'],
  date: ['date', 'jour', 'when', 'quand', 'date de depart', 'checkin', 'check in'],
  date_retour: ['retour', 'return', 'checkout', 'check out', 'date de retour'],
  query: [
    'query',
    'q',
    'recherche',
    'search',
    'chercher',
    'mot cle',
    'terme',
    'keyword',
    'specialite',
    'specialité',
    'praticien',
    'medecin',
    'médecin',
    'docteur',
    'quoi',
  ],
  search: ['search', 'recherche', 'chercher', 'query', 'q'],
  location: [
    'location',
    'ville',
    'city',
    'localisation',
    'lieu',
    'ou',
    'où',
    'where',
    'adresse',
    'region',
    'région',
    'gouvernorat',
  ],
  ville: ['ville', 'city', 'localisation', 'location', 'lieu', 'ou', 'où', 'where', 'adresse'],
  profession: [
    'profession',
    'metier',
    'métier',
    'specialite',
    'spécialité',
    'speciality',
    'specialty',
    'categorie',
    'category',
    'praticien',
    'medecin',
    'médecin',
  ],
  email: ['email', 'mail', 'courriel', 'e mail'],
  telephone: ['telephone', 'phone', 'tel', 'mobile', 'numero', 'gsm'],
  nom: ['nom', 'name', 'lastname', 'nom de famille'],
  prenom: ['prenom', 'firstname', 'first name'],
  quantite: ['quantite', 'quantity', 'nombre', 'qty', 'nb'],
  prix: ['prix', 'price', 'budget', 'montant', 'max'],
  voyageurs: ['voyageurs', 'passagers', 'passengers', 'travellers', 'guests', 'personnes'],
};

/** Every spelling that should match a given parameter key. */
function spellingsFor(key) {
  const normalized = normalizeIdentifier(key);
  const out = new Set([normalized]);

  for (const [canonical, synonyms] of Object.entries(FIELD_SYNONYMS)) {
    const all = [canonical, ...synonyms];
    if (all.includes(normalized)) {
      for (const spelling of all) out.add(spelling);
    }
  }
  return Array.from(out).filter(Boolean);
}

/** Can a value be put into this element at all? */
function isFillable(element) {
  if (!element || element.disabled) return false;
  // Never bind to a field the agent is forbidden to fill. Offering the planner a
  // password box as a destination is an invitation it should never receive.
  if (element.sensitive) return false;

  const tag = String(element.tag || '').toLowerCase();
  if (tag === 'textarea' || tag === 'select') return true;
  if (tag !== 'input') {
    // Div-as-input, via role. Rare but common enough on booking sites.
    const role = String(element.role || '').toLowerCase();
    return role === 'combobox' || role === 'searchbox' || role === 'textbox';
  }

  const type = String(element.type || 'text').toLowerCase();
  return !NON_FILLABLE_INPUT_TYPES.has(type);
}

/**
 * Site-wide chrome (newsletter signup, footer subscribe box, cookie form) —
 * present on nearly every page, never part of any task this agent runs, and
 * never something Agent 5's `parameters` could plausibly answer. A field
 * fitting this must never become "the question worth asking the user" no
 * matter how confidently something else on the page bound.
 *
 * Deliberately narrow: this only excludes a field from `missing` (a
 * blocking question), not from binding or being typed into — a task that
 * genuinely does want a newsletter signup filled keeps working normally.
 */
const IRRELEVANT_CHROME_RE = /newsletter|infolettre|abonn|subscribe|cookie/i;

function isSiteChrome(element) {
  const joined = `${element.name || ''} ${element.label || ''} ${element.placeholder || ''}`;
  return IRRELEVANT_CHROME_RE.test(joined);
}

/**
 * How well does this parameter name describe this field? 0 means "not at all".
 *
 * Deliberately coarse. Three tiers is enough to rank candidates, and a finer
 * scale would imply a precision that label matching does not have.
 */
function scoreMatch(spellings, element) {
  const label = normalizeIdentifier(element.label);
  const name = normalizeIdentifier(element.name);
  // Icon-only search boxes carry no label and no name — the only hint of what
  // they want is the placeholder (« Rechercher un produit… »). Without this,
  // such a field scores 0 against every parameter and never enters
  // `field_bindings`, silently defeating anything downstream that depends on
  // a binding existing (the `<<CHAMP DE RECHERCHE>>` marker included).
  const placeholder = normalizeIdentifier(element.placeholder);
  if (!label && !name && !placeholder) return 0;

  // Price *filter* / facet inputs (Boulanger « Filtrer par Prix… ») must not
  // steal a `prix` or `query` binding — the agent then types into an empty
  // facet box instead of searching or sorting.
  const joined = `${label} ${name} ${placeholder}`;
  if (/\b(filtr|facet|fourchette|slider)\b/.test(joined)) {
    if (spellings.some((s) => s === 'prix' || s === 'price' || s === 'budget' || s === 'query')) {
      return 0;
    }
  }

  let best = 0;
  for (const spelling of spellings) {
    if (!spelling) continue;

    // The field is called exactly this.
    if (name === spelling || label === spelling || placeholder === spelling) return 3;

    // The word appears in the label, on a word boundary — « ville de depart »
    // contains « depart ». Guarded by boundaries so `date` does not match
    // `mandate`.
    const boundary = new RegExp(`(^|\\s)${spelling}($|\\s)`);
    if (boundary.test(label) || boundary.test(name) || boundary.test(placeholder)) {
      best = Math.max(best, 2);
      continue;
    }

    // A weaker containment, for names like `departureCity` that normalise to
    // `departurecity` with no separator to split on.
    if (
      spelling.length >= 4 &&
      (name.includes(spelling) || label.includes(spelling) || placeholder.includes(spelling))
    ) {
      best = Math.max(best, 1);
    }
  }
  return best;
}

/**
 * Bind authorised values to the fields that want them.
 *
 * @param {object}   input
 * @param {Array}    input.elements    snapshot elements
 * @param {object}   input.parameters  Agent 5's authorised values
 * @returns {{bound: Array, unbound: Array, missing: Array}}
 */
function bindFields({ elements = [], parameters = {} } = {}) {
  const fillable = (Array.isArray(elements) ? elements : []).filter(isFillable);

  const values = Object.entries(parameters || {}).filter(
    ([, value]) => typeof value === 'string' && value.trim()
  );

  // Score every (parameter, field) pair, then assign greedily from the best
  // match down. Greedy rather than optimal on purpose: an optimal assignment
  // would occasionally move a confident binding to satisfy a weak one, and a
  // confident binding being right matters more than the total being maximal.
  const candidates = [];
  for (const [key, value] of values) {
    const spellings = spellingsFor(key);
    for (const element of fillable) {
      const score = scoreMatch(spellings, element);
      if (score > 0) candidates.push({ key, value, element, score });
    }
  }
  candidates.sort((a, b) => b.score - a.score);

  const bound = [];
  const usedKeys = new Set();
  const usedRefs = new Set();

  for (const candidate of candidates) {
    if (usedKeys.has(candidate.key) || usedRefs.has(candidate.element.ref)) continue;
    usedKeys.add(candidate.key);
    usedRefs.add(candidate.element.ref);
    bound.push({
      key: candidate.key,
      value: candidate.value,
      ref: String(candidate.element.ref),
      label: candidate.element.label || candidate.element.name || '',
      score: candidate.score,
    });
  }

  const unbound = values
    .filter(([key]) => !usedKeys.has(key))
    .map(([key, value]) => ({ key, value }));

  // Required, unfilled, and nothing authorised answers it. These are the
  // questions worth asking — and asking them together, up front, beats
  // discovering them one blocked action at a time.
  //
  // EXCEPT SITE CHROME. A Boulanger results page's footer newsletter box is
  // `required`, unfilled, and has nothing to do with a search or a filter —
  // `bindFields` scans every fillable element on the page, not only the
  // task's own form, so it surfaced `footer__newsletter-input` as "the
  // question worth asking" after a brand filter that had already succeeded.
  // No task this agent runs ever has a parameter for "would you like to
  // subscribe", so a field that names itself that way can never legitimately
  // be what the caller above meant by "the task's own form".
  const missing = fillable
    .filter(
      (element) =>
        element.required &&
        !element.filled &&
        !usedRefs.has(String(element.ref)) &&
        !isSiteChrome(element)
    )
    .map((element) => ({
      ref: String(element.ref),
      label: element.label || element.name || '',
    }));

  return { bound, unbound, missing };
}

/**
 * The ref a value is bound to, or null when nothing was bound for it.
 *
 * Null is the advisory case and must stay distinguishable from a mismatch: no
 * binding means no opinion, and `checkAction` allows the action through.
 */
function boundRefForValue(bindings, value) {
  const normalized = normalizeIdentifier(value);
  if (!normalized) return null;
  const hit = (bindings || []).find(
    (binding) => normalizeIdentifier(binding.value) === normalized
  );
  return hit ? hit.ref : null;
}

module.exports = {
  bindFields,
  boundRefForValue,
  isFillable,
  isSiteChrome,
  scoreMatch,
  spellingsFor,
  FIELD_SYNONYMS,
};
