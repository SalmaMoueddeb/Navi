/**
 * NAVI — short digest of what was found (≤ 7 lines).
 *
 * Sources: Agent 6 `page_summary`, then `goal_progress.result_items`, then
 * `pageContext.result_sample` as a last resort.
 */

const MAX_LINES = 7;

function clampLines(text, max = MAX_LINES) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length <= max) return lines.join('\n');
  return lines.slice(0, max).join('\n');
}

function linesFromResultItems(items) {
  const list = Array.isArray(items) ? items : [];
  return list
    .map((item) => {
      if (!item || typeof item !== 'object') return '';
      const title = String(item.title || '').trim();
      const snippet = String(item.snippet || '').trim();
      if (title && snippet) return `${title} — ${snippet}`;
      return title || snippet;
    })
    .filter(Boolean)
    .slice(0, MAX_LINES);
}

/**
 * @param {{ pageSummary?: string, resultItems?: Array, task?: object, pageContext?: object }} input
 * @returns {string}
 */
function buildDigest({ pageSummary, resultItems, task = null, pageContext = null } = {}) {
  const summary = clampLines(pageSummary);
  if (summary) return summary;

  const fromGoal = linesFromResultItems(resultItems);
  if (fromGoal.length) return clampLines(fromGoal.join('\n'));

  const sample = pageContext?.result_sample || [];
  const fromSample = linesFromResultItems(
    sample.map((item) => (typeof item === 'string' ? { title: item } : item))
  );
  if (fromSample.length) return clampLines(fromSample.join('\n'));

  const site = task?.target_site ? ` sur ${task.target_site}` : '';
  return `Voici ce que j'ai trouvé${site}.`;
}

module.exports = {
  buildDigest,
  MAX_LINES,
  clampLines,
};
