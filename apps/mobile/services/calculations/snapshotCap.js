/**
 * Cap the element list sent to `/browser/plan`.
 *
 * The server rejects >400 with 413, then the planner only renders 60 into the
 * prompt. Sending hundreds is wasted bandwidth and a French UI that leaked
 * English "Page snapshot exceeds…" errors.
 *
 * Prefer in-viewport elements so the cap keeps what the user can see.
 */

const MAX_ELEMENTS_TO_SEND = 80;

/**
 * @param {Array<object>|null|undefined} elements
 * @param {number} [limit]
 * @returns {Array<object>}
 */
function capElementsForPlan(elements, limit = MAX_ELEMENTS_TO_SEND) {
  const list = Array.isArray(elements) ? elements : [];
  if (list.length <= limit) return list;

  const inView = [];
  const outOfView = [];
  for (const el of list) {
    if (el && el.inViewport) inView.push(el);
    else outOfView.push(el);
  }
  return [...inView, ...outOfView].slice(0, limit);
}

module.exports = {
  capElementsForPlan,
  MAX_ELEMENTS_TO_SEND,
};
