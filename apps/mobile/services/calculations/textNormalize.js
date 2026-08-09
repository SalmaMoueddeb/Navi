/**
 * NAVI — what "the same word" means, in one place.
 *
 * WHY IT WAS EXTRACTED. These two functions lived in `agentGuards`, which was
 * fine until `fieldBinding` needed them — and then `agentGuards` needed
 * `fieldBinding.boundRefForValue` for the `wrong_field` verdict. That is a
 * require cycle, and under Metro a cycle resolves to a half-initialised module
 * rather than an error: one of the two files would silently see `undefined`
 * where a guard function should be. A security check that evaluates to
 * `undefined` does not throw, it just stops checking.
 *
 * So the shared half moved down here, where both can depend on it and neither
 * depends on the other. `agentGuards` re-exports both names, because they are
 * part of its public surface and several call sites import them from there.
 *
 * EVERY PATTERN MATCHED AGAINST THIS OUTPUT MUST BE WRITTEN WITHOUT ACCENTS.
 * `normalizeText` strips diacritics, so a pattern containing "déconnecter" can
 * never match anything — it is silently dead code, which on a guard list means a
 * rule that looks present and is not.
 */

function normalizeText(value) {
  return String(value == null ? '' : value)
    .toLowerCase()
    .normalize('NFD')
    // Strip accents so "résilier" and "resilier" are the same word to a guard.
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Normalize an identifier — a name, id, href or test id — for matching.
 *
 * On top of the accent and case handling, separators become spaces. Element
 * names are `snake_case`, `kebab-case` and paths, and `\bdelete\b` does NOT
 * match inside `delete_account`, because an underscore is a word character.
 * Without this, every word-boundary guard silently stopped working on exactly
 * the attribute most likely to name the dangerous action honestly.
 */
function normalizeIdentifier(value) {
  return normalizeText(value).replace(/[_\-./]+/g, ' ').replace(/\s+/g, ' ').trim();
}

module.exports = { normalizeText, normalizeIdentifier };
