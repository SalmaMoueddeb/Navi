/**
 * Session context for conversational browsing follow-ups.
 *
 * After a search, "filtre selon le prix" must refer to the last results —
 * not start a brand-new Agent 5 navigation. Timeout keeps stale shops from
 * poisoning a later unrelated turn.
 */

class NaviContextManager {
  constructor() {
    this.contextHistory = [];
    this.reset();
  }

  reset() {
    this.currentContext = {
      lastAction: null,
      lastQuery: null,
      lastResults: [],
      currentPage: null,
      currentSite: null,
      availableFilters: {},
      appliedFilters: {},
      lastInteraction: null,
      sessionId: Date.now(),
    };
  }

  updateAfterSearch(query, results, site) {
    const list = Array.isArray(results) ? results : [];
    this.currentContext.lastAction = 'search';
    this.currentContext.lastQuery = query || null;
    this.currentContext.lastResults = list;
    this.currentContext.currentSite = site || null;
    this.currentContext.availableFilters = this.detectFilters(list);
    this.currentContext.appliedFilters = {};
    this.currentContext.lastInteraction = Date.now();
  }

  updateAfterFilter(filters, filteredResults) {
    this.currentContext.lastAction = 'filter';
    this.currentContext.appliedFilters = {
      ...this.currentContext.appliedFilters,
      ...(filters || {}),
    };
    this.currentContext.lastResults = Array.isArray(filteredResults)
      ? filteredResults
      : [];
    this.currentContext.lastInteraction = Date.now();
  }

  updatePage(url) {
    this.currentContext.currentPage = url || null;
    this.currentContext.lastInteraction = Date.now();
  }

  detectFilters(results) {
    const filters = {
      priceRange: { min: Infinity, max: 0 },
      brands: new Set(),
      ratings: new Set(),
    };

    (results || []).forEach((product) => {
      const price = Number(product?.price);
      if (Number.isFinite(price)) {
        filters.priceRange.min = Math.min(filters.priceRange.min, price);
        filters.priceRange.max = Math.max(filters.priceRange.max, price);
      }
      if (product?.brand) filters.brands.add(String(product.brand));
      if (product?.rating != null) {
        filters.ratings.add(Math.floor(Number(product.rating)));
      }
    });

    if (!Number.isFinite(filters.priceRange.min)) {
      filters.priceRange = { min: 0, max: 0 };
    }

    return {
      priceRange: filters.priceRange,
      brands: Array.from(filters.brands),
      ratings: Array.from(filters.ratings)
        .filter((n) => Number.isFinite(n))
        .sort((a, b) => b - a),
    };
  }

  getContextForPrompt() {
    if (!this.currentContext.lastAction) return '';

    const resultsCount = this.currentContext.lastResults.length;
    const hasFilters = Object.keys(this.currentContext.appliedFilters).length > 0;
    const range = this.currentContext.availableFilters?.priceRange;

    let contextText = `Contexte de la session actuelle:
- Site actuel: ${this.currentContext.currentSite || 'aucun'}
- Dernière action: ${this.currentContext.lastAction}`;

    if (this.currentContext.lastQuery) {
      contextText += `
- Recherche effectuée: "${this.currentContext.lastQuery}"
- ${resultsCount} produits ${hasFilters ? 'filtrés' : 'trouvés'}`;
    }

    if (hasFilters) {
      contextText += `
- Filtres appliqués: ${JSON.stringify(this.currentContext.appliedFilters)}`;
    }

    if (range && range.min !== Infinity) {
      contextText += `
- Prix disponibles: ${range.min}€ - ${range.max}€`;
    }
    
    // Ajouter historique des sites visités
    if (this.contextHistory && this.contextHistory.length > 0) {
      const recentSites = this.contextHistory.slice(-3).map(h => h.site).join(', ');
      contextText += `
- Sites visités récemment: ${recentSites}`;
    }

    contextText += `

IMPORTANT: 
- Si l'utilisateur demande d'aller sur un NOUVEAU site, c'est une nouvelle navigation
- Si l'utilisateur demande un filtre/tri, travaille sur les ${resultsCount} résultats actuels
- Si l'utilisateur dit "retour" ou "précédent", reviens au site précédent`;

    return contextText;
  }

  getContextPayload() {
    if (!this.hasRecentResults()) return null;
    const c = this.currentContext;
    return {
      last_action: c.lastAction,
      last_query: c.lastQuery,
      results_count: c.lastResults.length,
      current_site: c.currentSite,
      applied_filters: c.appliedFilters,
      available_filters: {
        price_range: c.availableFilters?.priceRange || null,
        brands: c.availableFilters?.brands || [],
      },
      summary: this.getContextForPrompt(),
    };
  }

  hasRecentResults() {
    if (!this.currentContext.lastResults.length) return false;
    const elapsed = Date.now() - (this.currentContext.lastInteraction || 0);
    return elapsed < 5 * 60 * 1000;
  }

  getLastResults() {
    return this.currentContext.lastResults;
  }

  getAvailableFilters() {
    return this.currentContext.availableFilters;
  }

  getSnapshot() {
    return { ...this.currentContext, lastResults: [...this.currentContext.lastResults] };
  }

  /**
   * Gérer le changement de site pendant une session
   */
  switchSite(newSite, newUrl) {
    // Sauvegarder le contexte actuel avant de changer
    const previousContext = {
      site: this.currentContext.currentSite,
      query: this.currentContext.lastQuery,
      results: [...this.currentContext.lastResults],
      filters: { ...this.currentContext.appliedFilters },
    };
    
    // Archiver l'ancien contexte
    if (previousContext.site) {
      this.contextHistory.push({
        ...previousContext,
        timestamp: Date.now()
      });
      
      // Limiter l'historique à 5 sites
      if (this.contextHistory.length > 5) {
        this.contextHistory.shift();
      }
    }
    
    // Nettoyer pour le nouveau site
    this.currentContext.currentSite = newSite;
    this.currentContext.currentPage = newUrl;
    this.currentContext.lastQuery = null;
    this.currentContext.lastResults = [];
    this.currentContext.appliedFilters = {};
    this.currentContext.lastAction = 'navigate';
    this.currentContext.lastInteraction = Date.now();
  }
  
  /**
   * Revenir au site précédent
   */
  goToPreviousSite() {
    if (!this.contextHistory || this.contextHistory.length === 0) {
      return null;
    }
    
    const previous = this.contextHistory.pop();
    
    // Restaurer le contexte précédent
    this.currentContext.currentSite = previous.site;
    this.currentContext.lastQuery = previous.query;
    this.currentContext.lastResults = previous.results;
    this.currentContext.appliedFilters = previous.filters;
    this.currentContext.lastAction = 'go_back';
    this.currentContext.lastInteraction = Date.now();
    
    return previous;
  }
}

let instance = null;

function getNaviContextManager() {
  if (!instance) instance = new NaviContextManager();
  return instance;
}

function resetNaviContext() {
  if (instance) instance.reset();
}

module.exports = {
  NaviContextManager,
  getNaviContextManager,
  resetNaviContext,
};
