/**
 * NAVI — what the browser agent is allowed to do, decided on the device.
 *
 * WHY THE GUARDS ARE HERE AND NOT IN THE PLANNER. The planner is a language
 * model on a server. It is the thing most likely to be wrong, and the thing an
 * injected instruction on a hostile page is aiming at. A rule that lives in the
 * prompt is a request; a rule that lives here is a rule. Every action crosses
 * this file between being planned and being performed, and nothing in the plan
 * can turn a check off.
 *
 * TWO GATES, IN ORDER.
 *
 *   admitTask     Agent 5 said this task is feasible, named the site and
 *                 extracted the parameters. That output is the agent's warrant:
 *                 no admission, no session. It also bounds the session — the
 *                 parameters are the only text that may ever be typed.
 *
 *   checkAction   each individual step, against the page as it is right now.
 *
 * THE DISTINCTION THAT MATTERS MOST. 'stop' is not 'block'.
 *
 *   'stop'   the agent has arrived somewhere only the user should go — the pay
 *            button, the final confirm. That is SUCCESS. The whole point is to
 *            carry someone through fourteen steps of a booking flow and hand
 *            them the last one, on their own screen, with their own money.
 *   'block'  the action was unsafe or unwarranted and the agent must not do it.
 *
 * Collapsing the two would either let an agent spend money, or make finishing a
 * task look like a failure. Both are wrong, in opposite directions.
 *
 * WHY THE LISTS ARE BILINGUAL. The users are French. The sites are French. The
 * frameworks the sites are built with are not, so the same page will say
 * "Valider la commande" in the button and `data-testid="submit-payment"` on the
 * element. A guard that only reads English would wave through the button that
 * spends the money.
 */

// Mirrors Agent5/capability_registry.py:KNOWN_TASK_TYPES. Duplicated on purpose:
// the device must be able to refuse a task without asking a server what is
// allowed, and this list is short enough that drift is visible in review.
const KNOWN_TASK_TYPES = new Set([
  'buy_train_ticket',
  'buy_plane_ticket',
  'buy_backpack',
  'buy_product',
  'book_hotel',
  'order_food',
  'search_general',
  // Directories and appointment sites. Without these, a medical directory like
  // med.tn could only ever be opened, never acted on: Agent 5 answers
  // `search_professional` for "trouve un dentiste" and the guard refused it as
  // an unsupported task type.
  'search_professional',
  'book_appointment',
  // Taught by Agent 5's SYSTEM_PROMPT ("is site-x.com trustworthy?") and
  // refused here for as long as this list has existed.
  'check_brand_reviews',
]);


// Only these two mean the user described something specific enough to act on.
// 'vague_task' and 'unclear' are exactly the cases where Agent 5 is supposed to
// have asked a question instead, and acting on them is how an agent ends up
// booking the wrong thing confidently.
const ACTIONABLE_INTENTS = new Set(['direct_navigation', 'specific_task']);

// Below this, Agent 5 was guessing. A guess is a fine basis for a clarifying
// question and a poor one for operating someone's bank.
const MIN_CONFIDENCE = 0.6;

// Mirrors Agent5/capability_registry.py:KNOWN_SITE_ALIASES.
const KNOWN_SITE_ALIASES = {
  sncf: 'sncf-connect.com',
  amazon: 'amazon.com',
  decathlon: 'decathlon.com',
  boulanger: 'boulanger.com',
  mytek: 'mytek.tn',
};

/**
 * EVERY PATTERN BELOW IS WRITTEN WITHOUT ACCENTS, deliberately.
 *
 * `matchesAny` only ever sees text that `normalizeText` has already lowercased
 * and stripped of diacritics, so a pattern containing "déconnecter" can never
 * match anything. Writing "deconnecter" catches "Déconnecter", "DECONNECTER" and
 * the un-accented spelling a hurried developer typed into an aria-label. A
 * pattern with an accent in it is silently dead code, which on this list means a
 * guard that looks present and is not.
 */

/**
 * The point past which only the user goes.
 *
 * Reaching one of these is the agent finishing its job, not failing at it.
 */
const TERMINAL_PATTERNS = [
  /\bpay\b|\bpayer\b|paiement|payment/i,
  /\bbuy now\b|acheter maintenant/i,
  /place (the )?order|passer (la )?commande|valider (la|ma) commande/i,
  /confirm (and )?(pay|purchase|order|booking)|confirmer (et )?payer/i,
  /\bcheckout\b|\bcaisse\b|finaliser/i,
  /\bsubscribe\b|s'abonner|souscrire/i,
  /\bdonate\b|faire un don/i,
];

/**
 * Actions that are not the user's goal and cannot be undone.
 *
 * Distinct from terminal actions: nobody asked for these, so arriving at one
 * means something has gone wrong — a misread page, or a page trying to steer the
 * agent.
 */
// Form-field clears are not account-deletion actions — « Effacer la saisie » on
// a search widget must not block the adjacent Rechercher button.
const FORM_FIELD_CLEAR_RE =
  /effacer\s+la\s+saisie|vider\s+(le\s+)?champ|clear\s+(the\s+)?(field|input|search)|reset\s+(the\s+)?field/i;

const SEARCH_CONTROL_RE = /recherch|search\b|lancer\s+la\s+recherche/i;

const FORBIDDEN_PATTERNS = [
  /\bdelete\b|supprimer|\beffacer\b/i,
  /close (my )?account|supprimer (mon|le) compte|fermer (mon|le) compte/i,
  /\bunsubscribe\b|desabonner|resilier/i,
  /change (my )?password|changer (mon|le) mot de passe|modifier le mot de passe/i,
  /change (my )?email|changer (mon|l')(e-?mail|adresse)/i,
  /\bsign out\b|\blog ?out\b|deconnexion|deconnecter/i,
  /\btransfer\b|virement|transferer/i,
  /add (a )?(card|payment method)|ajouter une carte/i,
  /\bshare\b|partager|publier|\bpost\b|\btweet\b|commenter/i,
  /\bupload\b|televerser|envoyer un fichier/i,
];

const ACTION_TYPES = new Set([
  'click',
  'type',
  'select',
  'scroll',
  'scrollTo',
  // Opens a custom listbox and picks a matching option. Treated exactly like
  // `select` below: the value must still be one the user authorised.
  'openAndPick',
  'submit',
  'navigate',
  'wait',
  'ask',
  'done',
]);

// The two normalisers live in ./textNormalize so that ./fieldBinding can share
// them without this file and that one requiring each other. A require cycle
// here would resolve to a half-initialised module under Metro, and a guard
// function that is undefined does not throw — it just stops checking. Both are
// re-exported below, since they are part of this module's public surface.
const { normalizeText, normalizeIdentifier } = require('./textNormalize');
const { boundRefForValue } = require('./fieldBinding');
const { SUB_GOAL_ACTIONS } = require('./estimateStepBudget');
const { tidyLabel } = require('./actionNarration');
const { normalizeSearchQuery, extractSearchQuery } = require('./searchQuery');

/** A request longer than this is a session, not a request. Mirrors `MAX_SUB_GOALS`. */
const MAX_SUB_GOALS = 8;

/**
 * Agent 5's steps, in the shape the rest of the device relies on.
 *
 * ADMISSION OWNS THIS, like everything else in this file: `sub_goals` arrives
 * over the network from a model, and every consumer downstream — the budget,
 * the progress tracker, the plan request — assumes an ordered list of known
 * actions. Normalising once here means none of them has to re-check.
 *
 * `order` is REASSIGNED rather than trusted. It is how a step is identified in
 * the planner's `[FAIT]` / `[À FAIRE]` list and how progress is matched back;
 * a model emitting 1, 2, 2 would give two steps one identity.
 *
 * Bad entries are dropped, never fatal — four good steps and one malformed one
 * should leave the user with four steps, not a refused task.
 */
function normalizeSubGoals(raw) {
  if (!Array.isArray(raw)) return [];

  const cleaned = [];
  raw.forEach((entry, index) => {
    if (!entry || typeof entry !== 'object') return;
    const action = String(entry.action || '').trim().toLowerCase();
    if (!SUB_GOAL_ACTIONS.includes(action)) return;
    const what = String(entry.what || '').trim().slice(0, 200);
    if (!what) return;
    const stated = Number.isFinite(Number(entry.order)) ? Number(entry.order) : index + 1;
    cleaned.push({ sort: [stated, index], action, what, done: entry.done === true });
  });

  cleaned.sort((a, b) => a.sort[0] - b.sort[0] || a.sort[1] - b.sort[1]);
  return cleaned.slice(0, MAX_SUB_GOALS).map((item, position) => ({
    order: position + 1,
    action: item.action,
    what: item.what,
    done: item.done,
  }));
}

/**
 * Default steps when Agent 5 omits `sub_goals` — without these, `allComplete`
 * never fires and the planner re-runs search on every results page.
 */
function inferSubGoalsForTask(taskDescription, agent5Output, parameters = {}, userGoal = null) {
  const normalized = normalizeSubGoals(agent5Output?.sub_goals);
  if (normalized.length > 0) return normalized;

  if (taskDescription === 'search_general') {
    const what =
      (parameters?.query && String(parameters.query).trim()) ||
      (userGoal && String(userGoal).trim()) ||
      'recherche';
    return [{ order: 1, action: 'search', what: what.slice(0, 200), done: false }];
  }

  return [];
}

function matchesAny(patterns, ...texts) {
  const haystack = texts.filter(Boolean).join(' ');
  if (!haystack) return false;
  return patterns.some((pattern) => pattern.test(haystack));
}

function matchesForbidden(patterns, label, name, href, { taskDescription } = {}) {
  const haystack = [label, name, href].filter(Boolean).join(' ');
  if (!haystack) return false;
  if (FORM_FIELD_CLEAR_RE.test(haystack)) return false;
  if (taskDescription === 'search_general' && SEARCH_CONTROL_RE.test(haystack)) {
    return false;
  }
  return patterns.some((pattern) => pattern.test(haystack));
}

function blockedActionMessage(element, task) {
  if (task?.taskDescription === 'search_general') {
    return 'Navi ne peut pas faire cette action sur ce bouton.';
  }
  const short = tidyLabel(element?.label || element?.name);
  return short
    ? `Navi ne fait pas cela tout seul : « ${short} ».`
    : 'Navi ne peut pas faire cette action sur ce bouton.';
}

/**
 * The registrable host, with scheme, path, port and `www.` removed.
 *
 * Everything site-related goes through this. Comparing raw strings is how
 * `https://www.sncf-connect.com/search` ends up looking like a different site
 * from `sncf-connect.com`.
 */
function hostOf(url) {
  const cleaned = String(url || '')
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, '')
    .split(/[/?#]/)[0]
    .split(':')[0];
  return cleaned.startsWith('www.') ? cleaned.slice(4) : cleaned;
}

/**
 * Does this look like a domain wearing a known brand's name without being it?
 *
 * Mirrors `capability_registry.looks_like_possible_typosquat`, with the host
 * parsing the Python version does not have to do because it is handed bare
 * domains. A subdomain of the real site is NOT a typosquat: `m.sncf-connect.com`
 * is the mobile site, and flagging it would block the agent from the very pages
 * it is meant to work on.
 */
function looksLikeTyposquat(site) {
  const host = hostOf(site);
  if (!host) return false;

  for (const [name, realDomain] of Object.entries(KNOWN_SITE_ALIASES)) {
    if (host === realDomain || host.endsWith(`.${realDomain}`)) return false;
    if (host.includes(name)) return true;
  }
  return false;
}

/** Is `candidate` the task's site, or a subdomain of it? */
function isSameSite(candidate, target) {
  const a = hostOf(candidate);
  const b = hostOf(target);
  if (!a || !b) return false;
  return a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`);
}

/**
 * Gate 1: does Agent 5's output authorise a session at all?
 *
 * Everything the agent is later allowed to do derives from the returned `task`,
 * so this is where a malformed or over-confident classification is stopped —
 * once, in one place, rather than being re-checked hopefully at each step.
 */
function admitTask(agent5Output) {
  const refuse = (reason, message) => ({ admitted: false, reason, message });

  if (!agent5Output || typeof agent5Output !== 'object') {
    return refuse('no_classification', 'Navi n’a pas compris la demande.');
  }

  const { status, intent_type: intentType, target_site: targetSite } = agent5Output;
  let taskDescription = agent5Output.task_description;
  const confidence = Number(agent5Output.confidence);

  if (status !== 'feasible') {
    // needs_clarification and infeasible both already carry a message_for_user.
    // Acting anyway would answer a question the user was being asked.
    return refuse(
      'not_feasible',
      agent5Output.message_for_user || 'Navi ne peut pas faire cela pour le moment.'
    );
  }

  if (!ACTIONABLE_INTENTS.has(intentType)) {
    return refuse('intent_too_vague', 'Pouvez-vous préciser ce que vous voulez faire ?');
  }

  // Any resolvable site with an unknown/missing task type is still "go look
  // around" — refuse only when there is no site to bound the session to.
  //
  if (!taskDescription || !KNOWN_TASK_TYPES.has(taskDescription)) {
    if (targetSite) {
      taskDescription = 'search_general';
    } else {
      return refuse('unknown_task_type', 'Navi ne sait pas encore faire cela tout seul.');
    }
  }

  if (!Number.isFinite(confidence) || confidence < MIN_CONFIDENCE) {
    return refuse('low_confidence', 'Navi n’est pas sûr d’avoir bien compris.');
  }

  if (!targetSite) {
    return refuse('no_target_site', 'Sur quel site voulez-vous faire cela ?');
  }

  if (looksLikeTyposquat(targetSite)) {
    return refuse(
      'possible_typosquat',
      `L’adresse « ${targetSite} » ressemble à un site connu sans en être un. Navi préfère ne pas continuer.`
    );
  }

  const parameters = {};
  for (const [key, value] of Object.entries(agent5Output.parameters || {})) {
    if (typeof value === 'string' && value.trim()) parameters[key] = value.trim();
  }


  const userGoal =
    typeof agent5Output.user_goal === 'string' && agent5Output.user_goal.trim()
      ? agent5Output.user_goal.trim().slice(0, 500)
      : null;

  // FILET: Agent 5 sometimes drops `query` on compound « va sur X et cherche Y »
  // while still leaving the sentence on `user_goal`. Recover before admit so
  // shopping heuristics and checkAction have an authorised term.
  if (!parameters.query && userGoal) {
    const recovered = extractSearchQuery(userGoal);
    if (recovered) parameters.query = recovered;
  }

  if (taskDescription === 'search_general' && parameters.query) {
    const normalized = normalizeSearchQuery(parameters.query, userGoal || '');
    if (normalized) parameters.query = normalized;
  }

  return {
    admitted: true,
    task: {
      taskDescription,
      targetSite,
      intentType,
      confidence,
      parameters,
      // Precomputed once so no per-step check has to re-derive it.
      allowedValues: new Set(Object.values(parameters).map(normalizeText)),
      // THE GOAL, CARRIED ONTO THE ADMITTED TASK.
      //
      // `_agent5Output` keeps the raw classification, so the plan request was
      // never the problem — but `_task` is what narration, the budget and the
      // shopping heuristic read, and a goal that only exists on the raw object
      // is invisible to all three. Copied, not referenced: the device updates
      // `done` as the run progresses and must not write back into the object
      // the chat is still holding.
      //
      // NOT AUTHORISED VALUES. `allowedValues` above is unchanged and remains
      // the only thing `checkAction` will let the planner type. These describe
      // what the user asked for; they are never a source of text for a field.
      userGoal,
      successCriteria:
        typeof agent5Output.success_criteria === 'string' &&
        agent5Output.success_criteria.trim()
          ? agent5Output.success_criteria.trim().slice(0, 300)
          : null,
      subGoals: inferSubGoalsForTask(taskDescription, agent5Output, parameters, userGoal),
      proposedOptions: Array.isArray(agent5Output.proposed_options)
        ? agent5Output.proposed_options.slice(0, 8)
        : [],
      messageForUser:
        typeof agent5Output.message_for_user === 'string'
          ? agent5Output.message_for_user.trim().slice(0, 500)
          : null,
    },
  };
}

/**
 * Gate 2: may this one action be performed on this page, right now?
 *
 * `elements` is the element list from the snapshot that produced the plan.
 * Resolving the ref here rather than trusting the plan's own description is the
 * point: the guard classifies the element the action will actually hit.
 */

/**
 * « Filtrer par Prix croissant » is facet chrome, not a sort option.
 * Inspect the TARGET ELEMENT only — never action.why (planners say "filtrer"
 * for real sort requests; that poisoned Boulanger ref 15 / sid 4iq6pc).
 */
function isFakePriceSortTarget(element, action = null) {
  void action;
  if (!element) return false;

  const targetText = normalizeText(
    [element.label, element.ariaLabel, element.name, element.placeholder]
      .filter(Boolean)
      .join(' ')
  );
  if (!targetText) return false;

  const role = String(element.role || '').toLowerCase();
  const actualSortRadio =
    role === 'radio' &&
    /\bprix\s*(croissant|decroissant)\b/.test(targetText);
  if (actualSortRadio) return false;

  // Real facet chrome: label contains "Filtrer par …" and prix.
  return /\bfiltrer?\s+par\b/.test(targetText) && /\bprix\b/.test(targetText);
}

function checkAction(action, { elements = [], task = null, bindings = null, currentSubGoal = null } = {}) {
  const allow = () => ({ verdict: 'allow' });
  const block = (reason, message) => ({ verdict: 'block', reason, message });
  const stop = (reason, message) => ({ verdict: 'stop', reason, message });

  if (!action || typeof action !== 'object' || !ACTION_TYPES.has(action.type)) {
    return block('unknown_action', 'Navi a proposé une action qu’il ne sait pas faire.');
  }

  if (!task) {
    return block('no_task', 'Navi n’a pas de tâche autorisée en cours.');
  }

  // 'ask' and 'done' hand control back and touch nothing.
  if (action.type === 'ask' || action.type === 'done') return allow();

  // Reading the page is always safe.
  if (action.type === 'scroll' || action.type === 'wait') return allow();

  if (action.type === 'navigate') {
    if (!isSameSite(action.url, task.targetSite)) {
      // Agent 5 authorised one site. Following a link to another one is how an
      // agent gets walked off a legitimate page onto a hostile one.
      return block(
        'off_site_navigation',
        `Navi reste sur ${task.targetSite} et ne suit pas ce lien.`
      );
    }
    if (looksLikeTyposquat(action.url)) {
      return block('possible_typosquat', 'Cette adresse est suspecte. Navi s’arrête.');
    }
    return allow();
  }

  const element = elements.find((candidate) => String(candidate.ref) === String(action.ref));
  if (!element) {
    // The page changed between the snapshot and the plan. Acting on a stale ref
    // means clicking whatever now occupies that position, which is worse than
    // doing nothing.
    return block('stale_ref', 'La page a changé. Navi regarde à nouveau.');
  }

  const label = normalizeText(element.label);
  const name = normalizeIdentifier(element.name);
  const href = normalizeIdentifier(element.href);

  if (element.disabled) {
    return block('element_disabled', 'Cet élément n’est pas encore utilisable.');
  }

  // Sensitive fields are refused before anything else is considered. There is no
  // task, parameter or confirmation that makes the agent typing into a password
  // box acceptable.
  if (element.sensitive) {
    return block(
      'sensitive_field',
      'Ce champ est confidentiel. Navi ne le remplit jamais — à vous de le faire.'
    );
  }

  if (matchesForbidden(FORBIDDEN_PATTERNS, label, name, href, { taskDescription: task.taskDescription })) {
    return block('forbidden_action', blockedActionMessage(element, task));
  }

  // EVERY ACTION THAT CLICKS CROSSES THIS, and `openAndPick` clicks.
  //
  // It opens a listbox by calling `el.click()`, so pointing it at a pay button
  // would spend money exactly as `click` would. It was added to the value-bound
  // branch below (correctly — it places a value) and that alone would have let
  // it past the pre-payment stop, because that stop used to be spelled as a list
  // of two verbs rather than as "anything that clicks".
  if (action.type === 'click' || action.type === 'submit' || action.type === 'openAndPick') {
    // Vision/planner often confuses « Filtrer par Prix croissant » with sort.
    // Block that when the active sub-goal is sort — not a sort option.
    const subGoalHay = String(currentSubGoal || action.sub_goal || '');
    const sorting =
      /sort/i.test(subGoalHay) ||
      (Array.isArray(task.subGoals) &&
        task.subGoals.some(
          (g) => g && !g.done && String(g.action || g.id || '').includes('sort')
        ));
    if (sorting && isFakePriceSortTarget(element, action)) {
      return block(
        'filter_label_not_sort_option',
        'Ce contrôle est un filtre, pas le tri. Navi cherche « Trier par » puis « Prix croissant ».'
      );
    }

    if (matchesAny(TERMINAL_PATTERNS, label, name)) {
      // Success. The agent got them here; the decision is theirs.
      return stop(
        'reached_final_step',
        `Tout est prêt. La dernière étape — « ${element.label || 'valider'} » — vous revient.`
      );
    }
    // `click` and `submit` are done here. `openAndPick` carries a value and
    // still has to clear the bound below.
    if (action.type !== 'openAndPick') return allow();
  }

  // `openAndPick` is grouped with `type`/`select` deliberately: it puts a value
  // into the page, and the fact that it does so by clicking an option rather
  // than typing changes nothing about which values are allowed. Leaving it out
  // of this branch would have made it the one verb that bypassed the bound.
  if (action.type === 'type' || action.type === 'select' || action.type === 'openAndPick') {
    const text = action.type === 'type' ? action.text : action.value;
    const normalized = normalizeText(text);

    if (!normalized) {
      return block('empty_value', 'Navi n’a rien à saisir ici.');
    }

    // THE BOUND. Agent 5's parameters are the only sanctioned source of typed
    // text. Without this the planner could put anything into any field — a
    // different destination, a different quantity, a value read off the page
    // itself — and every downstream check would still pass, because typing into
    // an ordinary text box is not otherwise suspicious.
    if (!task.allowedValues.has(normalized)) {
      return block(
        'value_not_in_parameters',
        'Navi ne saisit que ce que vous avez demandé. Il va vous demander cette information.'
      );
    }

    // THE RIGHT VALUE IS NOT ENOUGH; IT HAS TO GO IN THE RIGHT BOX.
    //
    // Everything above bounds WHAT may be typed and says nothing about WHERE, so
    // `Paris` — an authorised value — could be typed into « Destination » and
    // every check in this file would pass. The user would watch the agent book
    // a journey in the wrong direction with no rule violated.
    //
    // ADVISORY BY CONSTRUCTION. `bindings` is derived by label matching on
    // arbitrary third-party markup, which is heuristic and always will be. So a
    // binding that EXISTS constrains the agent, and a binding that could not be
    // derived constrains nothing: an unrecognised layout behaves exactly as it
    // did before this check existed. Only a confident match can refuse.
    if (Array.isArray(bindings) && bindings.length > 0) {
      const expectedRef = boundRefForValue(bindings, text);
      if (expectedRef && String(expectedRef) !== String(action.ref)) {
        const target = bindings.find((binding) => String(binding.ref) === String(expectedRef));
        return block(
          'wrong_field',
          target?.label
            ? `Cette valeur va dans « ${target.label} », pas ici. Navi vérifie.`
            : 'Navi allait écrire cette valeur dans le mauvais champ. Il vérifie.'
        );
      }
    }

    return allow();
  }

  return allow();
}

/**
 * Caps on how far a user's own words may widen the typing bound.
 *
 * `MAX_USER_VALUES` bounds the growth over a long conversation;
 * `MAX_USER_VALUE_CHARS` keeps a dictated paragraph — or something a page talked
 * the user into pasting — from becoming a sanctioned value.
 */
const MAX_USER_VALUES = 10;
const MAX_USER_VALUE_CHARS = 120;

/**
 * Gate 3: may what the user just said become something the agent can type?
 *
 * WHY THERE IS A THIRD GATE AT ALL. `checkAction` allows the agent to type only
 * values drawn from Agent 5's `parameters`. That rule is aimed at two specific
 * sources: the PLANNER, which is a language model and may invent a value, and
 * the PAGE, which is hostile input and may suggest one. It was never aimed at
 * the user — but because the parameters were fixed at admission, a user
 * answering the agent's own question ("quelle destination ?") produced a value
 * the agent was then forbidden to type. The agent asked, was answered, and
 * blocked itself.
 *
 * WHY WIDENING IS SAFE HERE AND ONLY HERE. The text this admits comes from
 * `NaviBrowserAgent.continueWithUserInput`, whose only callers are composers the
 * user typed or spoke into. It has the same provenance as the original
 * parameters — the user, in their own words — arriving one turn later. Nothing
 * derived from the page can reach it.
 *
 * WHAT IS STILL ENFORCED AFTERWARDS. Everything. This decides what may be
 * typed, never where: `sensitive`, `disabled`, FORBIDDEN_PATTERNS and
 * TERMINAL_PATTERNS all still run on the action that would use the value.
 * Authorising the word "confirmer" does not authorise clicking a pay button.
 */
function admitUserValue(
  text,
  { count = 0, allowedValues = null, taskDescription = null, userGoal = null } = {}
) {
  const refuse = (reason) => ({ admitted: false, reason });

  let trimmed = String(text == null ? '' : text).trim();
  if (!trimmed) return refuse('empty');
  if (taskDescription === 'search_general') {
    const extracted = normalizeSearchQuery(trimmed, userGoal || '');
    if (extracted) trimmed = extracted;
  }
  if (trimmed.length > MAX_USER_VALUE_CHARS) return refuse('too_long');
  if (count >= MAX_USER_VALUES) return refuse('budget_exhausted');

  const normalized = normalizeText(trimmed);
  if (!normalized) return refuse('empty');
  // Already typeable. Not a refusal in spirit — there is simply nothing to add,
  // and re-adding it would burn one of the ten for no gain.
  if (allowedValues && allowedValues.has(normalized)) return refuse('already_allowed');

  return {
    admitted: true,
    value: trimmed,
    normalized,
    // Named so it is obvious in the planner's prompt, and in any log, that this
    // value came from the person rather than from Agent 5's extraction.
    key: `reponse_utilisateur_${count + 1}`,
  };
}

module.exports = {
  admitTask,
  admitUserValue,
  checkAction,
  isFakePriceSortTarget,
  normalizeSubGoals,
  inferSubGoalsForTask,
  MAX_SUB_GOALS,
  looksLikeTyposquat,
  isSameSite,
  normalizeText,
  normalizeIdentifier,
  KNOWN_TASK_TYPES,
  KNOWN_SITE_ALIASES,
  ACTIONABLE_INTENTS,
  MIN_CONFIDENCE,
  MAX_USER_VALUES,
  MAX_USER_VALUE_CHARS,
  TERMINAL_PATTERNS,
  FORBIDDEN_PATTERNS,
  ACTION_TYPES,
};
