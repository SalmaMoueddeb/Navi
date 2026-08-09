/**
 * NAVI — French labels for Agent 5 task_description enums.
 *
 * Internal names (search_professional) must never appear in the transcript,
 * the dock's agent-status header, or history notes that Agent 3/5 re-read.
 */

const TASK_TRANSLATIONS = {
  buy_train_ticket: 'acheter un billet de train',
  buy_plane_ticket: "acheter un billet d'avion",
  buy_backpack: 'acheter un sac à dos',
  buy_product: 'acheter un produit',
  book_hotel: 'réserver un hôtel',
  order_food: 'commander à manger',
  search_general: 'faire une recherche',
  search_professional: 'chercher un professionnel',
  book_appointment: 'prendre rendez-vous',
  check_brand_reviews: 'vérifier les avis',
};

/**
 * @param {string|null|undefined} taskDescription
 * @returns {string} French phrase safe to show the user
 */
function frenchTaskLabel(taskDescription) {
  if (!taskDescription) return 'cette démarche';
  if (TASK_TRANSLATIONS[taskDescription]) return TASK_TRANSLATIONS[taskDescription];
  // Unknown enum: strip underscores but never invent English jargon as if it
  // were product copy. Prefer a generic phrase over "search for professional".
  return 'cette démarche';
}

module.exports = {
  TASK_TRANSLATIONS,
  frenchTaskLabel,
};
