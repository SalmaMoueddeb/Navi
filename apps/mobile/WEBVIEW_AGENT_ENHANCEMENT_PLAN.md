# Plan d'Amélioration de l'Agent WebView — Actions Fluides et Correctes

**Date**: 3 août 2026  
**Objectif**: Rendre les actions de l'agent dans le WebView plus fluides, précises et robustes selon les prompts utilisateurs

---

## 🎯 Vue d'ensemble

Le système actuel (`NaviBrowserAgent`) exécute une boucle semi-autonome :
```
snapshot → plan → guard → act → observe → (répéter jusqu'à STEP_BUDGET)
```

**Problèmes identifiés** :
1. **Détection de répétition limitée** — Agent peut répéter la même action invalide
2. **Feedback visuel insuffisant** — Utilisateur ne voit pas clairement ce que l'agent fait
3. **Évaluation d'action basique** — Pas de scoring de qualité ou de confiance
4. **Récupération après échec faible** — Stratégies de fallback limitées
5. **Contexte de page incomplet** — Vision déclenchée seulement en cas d'ambiguïté
6. **Planning mono-step** — Pas de planification multi-étapes optimisée

---

## 📋 Architecture Actuelle

### Flux Principal

```
NaviBrowserAgent._runLoop()
├─ 1. Snapshot (waitForSnapshot)
│  ├─ DOM extraction (naviAgentScripts.js)
│  ├─ Element list avec refs
│  └─ Challenge detection (CAPTCHA, bot check)
│
├─ 2. Planning (Backend /api/v1/browser/plan)
│  ├─ Input: snapshot + task + history + analysis
│  ├─ Output: { type, ref, value, reasoning }
│  └─ LLM: Gemini/NVIDIA NIM
│
├─ 3. Guard Check (agentGuards.js)
│  ├─ admitTask() — Autorisation globale
│  ├─ checkAction() — Validation par action
│  │  ├─ Patterns interdits (FORBIDDEN_PATTERNS)
│  │  ├─ Points terminaux (TERMINAL_PATTERNS)
│  │  ├─ Champs sensibles (password, carte)
│  │  └─ Binding de champs (valeur → bon champ)
│  └─ Verdict: allow | block | stop
│
├─ 4. Execution (performActionJs)
│  ├─ Highlight élément
│  ├─ Click/Type/Select/Scroll
│  ├─ Polling navigation (ACTION_NAV_POLL_MS)
│  └─ Timeout: 8000ms
│
└─ 5. Observation
   ├─ Repeat detection (actionKey)
   ├─ Progress check (URL/refs changed?)
   └─ Budget: steps/asks/no-progress
```

### Budgets Actuels
- **STEP_BUDGET**: 16 actions max par session
- **ASK_BUDGET**: 6 questions max à l'utilisateur
- **NO_PROGRESS_LIMIT**: 3 snapshots identiques = stall
- **REPEAT_ACTION_LIMIT**: 2 actions identiques = boucle


---

## 🚀 Améliorations Proposées

### 1. **Système d'Évaluation d'Action Pré/Post** (PRIORITÉ HAUTE)

#### 1.1 Pre-Action Evaluation
**Fichier**: `services/calculations/actionEvaluation.js`

```javascript
/**
 * Évalue la qualité d'une action AVANT exécution
 * Retourne un score de confiance et des warnings
 */
function evaluateActionQuality(action, context) {
  const { snapshot, task, history, bindings } = context;
  let score = 1.0; // Score parfait = 1.0
  const warnings = [];
  const suggestions = [];

  // 1. Vérification de la fraîcheur du snapshot
  if (Date.now() - snapshot.timestamp > 5000) {
    score *= 0.8;
    warnings.push('snapshot_stale');
  }

  // 2. Score de visibilité de l'élément
  const element = findElement(snapshot.elements, action.ref);
  if (!element.inViewport) {
    score *= 0.6;
    warnings.push('element_not_visible');
    suggestions.push({ type: 'scrollTo', ref: action.ref });
  }

  // 3. Similarité avec actions précédentes (détection prédictive)
  const recentActions = history.slice(-3);
  const similarity = calculateSimilarity(action, recentActions);
  if (similarity > 0.8) {
    score *= 0.5;
    warnings.push('likely_repeat');
  }

  // 4. Qualité du label matching (pour type/select)

  if (action.type === 'type' && bindings) {
    const expectedRef = boundRefForValue(bindings, action.text);
    if (expectedRef === action.ref) {
      score *= 1.1; // Bonus pour matching parfait
    } else if (expectedRef) {
      score *= 0.4;
      warnings.push('field_mismatch');
    }
  }

  // 5. Confiance du backend (si fournie dans le plan)
  if (action.confidence < 0.7) {
    score *= action.confidence;
    warnings.push('low_planner_confidence');
  }

  return {
    score: Math.max(0, Math.min(1, score)),
    quality: score > 0.8 ? 'high' : score > 0.5 ? 'medium' : 'low',
    warnings,
    suggestions,
    shouldAsk: score < 0.4, // Demander confirmation si trop bas
  };
}
```

#### 1.2 Post-Action Evaluation
```javascript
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
    evaluation.recovery = suggestRecovery(action, result, beforeSnapshot);
    return evaluation;
  }

  // Calcul de l'impact réel
  const changes = detectChanges(beforeSnapshot, afterSnapshot);


  if (result.navigated || changes.url) {
    evaluation.impact = 'major'; // Navigation = changement majeur
    evaluation.evidence.push('url_changed');
  } else if (Math.abs(changes.elementCount) > 5) {
    evaluation.impact = 'significant'; // DOM changé
    evaluation.evidence.push('dom_restructured');
  } else if (changes.filledFields > 0 || changes.scrollY) {
    evaluation.impact = 'minor'; // Champ rempli ou scroll
    evaluation.evidence.push(changes.filledFields > 0 ? 'field_updated' : 'scrolled');
  } else {
    evaluation.impact = 'none'; // Aucun changement détectable
    evaluation.evidence.push('no_observable_change');
    evaluation.recovery = { type: 'use_vision', reason: 'silent_failure' };
  }

  return evaluation;
}

/**
 * Détecte les changements entre deux snapshots
 * NE PAS comparer les refs (éphémères), comparer l'état observable
 */
function detectChanges(before, after) {
  // Compter champs remplis (depuis semantic context)
  const beforeFilled = before.semantic?.forms?.reduce(
    (sum, f) => sum + (f.filledFields?.length || 0), 0
  ) || 0;
  const afterFilled = after.semantic?.forms?.reduce(
    (sum, f) => sum + (f.filledFields?.length || 0), 0
  ) || 0;
  
  return {
    url: before.url !== after.url,
    title: before.title !== after.title,
    scrollY: Math.abs((before.scrollY || 0) - (after.scrollY || 0)) > 100,
    elementCount: Math.abs(
      (before.elements?.length || 0) - (after.elements?.length || 0)
    ),
    filledFields: afterFilled - beforeFilled,
  };
}
```

**Intégration dans NaviBrowserAgent** :
```javascript
// Dans _runLoop, avant performAction:
const preEval = evaluateActionQuality(action, {
  snapshot, task, history: this._history, bindings
});

if (preEval.shouldAsk && !this._autoApprove) {
  const answer = await this._awaitUserInput(

    `Navi n'est pas sûr : ${action.reasoning}. Continuer ?`
  );
  if (!answer) return this._setStatus('stopped', 'Action annulée');
}

// Après performAction:
const afterSnapshot = await this._snapshotWhenReady();
const postEval = evaluateActionResult(action, result, snapshot, afterSnapshot);

if (postEval.impact === 'none' && postEval.recovery) {
  // Stratégie de récupération automatique
  return this._executeRecovery(postEval.recovery);
}
```

---

### 2. **Feedback Visuel Amélioré** (PRIORITÉ HAUTE)

#### 2.1 Animation de l'élément ciblé
**Fichier**: `components/webview/naviAgentScripts.js`

Améliorer `highlightJs` avec animation progressive :

```javascript
export function highlightJs(ref, color = '#3B82F6', options = {}) {
  const {
    pulse = true,        // Animation pulsante
    duration = 800,      // Durée du highlight
    showLabel = false,   // Afficher le label de l'élément
  } = options;

  return `
  (function() {
    var el = document.querySelector('[data-navi-ref="${ref}"]');
    if (!el) return;
    
    // Highlight avec animation
    var originalOutline = el.style.outline;
    var originalTransition = el.style.transition;
    
    el.style.transition = 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)';
    el.style.outline = '3px solid ${color}';
    el.style.outlineOffset = '2px';

    el.style.boxShadow = '0 0 0 4px ${color}33';
    
    ${pulse ? `
    // Animation pulsante
    var pulseKeyframes = [
      { outlineOffset: '2px', boxShadow: '0 0 0 4px ${color}33' },
      { outlineOffset: '4px', boxShadow: '0 0 0 8px ${color}1a' },
      { outlineOffset: '2px', boxShadow: '0 0 0 4px ${color}33' }
    ];
    var animation = el.animate(pulseKeyframes, {
      duration: 600,
      iterations: 2,
      easing: 'ease-in-out'
    });
    ` : ''}
    
    ${showLabel ? `
    // Badge avec le label
    var badge = document.createElement('div');
    badge.textContent = el.getAttribute('aria-label') || el.textContent.slice(0, 30);
    badge.style.cssText = 'position:absolute;background:${color};color:white;' +
      'padding:4px 8px;border-radius:4px;font-size:12px;z-index:999999;' +
      'box-shadow:0 2px 8px rgba(0,0,0,0.15);font-family:system-ui;';
    var rect = el.getBoundingClientRect();
    badge.style.top = (rect.top - 30) + 'px';
    badge.style.left = rect.left + 'px';
    document.body.appendChild(badge);
    setTimeout(() => badge.remove(), ${duration});
    ` : ''}
    
    // Restauration après durée
    setTimeout(function() {
      el.style.outline = originalOutline;
      el.style.transition = originalTransition;
      el.style.boxShadow = '';
      el.style.outlineOffset = '';
    }, ${duration});
  })();
  `;
}
```

#### 2.2 Indicateur de progression de session
**Fichier**: `components/agent/NaviProgressIndicator.js` (NOUVEAU)

```javascript
import { View, Text } from 'react-native';
import Animated, { useAnimatedStyle, withSpring } from 'react-native-reanimated';


export function NaviProgressIndicator({ steps, stepBudget, currentAction }) {
  const progress = steps / stepBudget;
  
  const progressStyle = useAnimatedStyle(() => ({
    width: withSpring(`${progress * 100}%`, {
      damping: 15,
      stiffness: 100,
    }),
  }));

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.stepText}>Étape {steps}/{stepBudget}</Text>
        <Text style={styles.actionText}>{frenchActionLabel(currentAction)}</Text>
      </View>
      <View style={styles.progressBar}>
        <Animated.View style={[styles.progressFill, progressStyle]} />
      </View>
    </View>
  );
}

function frenchActionLabel(action) {
  const labels = {
    click: '🖱️ Clic',
    type: '⌨️ Saisie',
    select: '📋 Sélection',
    scroll: '📜 Défilement',
    navigate: '🔗 Navigation',
    wait: '⏱️ Attente',
    ask: '❓ Question',
  };
  return labels[action?.type] || '🔄 Action';
}
```

---

### 3. **Planning Multi-Étapes Optimisé** (PRIORITÉ MOYENNE)

#### 3.1 Backend: Génération de plans multi-étapes
**Fichier**: `backends/routers/browser.py` (NOUVEAU endpoint)

```python
@router.post("/api/v1/browser/plan-multi-step")
async def plan_multi_step(request: MultiStepPlanRequest):
    """
    Génère un plan de 2-4 étapes au lieu d'une seule
    Permet l'optimisation et la validation en amont
    """

    
    prompt = f"""
Tu es l'agent de navigation Navi. Génère un plan de 2-4 étapes pour :
Tâche : {request.task_description}
Snapshot : {request.snapshot}
Historique : {request.history[-3:]}  # 3 dernières actions

Réponds avec un JSON:
{{
  "steps": [
    {{
      "step_number": 1,
      "action": {{"type": "type", "ref": "7", "text": "Paris"}},
      "reasoning": "Remplir le champ départ",
      "expected_outcome": "Champ rempli avec 'Paris'",
      "confidence": 0.95,
      "dependencies": []
    }},
    {{
      "step_number": 2,
      "action": {{"type": "click", "ref": "12"}},
      "reasoning": "Soumettre le formulaire",
      "expected_outcome": "Page de résultats chargée",
      "confidence": 0.88,
      "dependencies": [1]  # Dépend du step 1
    }}
  ],
  "total_confidence": 0.91,
  "alternative_path": null  # Plan B si échec
}}
"""
    
    response = await call_llm(prompt)
    plan = validate_multi_step_plan(response)
    
    return {
        "ok": True,
        "plan": plan,
        "estimated_duration_seconds": len(plan.steps) * 3,
    }
```

#### 3.2 Client: Exécution avec validation inter-étapes
```javascript
async _executeMultiStepPlan(plan) {
  const results = [];
  
  for (const step of plan.steps) {
    // Vérifier les dépendances
    if (!this._checkDependencies(step, results)) {
      return this._fallbackToSingleStep();
    }

    
    // Snapshot avant chaque étape
    const beforeSnapshot = await this._snapshotWhenReady();
    
    // Évaluation pré-action
    const preEval = evaluateActionQuality(step.action, {
      snapshot: beforeSnapshot,
      task: this._task,
      history: this._history,
    });
    
    if (preEval.quality === 'low') {
      // Abandonner le plan et revenir au step-by-step
      this._debug('multi_step_aborted', { step: step.step_number, reason: preEval.warnings });
      return this._fallbackToSingleStep();
    }
    
    // Exécution
    const result = await this._performAction(step.action);
    const afterSnapshot = await this._snapshotWhenReady();
    
    // Évaluation post-action
    const postEval = evaluateActionResult(step.action, result, beforeSnapshot, afterSnapshot);
    results.push({ step, result, evaluation: postEval });
    
    // Vérification du résultat attendu
    if (!this._matchesExpectedOutcome(postEval, step.expected_outcome)) {
      this._debug('multi_step_diverged', { 
        step: step.step_number, 
        expected: step.expected_outcome,
        actual: postEval.impact 
      });
      
      // Stratégie de récupération
      if (plan.alternative_path) {
        return this._executeMultiStepPlan(plan.alternative_path);
      }
      return this._fallbackToSingleStep();
    }
  }
  
  return { success: true, results };
}
```

---

### 4. **Récupération Intelligente après Échec** (PRIORITÉ HAUTE)

#### 4.1 Stratégies de Fallback
**Fichier**: `services/calculations/recoveryStrategies.js` (NOUVEAU)

```javascript
/**
 * Suggère une stratégie de récupération basée sur le type d'échec
 */

export function suggestRecovery(action, result, snapshot, context = {}) {
  const { history = [], attemptCount = 1 } = context;
  
  // 1. Timeout → Attendre plus longtemps
  if (result.error === 'timeout' && attemptCount < 2) {
    return {
      strategy: 'retry_with_longer_wait',
      action: { type: 'wait', duration: 2000 },
      thenRetry: action,
      reason: 'Page peut-être lente à réagir',
    };
  }
  
  // 2. Élément non trouvé → Re-snapshot
  if (result.error === 'element_not_found' || result.error === 'stale_ref') {
    return {
      strategy: 're_snapshot',
      reason: 'DOM a changé, nouvelle capture nécessaire',
    };
  }
  
  // 3. Click sans effet → Essayer avec vision
  if (result.ok && !result.changed && action.type === 'click') {
    return {
      strategy: 'retry_with_vision',
      reason: 'Click silencieux, vision peut aider',
    };
  }
  
  // 4. Type échoué → Essayer openAndPick (dropdown)
  if (!result.ok && action.type === 'type') {
    const element = snapshot.elements.find(e => String(e.ref) === String(action.ref));
    if (element?.tag === 'input' && element.role?.includes('combobox')) {
      return {
        strategy: 'alternative_action',
        action: { type: 'openAndPick', ref: action.ref, value: action.text },
        reason: 'Champ probablement un dropdown custom',
      };
    }
  }
  
  // 5. Navigation bloquée → Chercher bouton de consentement
  if (result.error?.includes('navigation') && attemptCount < 2) {
    const consentButton = findConsentButton(snapshot);
    if (consentButton) {
      return {
        strategy: 'clear_obstacle',
        action: { type: 'click', ref: consentButton.ref },
        thenRetry: action,
        reason: 'Bannière de cookies bloque probablement',
      };
    }
  }

  
  // 6. Répétition détectée → Demander à l'utilisateur
  const isRepeating = history.slice(-2).every(h => 
    actionKey(h.action) === actionKey(action)
  );
  if (isRepeating) {
    return {
      strategy: 'ask_user',
      question: `Navi essaie de "${action.reasoning}" mais n'y arrive pas. Que faire ?`,
      options: ['Réessayer', 'Passer', 'Arrêter'],
    };
  }
  
  // 7. Aucune stratégie évidente → Vision
  return {
    strategy: 'escalate_to_vision',
    reason: 'Situation ambiguë, capture visuelle nécessaire',
  };
}
```

#### 4.2 Intégration dans la boucle
```javascript
// Dans NaviBrowserAgent._runLoop
if (!result.ok || postEval.impact === 'none') {
  const recovery = suggestRecovery(action, result, snapshot, {
    history: this._history,
    attemptCount: this._actionAttempts.get(actionKey(action)) || 1,
  });
  
  if (recovery.strategy === 'retry_with_vision') {
    const screenshot = await this.captureScreenshot();
    // Re-plan avec vision
    return this._planNextStep({ forceVision: true, screenshot });
  }
  
  if (recovery.strategy === 'alternative_action') {
    this._setStatus('running', `Navi essaie autrement : ${recovery.reason}`);
    return this._performAction(recovery.action);
  }
  
  if (recovery.strategy === 'ask_user') {
    const answer = await this._awaitUserInput(recovery.question);
    return this._handleUserRecoveryChoice(answer, action);
  }
}
```

---

### 5. **Contexte de Page Enrichi** (PRIORITÉ MOYENNE)

#### 5.1 Analyse sémantique en temps réel

**Améliorer `naviAgentScripts.js`** pour extraire plus de contexte :

```javascript
// Ajouter au snapshot
function enrichSnapshot(baseSnapshot) {
  return {
    ...baseSnapshot,
    semantic: {
      // État de la page
      pageState: detectPageState(),  // 'loading' | 'interactive' | 'complete'
      
      // Formulaires
      forms: Array.from(document.forms).map(form => ({
        id: form.id || null,
        action: form.action,
        method: form.method,
        fieldCount: form.elements.length,
        requiredFields: Array.from(form.elements)
          .filter(el => el.required)
          .map(el => el.name),
        filledFields: Array.from(form.elements)
          .filter(el => el.value && el.value.length > 0)
          .map(el => el.name),
      })),
      
      // Erreurs visibles
      errors: Array.from(document.querySelectorAll('[role="alert"], .error, .invalid'))
        .map(el => ({
          text: el.textContent.trim().slice(0, 200),
          visible: isVisible(el),
        })),
      
      // Messages de succès
      success: Array.from(document.querySelectorAll('.success, [role="status"]'))
        .map(el => el.textContent.trim().slice(0, 200)),
      
      // Modals/Overlays actifs
      modals: Array.from(document.querySelectorAll('[role="dialog"], .modal'))
        .filter(isVisible)
        .map(modal => ({
          text: modal.textContent.slice(0, 300),
          hasCloseButton: !!modal.querySelector('[aria-label*="close"], .close'),
        })),
    },
  };
}

function detectPageState() {
  if (document.readyState === 'loading') return 'loading';
  
  // Indicateurs de chargement
  const loaders = document.querySelectorAll(
    '.loading, .spinner, [role="progressbar"], [aria-busy="true"]'
  );
  if (Array.from(loaders).some(isVisible)) return 'loading';
  
  return document.readyState;
}
```

---

### 6. **Métriques et Observabilité** (PRIORITÉ BASSE)


#### 6.1 Collecte de métriques par session
**Fichier**: `services/calculations/agentMetrics.js` (NOUVEAU)

```javascript
export class AgentSessionMetrics {
  constructor(sessionId) {
    this.sessionId = sessionId;
    this.startTime = Date.now();
    this.actions = [];
    this.snapshots = [];
    this.recoveries = [];
  }

  recordAction(action, result, evaluation) {
    this.actions.push({
      timestamp: Date.now(),
      type: action.type,
      ref: action.ref,
      success: result.ok,
      impact: evaluation.impact,
      duration: result.duration,
      preScore: evaluation.preScore,
      retryCount: evaluation.retryCount || 0,
    });
  }

  recordSnapshot(snapshot, duration) {
    this.snapshots.push({
      timestamp: Date.now(),
      elementCount: snapshot.elements?.length || 0,
      url: snapshot.url,
      duration,
    });
  }

  getSummary() {
    const duration = Date.now() - this.startTime;
    const successRate = this.actions.filter(a => a.success).length / this.actions.length;
    
    return {
      sessionId: this.sessionId,
      duration,
      totalActions: this.actions.length,
      successRate,
      averageActionDuration: mean(this.actions.map(a => a.duration)),
      snapshotCount: this.snapshots.length,
      recoveryAttempts: this.recoveries.length,
      actionBreakdown: groupBy(this.actions, 'type'),
    };
  }
}
```

#### 6.2 Dashboard de débogage (pour développement)
```javascript
// services/__manual__/agentDebugDashboard.js
export function printSessionSummary(metrics) {
  console.log(`
╔═══════════════════════════════════════╗
║  Navi Agent Session Summary          ║
╠═══════════════════════════════════════╣
║  Session ID: ${metrics.sessionId}
║  Duration:   ${(metrics.duration / 1000).toFixed(1)}s
║  Actions:    ${metrics.totalActions}
║  Success:    ${(metrics.successRate * 100).toFixed(0)}%
╠═══════════════════════════════════════╣
║  Actions by Type:

${Object.entries(metrics.actionBreakdown)
  .map(([type, actions]) => `║    ${type}: ${actions.length}`)
  .join('\n')}
╚═══════════════════════════════════════╝
  `);
}
```

---

## 📊 Tableau de Priorités d'Implémentation

| # | Amélioration | Priorité | Effort | Impact | Fichiers à créer/modifier |
|---|---|---|---|---|---|
| 1 | Pre/Post Action Evaluation | 🔴 HAUTE | Moyen | ⭐⭐⭐ | `actionEvaluation.js` (NOUVEAU), `NaviBrowserAgent.js` |
| 2 | Feedback Visuel Amélioré | 🔴 HAUTE | Faible | ⭐⭐⭐ | `naviAgentScripts.js`, `NaviProgressIndicator.js` (NOUVEAU) |
| 3 | Récupération après Échec | 🔴 HAUTE | Moyen | ⭐⭐⭐ | `recoveryStrategies.js` (NOUVEAU), `NaviBrowserAgent.js` |
| 4 | Contexte de Page Enrichi | 🟡 MOYENNE | Faible | ⭐⭐ | `naviAgentScripts.js` |
| 5 | Planning Multi-Étapes | 🟡 MOYENNE | Élevé | ⭐⭐ | `browser.py` (backend), `NaviBrowserAgent.js` |
| 6 | Métriques & Observabilité | 🟢 BASSE | Faible | ⭐ | `agentMetrics.js` (NOUVEAU), `agentDebugDashboard.js` (NOUVEAU) |

---

## 🔄 Plan d'Implémentation par Phases

### **Phase 1 : Fondations (Semaine 1-2)**
✅ **Objectif** : Améliorer la fiabilité et le feedback

1. **Jour 1-3** : Système d'évaluation pré/post action
   - Créer `services/calculations/actionEvaluation.js`
   - Intégrer `evaluateActionQuality` dans `NaviBrowserAgent`
   - Ajouter tests unitaires

2. **Jour 4-5** : Feedback visuel amélioré
   - Améliorer `highlightJs` avec animations
   - Créer `NaviProgressIndicator` composant
   - Intégrer dans `BrowserScreen`

3. **Jour 6-7** : Contexte de page enrichi
   - Ajouter `enrichSnapshot` dans `naviAgentScripts.js`
   - Mettre à jour backend pour consommer le contexte enrichi


### **Phase 2 : Récupération Intelligente (Semaine 3)**
✅ **Objectif** : Réduire les échecs et améliorer l'autonomie

1. **Jour 8-10** : Stratégies de fallback
   - Créer `services/calculations/recoveryStrategies.js`
   - Implémenter 7 stratégies de récupération
   - Tests avec scénarios d'échec courants

2. **Jour 11-12** : Intégration dans la boucle
   - Modifier `_runLoop` pour utiliser `suggestRecovery`
   - Ajouter compteur de tentatives par action
   - Logs détaillés pour debugging

### **Phase 3 : Optimisations Avancées (Semaine 4)**
✅ **Objectif** : Planning intelligent et observabilité

1. **Jour 13-15** : Planning multi-étapes (Optionnel)
   - Backend endpoint `/api/v1/browser/plan-multi-step`
   - Client-side execution avec validation
   - Fallback vers single-step si échec

2. **Jour 16-17** : Métriques & Observabilité
   - Créer `AgentSessionMetrics` class
   - Dashboard de débogage
   - Export vers Supabase pour analyse

---

## 🧪 Scénarios de Test

### Test 1 : Répétition Détectée
```javascript
// Scénario : Agent tape dans le même champ 3 fois
// Comportement attendu : Demander à l'utilisateur après 2 tentatives

const testRepeatDetection = async () => {
  const agent = new NaviBrowserAgent({ /* ... */ });
  await agent.start(taskWith('search_general'));
  
  // Simuler 2 tentatives identiques
  await agent._performAction({ type: 'type', ref: '7', text: 'test' });
  await agent._performAction({ type: 'type', ref: '7', text: 'test' });
  
  // 3ème tentative devrait déclencher recovery
  assert(agent._userInputResolver !== null, 'Should ask user after 2 repeats');
};
```

### Test 2 : Action Silencieuse (No Impact)
```javascript
// Scénario : Click n'a aucun effet visible

// Comportement attendu : Retry avec vision

const testSilentClick = async () => {
  const beforeSnapshot = { url: 'test.com', elements: [/* ... */] };
  const afterSnapshot = { url: 'test.com', elements: [/* ... */] }; // Identique
  
  const postEval = evaluateActionResult(
    { type: 'click', ref: '5' },
    { ok: true },
    beforeSnapshot,
    afterSnapshot
  );
  
  assert(postEval.impact === 'none', 'Should detect no impact');
  assert(postEval.recovery.strategy === 'retry_with_vision', 'Should suggest vision');
};
```

### Test 3 : Champ Mal Lié (Wrong Field)
```javascript
// Scénario : Agent veut taper 'Paris' dans 'Destination' mais cible 'Départ'
// Comportement attendu : Blocage par agentGuards avec message clair

const testWrongField = async () => {
  const bindings = [
    { value: 'Paris', field: 'destination', ref: '12' },
    { value: 'Lyon', field: 'depart', ref: '8' },
  ];
  
  const verdict = checkAction(
    { type: 'type', ref: '8', text: 'Paris' }, // Mauvais ref
    { elements: [/* ... */], task, bindings }
  );
  
  assert(verdict.verdict === 'block', 'Should block wrong field');
  assert(verdict.reason === 'wrong_field', 'Should identify wrong field');
};
```

---

## 📝 Checklist d'Implémentation

### Fichiers à Créer
- [ ] `services/calculations/actionEvaluation.js`
- [ ] `services/calculations/recoveryStrategies.js`
- [ ] `services/calculations/agentMetrics.js`
- [ ] `services/__manual__/agentDebugDashboard.js`
- [ ] `components/agent/NaviProgressIndicator.js`
- [ ] `backends/routers/browser.py` (nouveau endpoint)

### Fichiers à Modifier
- [ ] `services/NaviBrowserAgent.js`
  - Ajouter pre/post evaluation
  - Intégrer recovery strategies
  - Support multi-step planning (optionnel)
  
- [ ] `components/webview/naviAgentScripts.js`
  - Améliorer `highlightJs` avec animations
  - Ajouter `enrichSnapshot`

  
- [ ] `services/calculations/agentGuards.js`
  - Ajouter support pour recovery hints
  - Export de fonctions utilitaires

### Tests à Ajouter
- [ ] `__tests__/actionEvaluation.test.js`
- [ ] `__tests__/recoveryStrategies.test.js`
- [ ] `__tests__/agentMetrics.test.js`
- [ ] `__manual__/actionEvaluation.check.js`
- [ ] `__manual__/recoveryStrategies.check.js`

---

## 💡 Exemples d'Amélioration Concrète

### Avant (Comportement Actuel)
```
User: "Recherche des hôtels à Paris"
Agent: [Navigate to booking.com]
Agent: [Type "Paris" in ref:7] ✅
Agent: [Type "Paris" in ref:7] ✅ (répétition)
Agent: [Type "Paris" in ref:7] ✅ (répétition)
Status: 'stuck' — "Navi n'avance plus"
```

### Après (Avec Améliorations)
```
User: "Recherche des hôtels à Paris"
Agent: [Navigate to booking.com]
Agent: [Type "Paris" in ref:7] ✅
  ↳ Evaluation: impact='minor' (field filled)
  
Agent: [Click search button ref:12]
  ↳ Pre-eval: score=0.95 (high confidence)
  ↳ Highlight avec animation pulsante 🔵
  ↳ Post-eval: impact='major' (navigation)
  
Agent: [Scroll to results]
  ↳ Progress: 3/16 steps, ⏱️ 8.2s elapsed
  
Status: 'done' — "Voici les résultats"
```

### Gestion d'Erreur Améliorée
```
Agent: [Click button ref:15]
  ↳ Result: timeout
  ↳ Recovery: 'retry_with_longer_wait'
  
Agent: [Wait 2000ms]
Agent: [Retry click ref:15] ✅
  ↳ Post-eval: impact='major' (modal opened)
```

---

## 🎨 Intégration avec UI/UX Design System

Pour les feedbacks visuels, utiliser les tokens du design system :

```javascript
// Dans highlightJs et NaviProgressIndicator
import { naviTheme } from '@/constants/naviDesignSystem';

const colors = {
  highlight: naviTheme.colors.primary,      // Bleu principal
  success: naviTheme.colors.positive,        // Vert
  warning: naviTheme.colors.caution,         // Orange
  error: naviTheme.colors.negative,          // Rouge
};


// Animations respectant prefers-reduced-motion
const { reduceMotion } = useAccessibilityInfo();

<Animated.View 
  style={[
    styles.highlight,
    !reduceMotion && animatedStyle
  ]} 
/>
```

---

## 📚 Références et Ressources

### Documentation à Consulter
- [React Native WebView API](https://github.com/react-native-webview/react-native-webview/blob/master/docs/Reference.md)
- [Expo Router Documentation v54](https://docs.expo.dev/versions/v54.0.0/)
- [Playwright Browser Automation](https://playwright.dev/docs/intro) — Inspiration pour actions complexes

### Patterns Similaires
- **Playwright Tracer** : Recording et replay d'actions
- **Puppeteer Recorder** : Chrome DevTools recording
- **Selenium Grid** : Distributed testing avec recovery

### Tests de Référence
- `services/__manual__/naviUserStateAgent.check.js` — Pattern de test sans WebView
- `services/__manual__/conversationRouting.check.js` — Tests de logique pure

---

## 🚧 Risques et Mitigation

| Risque | Impact | Probabilité | Mitigation |
|--------|--------|-------------|------------|
| **Augmentation latence** (evaluations) | Moyen | Moyenne | Évaluations asynchrones, cache snapshot |
| **Faux positifs** dans repeat detection | Faible | Faible | Seuil ajustable, logs détaillés |
| **Complexité accrue** du code | Moyen | Élevée | Modularisation stricte, tests exhaustifs |
| **Régression performance** | Élevé | Faible | Benchmarks avant/après, profiling |
| **Échecs de recovery** en boucle | Élevé | Moyenne | Budget de recovery (max 3 tentatives) |

---

## ✅ Critères de Succès

1. **Réduction des répétitions** : < 5% des sessions avec actions répétées ≥ 3 fois
2. **Taux de complétion** : +15% de tâches complétées sans intervention
3. **Feedback utilisateur** : Délai moyen de first feedback < 1s
4. **Recovery efficace** : 70% des échecs récupérés automatiquement
5. **Métriques observabilité** : 100% des sessions avec summary exporté

---

## 📞 Prochaines Étapes

1. **Valider le plan** avec l'équipe
2. **Créer les branches feature** :
   - `feature/agent-evaluation`
   - `feature/agent-recovery`
   - `feature/agent-multi-step`
3. **Implémenter Phase 1** (Semaine 1-2)
4. **Tests utilisateurs** après Phase 2
5. **Itération** basée sur métriques réelles

---

**Auteur** : Kiro AI  
**Version** : 1.0  
**Dernière mise à jour** : 3 août 2026
