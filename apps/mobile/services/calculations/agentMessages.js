/**
 * NAVI — what the user is told when the agent cannot continue.
 *
 * WHY THIS IS ITS OWN MODULE. These two functions decide the only sentences a
 * user ever sees about a failure, and they are the last line between an internal
 * diagnostic and a person. That makes them exactly the code that needs
 * asserting — and until now it could not be. They lived in `NaviBrowserAgent`,
 * which imports through the `@/` alias, so `npm run check` (bare node, no
 * bundler) could not load them. The file even carried an
 * `export { planFailureMessage }` marked "exported for checks" against a check
 * that was impossible to write.
 *
 * THE FAILURE THEY EXIST TO PREVENT. A French user, on a French UI, read:
 *
 *     Navi n'a pas pu planifier l'étape suivante :
 *     Page snapshot exceeds 400 interactive elements.
 *
 * — a FastAPI `detail` string, in English, about an internal element cap, read
 * aloud by a French TTS voice. Server text must never reach the surface. Every
 * branch below returns copy written for a person, and the fallback is a fixed
 * sentence rather than the error's own message.
 *
 * THE OTHER HALF OF THE RULE: name the real cause when it is known. « le script
 * n'a pas répondu » was shown for a page that had returned HTTP 503 —
 * technically true, actively misleading, and it blames Navi for a site being
 * down.
 */

/**
 * Copy for a page the agent could not read.
 *
 * @param {object|null} snapshot         what came back, or null on silence
 * @param {object|null} navigationError  `{status, description}` from the host's
 *                                       own `onHttpError`, when the load failed
 */
function unreadPageMessage(snapshot, navigationError = null) {
  if (navigationError) {
    const { status, description } = navigationError;
    if (status && status >= 500) {
      return `Le site a répondu « erreur ${status} ». Ce n’est pas vous — réessayez dans un moment.`;
    }
    if (status === 404) {
      return 'Cette page n’existe pas (erreur 404). Voulez-vous que je revienne en arrière ?';
    }
    if (navigationError.botBlocked || status === 403) {
      return (
        'Le site bloque l’accès automatisé (erreur 403). ' +
        'Vous pouvez continuer à la main, ou réessayer après avoir débloqué la page.'
      );
    }
    if (status && status >= 400) {
      return `Le site a refusé la page (erreur ${status}). Vous pouvez continuer à la main.`;
    }
    // A transport failure with no status. `description` comes from the WebView,
    // not from a server, and is the one place a non-French token can appear —
    // parenthesised so it reads as a note rather than as the message.
    return `La page ne s’est pas chargée${description ? ` (${description})` : ''}. Vous pouvez réessayer.`;
  }

  if (!snapshot) {
    return (
      'Navi n’a pas pu se brancher sur cette page (le script n’a pas répondu). ' +
      'Vous pouvez continuer à la main.'
    );
  }
  if (snapshot.error) {
    return (
      'Navi a vu la page mais n’a pas pu en lire les boutons. ' +
      'Vous pouvez continuer à la main.'
    );
  }
  return 'Navi n’arrive pas à lire cette page. Vous pouvez continuer à la main.';
}

/**
 * Copy for a failed `/browser/plan` call.
 *
 * NOTE THE FALLBACK. It is a fixed sentence, NOT `error.message`. That one
 * substitution is what put an English FastAPI `detail` in front of a user, and
 * any future branch added here must keep the same discipline: map the status,
 * never forward the string.
 */
function planFailureMessage(error) {
  const message = String(error?.message || '');
  const status = error?.status;

  if (message.includes('Timeout') || message === 'Timeout') {
    return (
      'La planification a pris trop de temps. ' +
      'La page est toujours là — vous pouvez continuer à la main ou réessayer.'
    );
  }
  // 413: the device sent a snapshot bigger than the server accepts. With the
  // element cap in place this should be unreachable, so it is kept as a
  // backstop with copy that says something the user can act on.
  if (status === 413) {
    return (
      'Cette page est trop dense pour que Navi la lise d’un coup. ' +
      'Vous pouvez continuer à la main, ou reformuler plus simplement.'
    );
  }
  if (status && status >= 500) {
    return (
      'Le serveur de planification est indisponible pour le moment. ' +
      'La page n’a pas été laissée à moitié — vous pouvez continuer à la main.'
    );
  }
  if (status && status >= 400) {
    return (
      'Navi n’a pas pu planifier l’étape suivante. ' +
      'La page est toujours là — vous pouvez continuer à la main.'
    );
  }
  if (error?.retryable && !status) {
    return 'Le réseau a coupé. Navi s’arrête — la page n’a pas été laissée à moitié sans le dire.';
  }
  return (
    'Navi n’a pas pu planifier l’étape suivante. ' +
    'La page est toujours là — vous pouvez continuer à la main.'
  );
}

/**
 * Copy for a planner `why` string before it reaches the status bar / TTS.
 *
 * The planner used to surface `ref inconnu: 'query'` verbatim. Map known
 * technical patterns to French the user can act on; leave already-friendly
 * French alone.
 */
function actionStatusMessage(why) {
  const raw = String(why || '').trim();
  if (!raw) return 'Navi attend que la page se stabilise…';

  const lower = raw.toLowerCase();
  if (lower.includes('ref inconnu') || /\bref\b/.test(lower) && lower.includes('inconnu')) {
    return (
      'Je ne trouve pas le bon champ ou bouton sur cette page. ' +
      'Navi réessaie après mise à jour de l’écran.'
    );
  }
  if (lower.includes('stale') || lower.includes('élément obsolète')) {
    return 'La page a changé. Navi regarde à nouveau.';
  }
  // Already written for a person — pass through, but never echo English tells.
  for (const tell of ['undefined', 'null', 'Error:', 'Traceback', 'ValueError']) {
    if (raw.includes(tell)) {
      return 'Navi réessaie sur cette page…';
    }
  }
  return raw;
}

/**
 * Snapshot succeeded but stamped zero controls (CMP / closed shadow / SPA).
 * Distinct from unreadPageMessage — that one means the script never answered.
 */
function emptyPageAskMessage() {
  return (
    'Je ne vois pas les boutons de cette page. Acceptez les cookies si besoin, puis dites réessayer.'
  );
}

/**
 * Progress line for retries — short, voice-friendly.
 * @param {number} attempt
 * @param {number} attemptMax
 * @param {string} hint what changed / what Navi tries
 */
function progressAttemptMessage(attempt, attemptMax, hint) {
  const n = Math.max(1, Number(attempt) || 1);
  const max = Math.max(n, Number(attemptMax) || n);
  const what = String(hint || 'Navi réessaie…').trim();
  return `Tentative ${n}/${max} — ${what}`;
}

/**
 * Manual handoff / stall ask — reason + optional field + recovery.
 * @param {{ reason?: string, fieldLabel?: string|null, lastActionType?: string|null }} [opts]
 */
function stallAskMessage({
  reason = 'repeat',
  fieldLabel = null,
  lastActionType = null,
} = {}) {
  let head =
    'Navi a besoin de vous : la même action ne fait pas avancer la page.';
  if (reason === 'covered') {
    head =
      'Navi a besoin de vous : un élément masque le bouton ou le lien. Fermez la pub ou le bandeau cookies, puis dites Continuer.';
  } else if (reason === 'stuck') {
    head = 'Navi a besoin de vous : la recherche ne progresse plus.';
  } else if (reason === 'empty_page') {
    head = 'Navi a besoin de vous : aucun bouton n’est visible sur cette page.';
  }
  // Only name a field when the stall was about filling one — never after a
  // covered click (that used to invent « Remplissez Chercher »).
  const mayNameField =
    reason !== 'covered' &&
    (lastActionType === 'type' || lastActionType === 'select' || lastActionType === 'openAndPick');
  const field =
    mayNameField && fieldLabel
      ? ` Remplissez « ${String(fieldLabel).slice(0, 40)} » sur la page.`
      : '';
  const recovery =
    ' Dites Continuer ou Réessaie autrement quand vous êtes prêt.';
  return `${head}${field}${recovery}`;
}

/** Soft remaining-work hint (no fake clocks). */
function remainingStepsHint(steps, stepBudget) {
  const s = Number(steps) || 0;
  const b = Number(stepBudget) || 0;
  if (s <= 0 || b <= 0) return null;
  const left = b - s;
  if (left <= 0) return null;
  if (left <= 3) return 'Encore quelques étapes…';
  return null;
}

module.exports = {
  planFailureMessage,
  unreadPageMessage,
  actionStatusMessage,
  emptyPageAskMessage,
  progressAttemptMessage,
  stallAskMessage,
  remainingStepsHint,
};
