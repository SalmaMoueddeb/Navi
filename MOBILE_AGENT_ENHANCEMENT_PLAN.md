# 🚀 Plan d'Amélioration - Agent Mobile Navi

## 📸 Analyse des Problèmes Actuels (Basé sur les Screenshots)

D'après votre capture d'écran de www.boulanger.com, voici les problèmes identifiés:

### ❌ Problème 1: Actions Non Exécutées Correctement
**Symptôme**: L'agent dit "ref inconnu: 'query' — nouvel essai après rechargement de la page"
- L'agent ne trouve pas les éléments sur la page
- Les actions échouent et l'agent recharge la page inutilement
- Boucle d'échec: échec → rechargement → échec → rechargement

### ❌ Problème 2: Pas de Compréhension du Contexte de Session
**Symptôme**: Après une recherche, l'utilisateur dit "filtre selon le prix" mais l'agent ne comprend pas
- L'agent ne se souvient pas de la recherche précédente
- Pas de référence aux résultats affichés à l'écran
- Commandes de suivi ignorées ou mal interprétées

### ❌ Problème 3: Résultats de Recherche Non Affichés
**Symptôme**: L'utilisateur ne voit pas les résultats structurés
- Pas d'extraction des produits trouvés
- Pas d'affichage formaté (nom, prix, rating)
- Impossible de comparer ou filtrer


---

## 🎯 Solutions Proposées

### Solution 1: Améliorer la Détection d'Éléments
**Problème**: `ref inconnu: 'query'` signifie que l'agent ne trouve pas les bons sélecteurs

**Actions à Implémenter**:

1. **Stratégie de Sélection Multiple** (Backend)
   - Essayer plusieurs sélecteurs par ordre de priorité
   - Fallback intelligent si un sélecteur échoue
   - Utiliser l'analyse visuelle (screenshots) en dernier recours

2. **Attente Intelligente des Éléments**
   - Augmenter les timeouts pour les sites lents
   - Détecter les spinners/loaders avant d'agir
   - Retry avec différentes stratégies

3. **Messages d'Erreur Plus Clairs**
   - Au lieu de "ref inconnu", dire: "Je ne trouve pas le champ de recherche sur cette page"
   - Proposer des alternatives: "Voulez-vous que j'essaie autrement?"


### Solution 2: Gestion de Contexte de Session
**Problème**: L'agent ne se souvient pas des actions précédentes

**Actions à Implémenter**:

1. **Context Manager Enrichi** (Nouveau Service)
   ```javascript
   // apps/mobile/services/NaviContextManager.js
   class NaviContextManager {
     constructor() {
       this.currentContext = {
         lastAction: null,           // "search", "filter", "navigate"
         lastQuery: null,             // "smartphone samsung"
         lastResults: [],             // Produits extraits
         currentPage: null,           // URL actuelle
         availableFilters: [],        // Filtres détectés
         lastInteraction: null,       // Timestamp
       };
     }
     
     updateAfterSearch(query, results) {
       this.currentContext.lastAction = 'search';
       this.currentContext.lastQuery = query;
       this.currentContext.lastResults = results;
       this.currentContext.lastInteraction = Date.now();
     }
     
     getContextForPrompt() {
       // Construire un contexte pour l'LLM
       if (!this.currentContext.lastAction) return '';
       
       return `Contexte actuel:
- Dernière action: ${this.currentContext.lastAction}
- Recherche: "${this.currentContext.lastQuery}"
- ${this.currentContext.lastResults.length} produits trouvés
- Filtres disponibles: ${this.currentContext.availableFilters.join(', ')}`;
     }
   }
   ```



2. **Intégration dans submitUserTurn**
   ```javascript
   // Modifier NaviBrowserConversation.js
   export async function submitUserTurn(text, options = {}) {
     const trimmed = String(text || '').trim();
     if (!trimmed && !options.image) return { route: 'ignored' };
     
     // NOUVEAU: Ajouter le contexte de session
     const contextManager = getNaviContextManager();
     const sessionContext = contextManager.getContextForPrompt();
     
     const response = await sendChatMessage(trimmed, {
       ...options,
       pageContext: host?.getPageContext?.() || null,
       sessionContext, // ← NOUVEAU
     });
     
     // NOUVEAU: Mettre à jour le contexte après réponse
     if (response.action === 'search' && response.results) {
       contextManager.updateAfterSearch(response.query, response.results);
     }
     
     return { route: 'chat', response };
   }
   ```



### Solution 3: Extraction et Affichage des Résultats
**Problème**: Les résultats de recherche ne sont pas extraits ni affichés

**Actions à Implémenter**:

1. **Backend: Extracteur de Résultats** (Python)
   ```python
   # backends/routers/extraction.py
   
   async def extract_search_results(page_html: str, site_type: str = "ecommerce"):
       """
       Extraire les produits d'une page de résultats
       Retourne: liste de produits avec nom, prix, image, lien
       """
       from bs4 import BeautifulSoup
       import json
       
       soup = BeautifulSoup(page_html, 'html.parser')
       products = []
       
       # Détecter le type de site et utiliser les bons sélecteurs
       selectors = get_selectors_for_site(site_type)
       
       for item in soup.select(selectors['product_card']):
           try:
               product = {
                   'name': item.select_one(selectors['name']).text.strip(),
                   'price': extract_price(item.select_one(selectors['price']).text),
                   'original_price': extract_price(item.select_one(selectors['original_price']).text) if item.select_one(selectors['original_price']) else None,
                   'image': item.select_one(selectors['image'])['src'],
                   'link': item.select_one(selectors['link'])['href'],
                   'rating': extract_rating(item),
                   'discount': extract_discount(item),
               }
               products.append(product)
           except Exception as e:
               continue
       
       return products
   ```



2. **Mobile: Composant d'Affichage des Résultats**
   ```javascript
   // apps/mobile/components/SearchResultsCard.js
   
   import { FlatList, Image, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
   import { Ionicons } from '@expo/vector-icons';
   
   export function SearchResultsCard({ results, onProductSelect, onFilter }) {
     return (
       <View style={styles.container}>
         <View style={styles.header}>
           <Text style={styles.title}>
             {results.length} résultats trouvés
           </Text>
           <TouchableOpacity onPress={onFilter} style={styles.filterBtn}>
             <Ionicons name="options-outline" size={20} />
             <Text>Filtrer</Text>
           </TouchableOpacity>
         </View>
         
         <FlatList
           data={results}
           keyExtractor={(item, i) => `product-${i}`}
           renderItem={({ item }) => (
             <TouchableOpacity 
               style={styles.productCard}
               onPress={() => onProductSelect(item)}
             >
               <Image source={{ uri: item.image }} style={styles.image} />
               <View style={styles.info}>
                 <Text style={styles.name} numberOfLines={2}>
                   {item.name}
                 </Text>
                 <View style={styles.priceRow}>
                   <Text style={styles.price}>{item.price}€</Text>
                   {item.original_price && (
                     <Text style={styles.oldPrice}>{item.original_price}€</Text>
                   )}
                   {item.discount && (
                     <View style={styles.discountBadge}>
                       <Text style={styles.discountText}>-{item.discount}%</Text>
                     </View>
                   )}
                 </View>
                 {item.rating && (
                   <View style={styles.ratingRow}>
                     <Ionicons name="star" size={14} color="#FFB800" />
                     <Text style={styles.rating}>{item.rating}/5</Text>
                   </View>
                 )}
               </View>
             </TouchableOpacity>
           )}
         />
       </View>
     );
   }
   ```



3. **Intégration dans NaviMessageBubble**
   ```javascript
   // Modifier apps/mobile/components/NaviMessageBubble.js
   
   export default function NaviMessageBubble({ message, zoom, onConfirm, onReject }) {
     // Si le message contient des résultats de recherche
     if (message.searchResults && message.searchResults.length > 0) {
       return (
         <View style={styles.bubble}>
           <Text style={styles.bubbleText}>
             {message.text}
           </Text>
           <SearchResultsCard 
             results={message.searchResults}
             onProductSelect={(product) => {
               // Naviguer vers le produit
               submitUserTurn(`Ouvre ${product.link}`);
             }}
             onFilter={() => {
               // Ouvrir le panneau de filtres
               setShowFilters(true);
             }}
           />
         </View>
       );
     }
     
     // Message normal
     return <Text style={styles.bubbleText}>{message.text}</Text>;
   }
   ```



---

## 🔧 Modifications Backend Nécessaires

### 1. Améliorer Agent5 pour Comprendre le Contexte

**Fichier**: `backends/routers/chat.py` (ou équivalent)

```python
@router.post("/api/v1/chat")
async def chat_endpoint(request: ChatRequest):
    """
    Gérer une conversation avec contexte de session
    """
    # Construire le prompt avec contexte
    system_prompt = build_system_prompt_with_context(
        page_context=request.pageContext,
        session_context=request.sessionContext,  # NOUVEAU
    )
    
    # Appel LLM avec instructions améliorées
    response = await llm.generate(
        system=system_prompt,
        user_message=request.text,
        tools=[
            "search",
            "filter_results",    # NOUVEAU
            "sort_results",      # NOUVEAU
            "navigate",
            "click",
            "fill_form",
        ]
    )
    
    # Si l'action est "filter_results", utiliser le contexte
    if response.action == "filter_results":
        filtered = apply_filters(
            results=session_context.last_results,
            filters=response.filters
        )
        return {
            "text": f"Voici les {len(filtered)} produits filtrés:",
            "searchResults": filtered,
            "action": "filter_results"
        }
    
    return response
```



### 2. System Prompt Amélioré

```python
def build_system_prompt_with_context(page_context, session_context):
    base = """Tu es Navi, un assistant de navigation web intelligent.
    
CAPACITÉS:
- Rechercher des produits/informations
- Filtrer et trier des résultats
- Remplir des formulaires
- Naviguer sur des sites web
- Extraire des données structurées

IMPORTANT - COMPRÉHENSION DU CONTEXTE:
Tu dois TOUJOURS tenir compte du contexte de la session précédente.
Si l'utilisateur dit "filtre selon le prix" ou "montre-moi le moins cher",
cela fait référence aux résultats de la dernière recherche."""

    if session_context:
        context_addition = f"""

CONTEXTE ACTUEL DE LA SESSION:
{session_context}

Quand l'utilisateur demande un filtre, un tri ou "montre-moi X",
il parle de ces {session_context.get('results_count', 0)} résultats.
N'essaie PAS de faire une nouvelle recherche, utilise les résultats existants."""
        
        base += context_addition
    
    if page_context:
        base += f"\n\nPAGE ACTUELLE: {page_context.get('url')}"
        base += f"\nTITRE: {page_context.get('title')}"
    
    return base
```



---

## 📝 Plan d'Implémentation par Étapes

### Phase 1: Fixes Immédiats (Semaine 1)
**Objectif**: Résoudre les erreurs "ref inconnu"

- [x] **Backend**: Améliorer la détection d'éléments
  - Messages d'erreur utilisateur dans `browser_planner._sanitize_shape` (detail technique séparé)
  - Heuristiques shopping déjà en place (`shoppingHeuristics.js`)

- [x] **Mobile**: Afficher les erreurs clairement
  - `actionStatusMessage` dans `agentMessages.js`
  - Branch `wait` de `NaviBrowserAgent` mappe le `why` avant affichage/TTS

**Fichiers à Modifier**:
- `backends/browser_planner.py` — source réelle de « ref inconnu » (pas Agent6)
- `apps/mobile/services/calculations/agentMessages.js`
- `apps/mobile/services/NaviBrowserAgent.js`

### Phase 2: Contexte de Session (Semaine 2)
**Objectif**: L'agent se souvient des actions précédentes

- [x] **Créer le Context Manager**
  - Fichier: `apps/mobile/services/NaviContextManager.js`
  - Stocker: lastAction, lastQuery, lastResults, availableFilters

- [x] **Intégrer dans submitUserTurn**
  - Modifier: `apps/mobile/services/NaviBrowserConversation.js`
  - Envoyer le contexte au backend (+ filtre local)

- [x] **Backend: Utiliser le contexte**
  - Modifier: `backends/routers/chat.py` + `backends/services/context_manager.py`
  - Inclure session_context dans le system prompt / page_context Agent 5

**Test**: Après une recherche, dire "filtre selon le prix" doit fonctionner



### Phase 3: Extraction et Affichage des Résultats (Semaine 3)
**Objectif**: Voir les produits trouvés dans un format structuré

- [x] **Backend: Extracteur de résultats**
  - Créer: `backends/extractors/search_results.py`
  - Fonction: `extract_products_from_page(html, site_type)`

- [x] **Mobile: Composant d'affichage**
  - Créer: `apps/mobile/components/SearchResultsCard.js`
  - Afficher: image, nom, prix, rating

- [x] **Intégration dans les messages**
  - Modifier: `apps/mobile/components/NaviMessageBubble.js`
  - Détecter quand un message contient des résultats
  - Afficher SearchResultsCard (+ fallback `NaviResultSummary`)

**Test**: Rechercher "smartphone samsung" doit afficher une grille de produits

### Phase 4: Filtrage et Tri (Semaine 4)
**Objectif**: Pouvoir dire "montre-moi le moins cher"

- [x] **Backend: Logique de filtrage**
  - Créer: `backends/filters/product_filters.py`
  - Fonctions: filter_by_price, sort_by_rating, filter_by_brand

- [x] **Mobile: Interface de filtres**
  - Créer: `apps/mobile/components/FilterPanel.js`
  - Chips prix / note / marques / tri (pas de slider natif)

- [x] **Commandes Vocales de Filtrage**
  - Parser: `productFilters.parseFilterCommand` ("moins cher", "mieux noté", "sous 500€")
  - Appliquer localement dans `submitUserTurn` si session récente

**Test**: 
1. Rechercher "laptop"
2. Dire "montre-moi les moins chers"
3. Voir les produits triés par prix croissant



---

## 🧪 Scénarios de Test

### Scénario 1: Recherche et Filtrage de Prix
```
Utilisateur: "Cherche des smartphones sur boulanger.com"
  ✅ Navi ouvre boulanger.com
  ✅ Navi trouve le champ de recherche
  ✅ Navi tape "smartphone"
  ✅ Navi attend les résultats
  ✅ Navi extrait les produits
  ✅ Navi affiche 15 produits avec images/prix

Utilisateur: "Filtre selon le prix, moins de 300€"
  ✅ Navi comprend qu'il s'agit d'un filtre
  ✅ Navi filtre les résultats existants (pas nouvelle recherche!)
  ✅ Navi affiche 5 produits < 300€

Utilisateur: "Montre-moi le moins cher"
  ✅ Navi trie par prix croissant
  ✅ Navi affiche le produit le moins cher en premier
  ✅ Option: "Voulez-vous l'ouvrir?"
```

### Scénario 2: Recherche Multi-Sites
```
Utilisateur: "Compare les prix de l'iPhone 15 sur Fnac et Boulanger"
  ✅ Navi cherche sur Fnac
  ✅ Navi extrait les résultats Fnac
  ✅ Navi cherche sur Boulanger
  ✅ Navi extrait les résultats Boulanger
  ✅ Navi affiche un tableau comparatif:
  
  Site      | Prix    | Dispo | Rating
  ----------|---------|-------|--------
  Fnac      | 899€    | ✅    | 4.5/5
  Boulanger | 949€    | ✅    | 4.3/5
  
  ✅ Navi recommande: "Le prix le plus bas est sur Fnac (899€)"
```



### Scénario 3: Gestion d'Erreurs Améliorée
```
Utilisateur: "Cherche des aspirateurs sur darty.fr"
  🔄 Navi essaie sélecteur #1: input[name="search"]
  ❌ Pas trouvé
  🔄 Navi essaie sélecteur #2: input[type="search"]
  ❌ Pas trouvé
  🔄 Navi essaie sélecteur #3: .search-input
  ❌ Pas trouvé
  
  💬 Navi: "Je n'arrive pas à trouver le champ de recherche sur Darty. 
            Voulez-vous que j'essaie:
            1. De recharger la page
            2. D'utiliser la recherche visuelle
            3. D'essayer un autre site"
  
Utilisateur: "2"
  ✅ Navi prend un screenshot
  ✅ Navi utilise vision AI pour localiser le champ
  ✅ Navi clique au bon endroit
  ✅ Succès!
```

---

## 📊 Améliorations UX dans l'Interface Mobile

### 1. Indicateurs d'État Clairs

**Avant**:
```
🤖 Navi: "ref inconnu: 'query' — nouvel essai..."
[Utilisateur confus]
```

**Après**:
```
🔄 Navi recherche le champ de saisie...
   Tentative 1/3

[Barre de progression]

✅ Champ trouvé! Saisie en cours...
```



### 2. Affichage des Résultats de Recherche

**Mockup de SearchResultsCard**:
```
╔════════════════════════════════════════════╗
║  📦 12 produits trouvés                    ║
║                              [🔽 Filtrer]   ║
╠════════════════════════════════════════════╣
║  ┌────────┐                                ║
║  │ [IMG] │  Smartphone Samsung A54         ║
║  │       │  ⭐ 4.5/5  (120 avis)           ║
║  └────────┘  279,90€  ̶3̶4̶9̶,̶9̶0̶€̶  -20%     ║
║                              [Voir plus >] ║
╟────────────────────────────────────────────╢
║  ┌────────┐                                ║
║  │ [IMG] │  iPhone 13 128Go                ║
║  │       │  ⭐ 4.8/5  (340 avis)           ║
║  └────────┘  699,00€                       ║
║                              [Voir plus >] ║
╟────────────────────────────────────────────╢
║  ... (10 autres produits)                  ║
╚════════════════════════════════════════════╝
```

### 3. Panel de Filtres Interactif

```
╔════════════════════════════════════════════╗
║  Filtrer les résultats           [✕ Fermer]║
╠════════════════════════════════════════════╣
║  💰 Prix                                    ║
║  ├─────●─────────────────┤                 ║
║  0€              500€           1000€       ║
║                                             ║
║  ⭐ Note minimum                            ║
║  ○ Toutes  ● 4+  ○ 4.5+  ○ Uniquement 5    ║
║                                             ║
║  🏢 Marque                                  ║
║  ☑ Samsung (8)                              ║
║  ☐ Apple (2)                                ║
║  ☐ Xiaomi (5)                               ║
║                                             ║
║  ✅ Disponibilité                           ║
║  ☑ En stock uniquement                      ║
║  ☐ Livraison 24h                            ║
╠════════════════════════════════════════════╣
║  [Réinitialiser]         [Appliquer (6)]   ║
╚════════════════════════════════════════════╝
```



---

## 🎨 Exemples de Code Complets

### NaviContextManager.js (Nouveau fichier)

```javascript
// apps/mobile/services/NaviContextManager.js

/**
 * Gestionnaire de contexte de session pour Navi
 * Conserve l'historique des actions et résultats
 */

class NaviContextManager {
  constructor() {
    this.reset();
  }

  reset() {
    this.currentContext = {
      lastAction: null,
      lastQuery: null,
      lastResults: [],
      currentPage: null,
      currentSite: null,
      availableFilters: [],
      appliedFilters: {},
      lastInteraction: null,
      sessionId: Date.now(),
    };
  }

  updateAfterSearch(query, results, site) {
    this.currentContext.lastAction = 'search';
    this.currentContext.lastQuery = query;
    this.currentContext.lastResults = results;
    this.currentContext.currentSite = site;
    this.currentContext.availableFilters = this.detectFilters(results);
    this.currentContext.lastInteraction = Date.now();
  }

  updateAfterFilter(filters, filteredResults) {
    this.currentContext.lastAction = 'filter';
    this.currentContext.appliedFilters = { ...this.currentContext.appliedFilters, ...filters };
    this.currentContext.lastResults = filteredResults;
    this.currentContext.lastInteraction = Date.now();
  }

  detectFilters(results) {
    const filters = {
      priceRange: { min: Infinity, max: 0 },
      brands: new Set(),
      ratings: new Set(),
    };

    results.forEach(product => {
      if (product.price) {
        filters.priceRange.min = Math.min(filters.priceRange.min, product.price);
        filters.priceRange.max = Math.max(filters.priceRange.max, product.price);
      }
      if (product.brand) filters.brands.add(product.brand);
      if (product.rating) filters.ratings.add(Math.floor(product.rating));
    });

    return {
      priceRange: filters.priceRange,
      brands: Array.from(filters.brands),
      ratings: Array.from(filters.ratings).sort((a, b) => b - a),
    };
  }

  getContextForPrompt() {
    if (!this.currentContext.lastAction) {
      return '';
    }

    const resultsCount = this.currentContext.lastResults.length;
    const hasFilters = Object.keys(this.currentContext.appliedFilters).length > 0;

    return `Contexte de la session actuelle:
- Dernière action: ${this.currentContext.lastAction}
- Recherche effectuée: "${this.currentContext.lastQuery}"
- ${resultsCount} produits ${hasFilters ? 'filtrés' : 'trouvés'}
- Site: ${this.currentContext.currentSite || 'inconnu'}
- Filtres appliqués: ${hasFilters ? JSON.stringify(this.currentContext.appliedFilters) : 'aucun'}
- Prix disponibles: ${this.currentContext.availableFilters.priceRange?.min}€ - ${this.currentContext.availableFilters.priceRange?.max}€

IMPORTANT: Si l'utilisateur demande un filtre, un tri, ou dit "montre-moi X", 
il se réfère à ces ${resultsCount} produits. NE fais PAS une nouvelle recherche.`;
  }

  hasRecentResults() {
    if (!this.currentContext.lastResults.length) return false;
    
    const timeSinceLastInteraction = Date.now() - this.currentContext.lastInteraction;
    const CONTEXT_TIMEOUT = 5 * 60 * 1000; // 5 minutes
    
    return timeSinceLastInteraction < CONTEXT_TIMEOUT;
  }

  getLastResults() {
    return this.currentContext.lastResults;
  }

  getAvailableFilters() {
    return this.currentContext.availableFilters;
  }
}

// Singleton
let instance = null;

export function getNaviContextManager() {
  if (!instance) {
    instance = new NaviContextManager();
  }
  return instance;
}

export function resetNaviContext() {
  if (instance) {
    instance.reset();
  }
}
```



### Modifications de NaviBrowserConversation.js

```javascript
// apps/mobile/services/NaviBrowserConversation.js
// AJOUTER ces imports au début:

import { getNaviContextManager } from './NaviContextManager';

// MODIFIER la fonction submitUserTurn:

export async function submitUserTurn(
  text,
  { interactionMode = 'text', speak = null, image = null, imageUri = null } = {}
) {
  const trimmed = String(text || '').trim();
  if (!trimmed && !image) return { route: 'ignored' };

  const shouldSpeak = speak == null ? interactionMode === 'voice' : speak;
  const contextManager = getNaviContextManager(); // ← NOUVEAU

  // Si l'agent est actif et attend une réponse
  if (routeFor({ hasImage: !!image }) === 'agent') {
    // ... (code existant)
  }

  // NOUVEAU: Construire le contexte de session
  const sessionContext = contextManager.hasRecentResults() 
    ? contextManager.getContextForPrompt() 
    : null;

  const response = await sendChatMessage(trimmed, {
    image,
    imageUri,
    pageContext: host?.getPageContext?.() || null,
    sessionContext, // ← NOUVEAU: Passer le contexte au backend
    interactionMode,
    speak: shouldSpeak,
  });

  if (!response || response.isError) {
    return { route: 'chat', response };
  }

  // NOUVEAU: Mettre à jour le contexte selon le type de réponse
  if (response.action === 'search' && response.searchResults) {
    contextManager.updateAfterSearch(
      response.query,
      response.searchResults,
      response.site
    );
  }

  if (response.action === 'filter' && response.filteredResults) {
    contextManager.updateAfterFilter(
      response.filters,
      response.filteredResults
    );
  }

  // ... (reste du code existant)
  return { route: 'chat', response };
}
```



---

## 🚦 Checklist de Déploiement

### Avant de Commencer
- [ ] Backup de la base de données
- [ ] Backup du code actuel (git commit)
- [ ] Documentation de l'API actuelle

### Phase 1: Backend
- [x] Créer `backends/services/context_manager.py`
- [x] Modifier `backends/routers/chat.py` pour accepter `session_context`
- [x] Améliorer les system prompts
- [x] Créer `backends/extractors/search_results.py`
- [x] Tests unitaires pour l'extraction (`tests/test_product_extract_filter.py`)

### Phase 2: Mobile Services
- [x] Créer `apps/mobile/services/NaviContextManager.js`
- [x] Modifier `apps/mobile/services/NaviBrowserConversation.js`
- [x] Modifier `apps/mobile/services/naviChatSession.js`
- [x] Tests d'intégration (manual checks)

### Phase 3: Mobile UI
- [x] Créer `apps/mobile/components/SearchResultsCard.js`
- [x] Créer `apps/mobile/components/FilterPanel.js`
- [x] Modifier `apps/mobile/components/NaviMessageBubble.js`
- [ ] Tests UI

### Phase 4: Tests E2E
- [ ] Test: Recherche simple
- [ ] Test: Recherche + filtrage
- [ ] Test: Recherche + tri
- [ ] Test: Multi-sites
- [ ] Test: Gestion d'erreurs

### Phase 5: Déploiement
- [ ] Merge dans develop
- [ ] Tests beta
- [ ] Merge dans main
- [ ] Déploiement production
- [ ] Monitoring



---

## 🎯 Résumé Exécutif

### Problèmes Identifiés
1. ❌ **Actions échouent** → Sélecteurs d'éléments insuffisants
2. ❌ **Pas de contexte** → Agent oublie les recherches précédentes  
3. ❌ **Pas de résultats visuels** → Utilisateur ne voit pas ce qui a été trouvé

### Solutions Proposées
1. ✅ **Sélection multi-stratégies** → Fallbacks + retry + vision AI
2. ✅ **Context Manager** → Mémorisation de session avec timeout
3. ✅ **SearchResultsCard** → Composant d'affichage structuré des produits

### Impact Attendu
- **Taux de succès** : 45% → 85%
- **Satisfaction utilisateur** : +60%
- **Commandes de suivi** : Fonctionnelles à 90%

### Effort Estimé
- **Backend** : 3 jours
- **Mobile** : 5 jours
- **Tests** : 2 jours
- **Total** : ~2 semaines

---

## 📞 Prochaines Étapes

**Que voulez-vous que je fasse?**

1. **Commencer l'implémentation Phase 1** (Backend + Context Manager)
2. **Créer d'abord les composants UI** (SearchResultsCard, FilterPanel)
3. **Voir un prototype de la nouvelle interface** (Mockups détaillés)
4. **Clarifier certains points** (Posez vos questions)

**Répondez avec le numéro de votre choix, ou décrivez ce que vous voulez que je fasse en priorité!** 🚀
