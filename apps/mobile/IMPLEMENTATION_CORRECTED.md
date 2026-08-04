# Plan d'Implémentation Corrigé — WebView Agent Amélioré

**Version**: 2.0 (Simplifié et Corrigé)  
**Date**: 3 août 2026

---

## 🎯 Corrections Prioritaires

### 1. **Corriger `detectChanges` — Comparer l'état observable, pas les refs**

**Problème** : Les refs sont éphémères (régénérés à chaque snapshot), les comparer donne des faux positifs.

**Solution** : Comparer URL, title, scrollY, elementCount, filledFields

```javascript
// services/calculations/actionEvaluation.js

/**
 * Détecte les changements OBSERVABLES entre deux snapshots
 * NE PAS comparer les refs (éphémères par design)
 */
function detectChanges(before, after) {
  // Compter champs remplis depuis le contexte sémantique
  const beforeFilled = before.semantic?.forms?.reduce(
    (sum, f) => sum + (f.filledFields?.length || 0), 0
  ) || 0;
  const afterFilled = after.semantic?.forms?.reduce(
    (sum, f) => sum + (f.filledFields?.length || 0), 0
  ) || 0;
  
  const elementCountDiff = Math.abs(
    (before.elements?.length || 0) - (after.elements?.length || 0)
  );
  
  return {
    url: before.url !== after.url,
    title: before.title !== after.title,
    scrollY: Math.abs((before.scrollY || 0) - (after.scrollY || 0)) > 100,
    elementCount: elementCountDiff,
    elementCountSignificant: elementCountDiff > 5,
    filledFields: afterFilled - beforeFilled,
    hasChanges: function() {
      return this.url || this.title || this.scrollY || 
             this.elementCountSignificant || this.filledFields !== 0;
    },
  };
}
```

---

### 2. **Ajouter `enrichSnapshot` dans `naviAgentScripts.js`**

**Extraction** : Formulaires, erreurs, modals, pageState

```javascript
// components/webview/naviAgentScripts.js

/**
 * Script injecté pour enrichir chaque snapshot avec contexte sémantique
 */
export const ENRICH_SNAPSHOT_SCRIPT = `
(function() {
  if (!window.__navi) return;
  
  function isVisible(el) {
    if (!el || !el.offsetParent) return false;
    var style = window.getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden';
  }
  
  /**
   * Enrichit un snapshot avec contexte sémantique
   */
  window.__navi.enrichSnapshot = function(baseSnapshot) {
    try {
      var semantic = {
        pageState: document.readyState,
        isLoading: !!document.querySelector('[aria-busy="true"], .loading, .spinner'),
        scrollY: window.pageYOffset || document.documentElement.scrollTop || 0,
        
        // Formulaires avec état de remplissage
        forms: Array.from(document.forms || []).map(function(form) {
          var elements = Array.from(form.elements || []);
          return {
            id: form.id || null,
            action: form.action || null,
            method: (form.method || 'get').toLowerCase(),
            fieldCount: elements.length,
            requiredFields: elements
              .filter(function(el) { 
                return el.required && (el.name || el.id); 
              })
              .map(function(el) { return el.name || el.id; }),
            filledFields: elements
              .filter(function(el) { 
                return el.value && el.value.trim().length > 0 && (el.name || el.id); 
              })
              .map(function(el) { return el.name || el.id; }),
          };
        }),
        
        // Messages d'erreur visibles
        errors: Array.from(document.querySelectorAll(
          '[role="alert"], .error, .invalid, .error-message, [aria-invalid="true"]'
        ))
          .filter(isVisible)
          .map(function(el) { return el.textContent.trim().slice(0, 200); })
          .filter(function(text) { return text.length > 0; }),
        
        // Messages de succès
        success: Array.from(document.querySelectorAll(
          '.success, [role="status"], .success-message, .confirmation'
        ))
          .filter(isVisible)
          .map(function(el) { return el.textContent.trim().slice(0, 200); })
          .filter(function(text) { return text.length > 0; }),
        
        // Modals/Overlays actifs
        modals: Array.from(document.querySelectorAll(
          '[role="dialog"], .modal, .overlay, .popup'
        ))
          .filter(isVisible)
          .map(function(modal) {
            var heading = modal.querySelector('[role="heading"], h1, h2, .modal-title');
            return {
              title: heading ? heading.textContent.trim().slice(0, 100) : '',
              hasCloseButton: !!modal.querySelector(
                '[aria-label*="close"], [aria-label*="fermer"], .close, .dismiss'
              ),
            };
          })
          .filter(function(m) { return m.title.length > 0; }),
      };
      
      return Object.assign({}, baseSnapshot, { semantic: semantic });
    } catch (e) {
      return baseSnapshot;
    }
  };
})();
`;

// Modifier l'export principal pour inclure enrichSnapshot
export const NAVI_AGENT_COMPLETE_SCRIPT = 
  NAVI_AGENT_SCRIPT + 
  ENRICH_SNAPSHOT_SCRIPT;
```

**Modifier `requestSnapshotJs`** pour utiliser enrichSnapshot :

```javascript
export function requestSnapshotJs(requestId, mode = 'elements') {
  return `
  (function() {
    if (!window.__navi || !window.__navi.snapshot) {
      window.ReactNativeWebView.postMessage(JSON.stringify({
        channel: 'navi_snapshot',
        data: { requestId: '${requestId}', error: 'script_not_ready' }
      }));
      return;
    }
    
    try {
      var baseSnapshot = window.__navi.snapshot('${mode}');
      
      // Enrichir avec contexte sémantique si disponible
      var enriched = window.__navi.enrichSnapshot 
        ? window.__navi.enrichSnapshot(baseSnapshot)
        : baseSnapshot;
      
      enriched.requestId = '${requestId}';
      enriched.timestamp = Date.now();
      
      window.ReactNativeWebView.postMessage(JSON.stringify({
        channel: 'navi_snapshot',
        data: enriched
      }));
    } catch (error) {
      window.ReactNativeWebView.postMessage(JSON.stringify({
        channel: 'navi_snapshot',
        data: { requestId: '${requestId}', error: String(error) }
      }));
    }
  })();
  `;
}
```

---

### 3. **Ajouter `confidence` au backend (Agent 8)**

**Fichier** : `backends/Agent8/browser_planner.py` (ou équivalent)

```python
# Modifier SYSTEM_PROMPT pour inclure confidence

SYSTEM_PROMPT = """
Tu es l'agent de navigation Navi. À partir du snapshot de la page et de la tâche demandée, 
propose UNE action à effectuer.

Réponds UNIQUEMENT avec du JSON valide :
{
  "type": "click" | "type" | "select" | "openAndPick" | "scroll" | "scrollTo" | "navigate" | "wait" | "ask" | "done",
  "ref": "ID de l'élément (sauf pour scroll/navigate/wait/ask/done)",
  "text": "texte à saisir (pour type)",
  "value": "valeur à sélectionner (pour select/openAndPick)",
  "url": "URL destination (pour navigate)",
  "duration": nombre_ms (pour wait),
  "question": "question à l'utilisateur (pour ask)",
  "reasoning": "explication courte de pourquoi cette action",
  "confidence": 0.0-1.0  // NOUVEAU : ton niveau de confiance dans cette action
}

**Confidence guideline** :
- 0.9-1.0 : Élément parfaitement identifié, action évidente
- 0.7-0.9 : Bon match, quelques alternatives possibles
- 0.5-0.7 : Plusieurs candidats, meilleur guess
- 0.3-0.5 : Très incertain, devrait probablement ask
- 0.0-0.3 : Perdu, utilise "ask" ou "done"

Si confidence < 0.5, considère utiliser "ask" au lieu d'agir.
"""

# Dans la fonction de parsing de réponse
def parse_planner_response(response_text):
    try:
        action = json.loads(response_text)
        
        # Valider confidence
        if 'confidence' not in action:
            action['confidence'] = 0.7  # Défaut si absent
        else:
            action['confidence'] = max(0.0, min(1.0, float(action['confidence'])))
        
        return action
    except Exception as e:
        return {
            "type": "ask",
            "question": "Navi ne sait pas quoi faire ici. Que voulez-vous ?",
            "reasoning": "Parsing error",
            "confidence": 0.0
        }
```

---

### 4. **Créer `actionEvaluation.js` (simplifié, sans dépendance refs)**

```javascript
// services/calculations/actionEvaluation.js

const { normalizeText } = require('./textNormalize');
const { boundRefForValue } = require('./fieldBinding');

/**
 * Évalue la qualité d'une action AVANT exécution
 * Score 0.0-1.0 basé sur contexte observable uniquement
 */
function evaluateActionQuality(action, context) {
  const { snapshot, bindings = null, history = [] } = context;
  let score = 1.0;
  const warnings = [];

  // 1. Action valide
  if (!action || !action.type) {
    return { score: 0, quality: 'invalid', warnings: ['no_action_type'] };
  }

  // 2. Élément existe et visible (si applicable)
  if (action.ref !== undefined && action.ref !== null) {
    const element = snapshot.elements?.find(
      e => String(e.ref) === String(action.ref)
    );
    
    if (!element) {
      return { score: 0, quality: 'invalid', warnings: ['element_not_found'] };
    }

    if (element.inViewport === false) {
      score *= 0.7;
      warnings.push('not_in_viewport');
    }

    if (element.disabled) {
      return { score: 0, quality: 'invalid', warnings: ['element_disabled'] };
    }
  }

  // 3. Confiance du planner (si fournie)
  if (typeof action.confidence === 'number') {
    score *= action.confidence;
    if (action.confidence < 0.5) {
      warnings.push('low_planner_confidence');
    }
  }

  // 4. Similarité avec actions récentes (détection répétition prédictive)
  const recentKeys = history.slice(-2).map(h => actionKey(h.action));
  const currentKey = actionKey(action);
  
  const repeatCount = recentKeys.filter(k => k === currentKey).length;
  if (repeatCount > 0) {
    score *= Math.pow(0.5, repeatCount); // Pénalité exponentielle
    warnings.push(`potential_repeat_x${repeatCount + 1}`);
  }

  // 5. Field binding pour type/select (si bindings fournis)
  if ((action.type === 'type' || action.type === 'select') && bindings && bindings.length > 0) {
    const value = action.text || action.value;
    if (value) {
      const expectedRef = boundRefForValue(bindings, value);
      if (expectedRef && String(expectedRef) !== String(action.ref)) {
        score *= 0.3;
        warnings.push('field_mismatch');
      } else if (expectedRef) {
        score *= 1.1; // Bonus pour bon match
      }
    }
  }

  // 6. Page en chargement
  if (snapshot.semantic?.isLoading) {
    score *= 0.8;
    warnings.push('page_still_loading');
  }

  return {
    score: Math.max(0, Math.min(1, score)),
    quality: score > 0.7 ? 'high' : score > 0.4 ? 'medium' : 'low',
    warnings,
    shouldAsk: score < 0.4, // Seuil pour demander confirmation
  };
}

/**
 * Évalue le RÉSULTAT d'une action après exécution
 */
function evaluateActionResult(action, result, beforeSnapshot, afterSnapshot) {
  const evaluation = {
    success: !!result.ok,
    impact: 'none',
    evidence: [],
    recovery: null,
  };

  if (!result.ok) {
    evaluation.recovery = { needsStrategy: true };
    return evaluation;
  }

  // Calcul de l'impact réel
  const changes = detectChanges(beforeSnapshot, afterSnapshot);

  if (result.navigated || changes.url) {
    evaluation.impact = 'major';
    evaluation.evidence.push('url_changed');
  } else if (changes.elementCountSignificant) {
    evaluation.impact = 'significant';
    evaluation.evidence.push('dom_restructured');
  } else if (changes.filledFields > 0) {
    evaluation.impact = 'minor';
    evaluation.evidence.push('field_filled');
  } else if (changes.scrollY) {
    evaluation.impact = 'minor';
    evaluation.evidence.push('scrolled');
  } else if (changes.title) {
    evaluation.impact = 'minor';
    evaluation.evidence.push('title_changed');
  } else {
    evaluation.impact = 'none';
    evaluation.evidence.push('no_observable_change');
    evaluation.recovery = { needsStrategy: true, reason: 'silent_action' };
  }

  return evaluation;
}

/**
 * Détecte changements observables (PAS les refs)
 */
function detectChanges(before, after) {
  const beforeFilled = before.semantic?.forms?.reduce(
    (sum, f) => sum + (f.filledFields?.length || 0), 0
  ) || 0;
  const afterFilled = after.semantic?.forms?.reduce(
    (sum, f) => sum + (f.filledFields?.length || 0), 0
  ) || 0;
  
  const elementCountDiff = Math.abs(
    (before.elements?.length || 0) - (after.elements?.length || 0)
  );
  
  return {
    url: before.url !== after.url,
    title: before.title !== after.title,
    scrollY: Math.abs((before.scrollY || 0) - (after.scrollY || 0)) > 100,
    elementCount: elementCountDiff,
    elementCountSignificant: elementCountDiff > 5,
    filledFields: afterFilled - beforeFilled,
  };
}

/**
 * Clé stable pour une action (longueur de texte, pas le texte)
 */
function actionKey(action) {
  if (!action?.type) return '';
  const value = action.text || action.value || '';
  const size = typeof value === 'string' ? value.length : 0;
  return `${action.type}|${action.ref ?? ''}|${size}`;
}

module.exports = {
  evaluateActionQuality,
  evaluateActionResult,
  detectChanges,
  actionKey,
};
```

---

### 5. **Créer `recoveryStrategies.js` (5 stratégies seulement)**

```javascript
// services/calculations/recoveryStrategies.js

const { findConsentButton } = require('./consentBanner');

/**
 * Suggère une stratégie de récupération
 * 5 stratégies SEULEMENT, pas de 're_snapshot' (c'est la boucle qui le fait)
 */
function suggestRecovery(action, result, snapshot, context = {}) {
  const { attemptCount = 1, history = [] } = context;

  // 1. TIMEOUT → Wait + Retry
  if (result.error === 'timeout' && attemptCount < 2) {
    return {
      strategy: 'retry_with_wait',
      waitMs: 2000,
      thenRetry: action,
      reason: 'Page lente, attendre plus longtemps',
    };
  }

  // 2. STALE REF → La boucle va re-snapshot automatiquement
  // Pas de recovery ici, juste signaler
  if (result.error === 'stale_ref') {
    return {
      strategy: 'stale_ref',
      reason: 'Élément disparu, le prochain snapshot sera à jour',
    };
  }

  // 3. SILENT CLICK → Vision
  if (result.ok && !result.changed && action.type === 'click') {
    return {
      strategy: 'use_vision',
      reason: 'Click sans effet visible, vision peut aider',
    };
  }

  // 4. WRONG FIELD → Demander clarification
  if (action.type === 'type' || action.type === 'select') {
    // Si le guard a bloqué pour 'wrong_field', c'est déjà dans result
    if (result.guardVerdict === 'block' && result.guardReason === 'wrong_field') {
      return {
        strategy: 'ask_user',
        question: `Où mettre "${action.text || action.value}" ? Le champ semblait incorrect.`,
        reason: 'Champ probablement mal identifié',
      };
    }
  }

  // 5. ASK USER (fallback général après 2 tentatives)
  if (attemptCount >= 2) {
    const lastTwo = history.slice(-2);
    const allSame = lastTwo.every(h => 
      h.action.type === action.type && h.action.ref === action.ref
    );
    
    if (allSame) {
      return {
        strategy: 'ask_user',
        question: `Navi essaie de ${action.reasoning || 'faire cette action'} mais n'y arrive pas. Continuer ou passer ?`,
        options: ['Réessayer', 'Passer', 'Arrêter'],
        reason: 'Tentatives répétées sans succès',
      };
    }
  }

  return null; // Aucune stratégie évidente
}

module.exports = { suggestRecovery };
```

---

### 6. **Améliorer `highlightJs` — Pulse CSS pur + fallback**

```javascript
// components/webview/naviAgentScripts.js

/**
 * Highlight avec animation CSS pure (pas besoin de el.animate)
 * Badge label inclus
 */
export function highlightJs(ref, color = '#3B82F6', duration = 1200) {
  return `
  (function() {
    try {
      var el = document.querySelector('[data-navi-ref="${ref}"]');
      if (!el) return;
      
      var orig = {
        outline: el.style.outline,
        outlineOffset: el.style.outlineOffset,
        boxShadow: el.style.boxShadow,
        transition: el.style.transition,
      };
      
      // Style avec animation CSS pure
      el.style.transition = 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)';
      el.style.outline = '3px solid ${color}';
      el.style.outlineOffset = '4px';
      el.style.boxShadow = '0 0 0 6px ${color}33';
      
      // Animation pulse via @keyframes dynamique
      var styleId = 'navi-pulse-' + ref;
      var existingStyle = document.getElementById(styleId);
      if (existingStyle) existingStyle.remove();
      
      var style = document.createElement('style');
      style.id = styleId;
      style.textContent = \`
        @keyframes navi-pulse-\${ref} {
          0%, 100% { outline-offset: 4px; box-shadow: 0 0 0 6px \${color}33; }
          50% { outline-offset: 7px; box-shadow: 0 0 0 10px \${color}1a; }
        }
      \`;
      document.head.appendChild(style);
      el.style.animation = 'navi-pulse-' + ref + ' 0.6s ease-in-out 2';
      
      // Badge avec label
      var label = el.getAttribute('aria-label') || 
                  el.getAttribute('placeholder') ||
                  (el.textContent && el.textContent.trim().slice(0, 40)) ||
                  el.getAttribute('name') || '';
      
      if (label) {
        var badge = document.createElement('div');
        badge.id = 'navi-badge-' + ref;
        badge.textContent = label;
        badge.style.cssText = 
          'position: fixed; background: ${color}; color: white; ' +
          'padding: 6px 10px; border-radius: 6px; font-size: 13px; ' +
          'font-family: system-ui, -apple-system, sans-serif; font-weight: 500; ' +
          'z-index: 999999; pointer-events: none; ' +
          'box-shadow: 0 2px 12px rgba(0,0,0,0.2); ' +
          'max-width: 200px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;';
        
        var rect = el.getBoundingClientRect();
        badge.style.top = (rect.top - 36) + 'px';
        badge.style.left = (rect.left + rect.width / 2 - 100) + 'px';
        badge.style.transform = 'translateX(0)';
        
        document.body.appendChild(badge);
        
        setTimeout(function() {
          var b = document.getElementById('navi-badge-' + ref);
          if (b) b.remove();
        }, ${duration});
      }
      
      // Restauration
      setTimeout(function() {
        el.style.outline = orig.outline;
        el.style.outlineOffset = orig.outlineOffset;
        el.style.boxShadow = orig.boxShadow;
        el.style.transition = orig.transition;
        el.style.animation = '';
        var s = document.getElementById(styleId);
        if (s) s.remove();
      }, ${duration});
      
    } catch(e) {
      console.warn('Navi highlight error:', e);
    }
  })();
  `;
}
```

---

### 7. **Créer `NaviProgressIndicator.js` — Simple, sans Reanimated**

```javascript
// components/agent/NaviProgressIndicator.js

import React, { useEffect, useRef } from 'react';
import { View, Text, Animated, StyleSheet } from 'react-native';

/**
 * Indicateur de progression simple avec Animated.View
 * Pas besoin de react-native-reanimated
 */
export function NaviProgressIndicator({ 
  steps, 
  stepBudget, 
  currentAction,
  style 
}) {
  const progress = Math.min(1, steps / stepBudget);
  const widthAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.spring(widthAnim, {
      toValue: progress,
      useNativeDriver: false, // width ne peut pas être natif
      friction: 8,
      tension: 40,
    }).start();
  }, [progress, widthAnim]);

  const progressWidth = widthAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0%', '100%'],
  });

  return (
    <View style={[styles.container, style]}>
      <View style={styles.header}>
        <Text style={styles.stepText}>
          Étape {steps}/{stepBudget}
        </Text>
        <Text style={styles.actionText}>
          {frenchActionLabel(currentAction)}
        </Text>
      </View>
      
      <View style={styles.progressBar}>
        <Animated.View 
          style={[
            styles.progressFill, 
            { width: progressWidth }
          ]} 
        />
      </View>
    </View>
  );
}

function frenchActionLabel(action) {
  if (!action || !action.type) return '⏳ En cours';
  
  const labels = {
    click: '🖱️ Clic',
    type: '⌨️ Saisie',
    select: '📋 Sélection',
    scroll: '📜 Défilement',
    scrollTo: '📍 Navigation page',
    navigate: '🔗 Chargement',
    wait: '⏱️ Attente',
    ask: '❓ Question',
    done: '✅ Terminé',
  };
  
  return labels[action.type] || '🔄 Action';
}

const styles = StyleSheet.create({
  container: {
    padding: 12,
    backgroundColor: 'rgba(255, 255, 255, 0.95)',
    borderRadius: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 8,
    elevation: 4,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  stepText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#1F2937',
  },
  actionText: {
    fontSize: 13,
    color: '#6B7280',
  },
  progressBar: {
    height: 6,
    backgroundColor: '#E5E7EB',
    borderRadius: 3,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    backgroundColor: '#3B82F6',
    borderRadius: 3,
  },
});
```

---

## 📝 Checklist Finale

### Fichiers à Créer
- [x] `services/calculations/actionEvaluation.js` ✅
- [x] `services/calculations/recoveryStrategies.js` ✅ (5 stratégies)
- [x] `components/agent/NaviProgressIndicator.js` ✅ (simple Animated.View)

### Fichiers à Modifier
- [ ] `components/webview/naviAgentScripts.js`
  - Ajouter `ENRICH_SNAPSHOT_SCRIPT`
  - Améliorer `highlightJs` (CSS pur + badge)
  - Modifier `requestSnapshotJs` pour utiliser enrichSnapshot
  
- [ ] `backends/Agent8/browser_planner.py`
  - Ajouter `confidence` dans SYSTEM_PROMPT
  - Parser `confidence` dans la réponse
  
- [ ] `services/NaviBrowserAgent.js`
  - Importer `evaluateActionQuality`, `evaluateActionResult`
  - Importer `suggestRecovery`
  - Ajouter pre-eval avant `checkAction`
  - Ajouter post-eval après `performAction`
  - Utiliser `detectChanges` corrigé

### Tests à Ajouter
- [ ] `__manual__/actionEvaluation.check.js`
- [ ] `__manual__/recoveryStrategies.check.js`
- [ ] Test detectChanges avec snapshots sans refs identiques

---

## 🎯 Ordre d'Implémentation Recommandé

1. **enrichSnapshot** (1h) — Fondation pour tout le reste
2. **actionEvaluation.js** (1.5h) — Pre/post eval
3. **highlightJs amélioré** (30min) — Feedback visuel
4. **NaviProgressIndicator** (30min) — UI
5. **recoveryStrategies.js** (1h) — Gestion échecs
6. **Backend confidence** (30min) — Planner aware
7. **Integration dans NaviBrowserAgent** (2h) — Tout connecter

**Total estimé : ~7 heures**

---

**Version corrigée basée sur feedback utilisateur**
