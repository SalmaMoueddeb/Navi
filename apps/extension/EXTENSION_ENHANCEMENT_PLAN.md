# Plan d'Amélioration de l'Extension Navi

## État Actuel

### Architecture
- **Extension Chrome** avec Plasmo (React/TypeScript)
- **Backend API** (Agent8 sur port 8002)
- **Surfaces d'interaction**:
  - Popup (login, settings, Hey Navi wake word)
  - Side panel (chat, voice, adaptation, agent log)
  - Widget flottant (FAB avec chat/voice inline)

### Problèmes Identifiés

#### 1. **Problèmes de Lisibilité UI/UX** ⚠️ CRITIQUE
- Transparence excessive rendant le texte illisible
- Contraste insuffisant en mode clair
- Éléments glassmorphism trop translucides (`bg-white/10` en light mode)
- Pas de hover feedback clair sur les éléments interactifs
- Manque de curseur pointer sur les cartes cliquables

#### 2. **Manque de Profil Utilisateur Adaptatif**
- Aucune personnalisation basée sur le profil utilisateur
- Pas de sauvegarde des préférences d'accessibilité
- Adaptation limitée aux paramètres globaux
- Aucun apprentissage des habitudes utilisateur

#### 3. **Limitées**
- Seulement 9 types d'actions disponibles (click, type, scroll, etc.)
- Pas de gestion de drag & drop
- Pas de support multi-onglets
- Pas d'actions conditionnelles ou loops

---

## Plan d'Extension des Fonctionnalités

### Phase 1: Correction UI/UX Critique (Priorité Haute)

#### A. Design System avec ui-ux-pro-max

**Étapes:**
1. Générer un design system complet pour l'extension
2. Créer des tokens de design réutilisables
3. Implémenter un système de thème light/dark robuste

**Commandes:**
```bash
# Générer design system pour extension browser accessibility
python3 steering/ui-ux-pro-max/scripts/search.py "browser extension accessibility assistant chat" --design-system --persist -p "Navi Extension"

# Stack guidelines pour React
python3 steering/ui-ux-pro-max/scripts/search.py "component composition state" --stack react

# UX guidelines pour accessibility
python3 steering/ui-ux-pro-max/scripts/search.py "accessibility animation contrast" --domain ux
```

#### B. Corrections Visuelles Immédiates

**Widget (`widget.tsx` CSS)**:
- ✅ Augmenter l'opacité des cartes en light mode: `bg-white/80` → `bg-white/95`
- ✅ Améliorer le contraste du texte: utiliser `#0F172A` (slate-900) au lieu de gray
- ✅ Ajouter `cursor-pointer` sur toutes les cartes cliquables
- ✅ Remplacer les emojis par des SVG icons (Heroicons)
- ✅ Transitions hover sans layout shift
- ✅ Bordures visibles en light mode: `border-gray-200` au lieu de `border-white/10`

**Side Panel (`sidepanel.tsx`)**:
- ✅ Même traitement pour les messages bot/user
- ✅ Améliorer le feedback visuel des boutons
- ✅ Ajouter des focus states pour keyboard navigation

**Popup (`popup.tsx`)**:
- ✅ Cards avec fond plus opaque
- ✅ Meilleur contraste pour les labels

#### C. Tokens de Design Centralisés

Créer `design-tokens.css`:
```css
:root {
  /* Colors - Light Mode */
  --color-primary: #8b9cf0;
  --color-primary-hover: #7a8be5;
  --color-surface: #ffffff;
  --color-surface-elevated: rgba(255, 255, 255, 0.95);
  --color-text-primary: #0F172A;
  --color-text-secondary: #475569;
  --color-border: #e2e8f0;
  
  /* Colors - Dark Mode */
  --color-dark-surface: #1e293b;
  --color-dark-text: #f1f5f9;
  
  /* Spacing */
  --space-xs: 4px;
  --space-sm: 8px;
  --space-md: 16px;
  --space-lg: 24px;
  
  /* Shadows */
  --shadow-sm: 0 1px 3px 0 rgba(0, 0, 0, 0.1);
  --shadow-md: 0 4px 6px -1px rgba(0, 0, 0, 0.1);
  
  /* Transitions */
  --transition-fast: 150ms ease-in-out;
  --transition-normal: 200ms ease-in-out;
}

[data-theme="dark"] {
  --color-surface: var(--color-dark-surface);
  --color-text-primary: var(--color-dark-text);
}
```

---

### Phase 2: Système de Profil Utilisateur (Priorité Haute)

#### A. Structure du Profil

**Nouveau fichier: `lib/userProfile.ts`**
```typescript
export interface UserProfile {
  id: string;
  preferences: {
    // Accessibilité
    fontSize: 'small' | 'medium' | 'large' | 'xlarge';
    contrast: 'normal' | 'high' | 'maximum';
    reduceMotion: boolean;
    voiceSpeed: number; // 0.5 - 2.0
    
    // Interaction
    favoriteActions: string[]; // e.g., ['summarize', 'translate', 'search']
    defaultVoiceMode: boolean;
    autoAdapt: boolean;
    
    // Sites fréquents
    sitePreferences: {
      [domain: string]: {
        autoAdapt: boolean;
        hiddenSelectors: string[];
        customCSS: string;
        shortcuts: ShortcutAction[];
      };
    };
  };
  
  history: {
    recentCommands: CommandHistory[];
    frequentSites: SiteStats[];
    successfulActions: ActionLog[];
  };
  
  adaptations: {
    global: AdaptationConfig;
    perSite: Record<string, AdaptationConfig>;
  };
}

export interface ShortcutAction {
  id: string;
  label: string;
  command: string;
  icon?: string;
  hotkey?: string;
}
```

#### B. Gestion du Profil

**Nouveau fichier: `lib/profileManager.ts`**
```typescript
export class ProfileManager {
  async loadProfile(userId: string): Promise<UserProfile> {
    // Load from Supabase
  }
  
  async saveProfile(profile: UserProfile): Promise<void> {
    // Save to Supabase
  }
  
  async updatePreference(key: string, value: unknown): Promise<void> {
    // Update specific preference
  }
  
  async learnFromAction(action: ActionLog): Promise<void> {
    // Machine learning: track successful actions
    // Update favoriteActions, sitePreferences
  }
  
  async getSuggestionsForSite(url: string): Promise<ShortcutAction[]> {
    // Return shortcuts based on history + domain
  }
}
```

#### C. UI pour la Gestion de Profil

**Nouvel onglet dans Side Panel: "Profil"**
- Section Accessibilité (font, contrast, motion)
- Section Raccourcis (créer des actions custom)
- Section Sites favoris (préférences par site)
- Section Historique (commandes récentes)

---

### Phase 3: Actions Avancées sur Sites Web (Priorité Moyenne)

#### A. Nouvelles Actions

**Extension de `executeAction` dans `pageBridge.ts`**:

```typescript
export type ExtendedActionType = 
  | 'click' | 'type' | 'scroll' | 'navigate' // existant
  | 'drag_drop'      // drag & drop
  | 'hover'          // hover state
  | 'multi_select'   // sélection multiple
  | 'copy_paste'     // copier/coller
  | 'screenshot'     // capture d'écran
  | 'extract_table'  // extraction de tableau
  | 'conditional'    // action conditionnelle
  | 'loop'           // répéter action
  | 'wait_for'       // attendre élément
  | 'custom_script'; // script custom

// Exemples d'implémentation:

async function executeDragDrop(
  sourceRef: string,
  targetRef: string
): Promise<ActionResult> {
  const source = document.querySelector(`[data-navi-ref="${sourceRef}"]`);
  const target = document.querySelector(`[data-navi-ref="${targetRef}"]`);
  
  if (!source || !target) {
    return { ok: false, detail: 'refs not found' };
  }
  
  // Simulate HTML5 drag & drop
  const dataTransfer = new DataTransfer();
  
  source.dispatchEvent(new DragEvent('dragstart', {
    bubbles: true,
    cancelable: true,
    dataTransfer
  }));
  
  target.dispatchEvent(new DragEvent('drop', {
    bubbles: true,
    cancelable: true,
    dataTransfer
  }));
  
  source.dispatchEvent(new DragEvent('dragend', {
    bubbles: true,
    cancelable: true
  }));
  
  return { ok: true, changed: true, effect: 'dom_change' };
}

async function executeExtractTable(
  ref: string
): Promise<ActionResult & { data?: string[][] }> {
  const table = document.querySelector(`[data-navi-ref="${ref}"]`);
  
  if (!table || table.tagName !== 'TABLE') {
    return { ok: false, detail: 'not a table' };
  }
  
  const data: string[][] = [];
  const rows = table.querySelectorAll('tr');
  
  rows.forEach(row => {
    const cells = row.querySelectorAll('td, th');
    const rowData = Array.from(cells).map(cell => cell.textContent?.trim() || '');
    data.push(rowData);
  });
  
  return {
    ok: true,
    changed: false,
    effect: 'no_effect',
    data
  };
}

async function executeConditional(
  condition: { ref: string; property: string; value: unknown },
  thenAction: ActionDefinition,
  elseAction?: ActionDefinition
): Promise<ActionResult> {
  const el = document.querySelector(`[data-navi-ref="${condition.ref}"]`);
  
  if (!el) {
    return { ok: false, detail: 'condition ref not found' };
  }
  
  // Check condition
  let conditionMet = false;
  
  if (condition.property === 'visible') {
    conditionMet = visible(el);
  } else if (condition.property === 'text') {
    conditionMet = el.textContent?.includes(String(condition.value)) || false;
  } else if (condition.property === 'attribute') {
    conditionMet = el.getAttribute(String(condition.value)) !== null;
  }
  
  // Execute action
  const actionToExecute = conditionMet ? thenAction : elseAction;
  
  if (!actionToExecute) {
    return { ok: true, detail: 'condition not met, no else', changed: false };
  }
  
  return executeAction(actionToExecute);
}
```

#### B. Actions Multi-Onglets

**Nouveau fichier: `lib/multiTab.ts`**
```typescript
export class MultiTabCoordinator {
  async executeInTab(
    tabId: number,
    action: ActionDefinition
  ): Promise<ActionResult> {
    return new Promise((resolve) => {
      chrome.tabs.sendMessage(
        tabId,
        { action: 'NAVI_EXECUTE', payload: action },
        (response) => resolve(response.data)
      );
    });
  }
  
  async executeInAllTabs(
    pattern: string,
    action: ActionDefinition
  ): Promise<Record<number, ActionResult>> {
    const tabs = await chrome.tabs.query({ url: pattern });
    const results: Record<number, ActionResult> = {};
    
    for (const tab of tabs) {
      if (!tab.id) continue;
      results[tab.id] = await this.executeInTab(tab.id, action);
    }
    
    return results;
  }
  
  async compareAcrossTabs(
    tabIds: number[],
    selector: string
  ): Promise<Record<number, string>> {
    const results: Record<number, string> = {};
    
    for (const tabId of tabIds) {
      const snapshot = await this.snapshotTab(tabId);
      const element = snapshot.refs.find(r => 
        r.ref === selector || r.label.includes(selector)
      );
      results[tabId] = element?.text || '';
    }
    
    return results;
  }
}
```

#### C. Macros et Workflows

**Nouveau fichier: `lib/workflows.ts`**
```typescript
export interface Workflow {
  id: string;
  name: string;
  description: string;
  steps: WorkflowStep[];
  variables?: Record<string, unknown>;
}

export interface WorkflowStep {
  type: 'action' | 'condition' | 'loop' | 'variable';
  action?: ActionDefinition;
  condition?: {
    check: string; // JavaScript expression
    then: WorkflowStep[];
    else?: WorkflowStep[];
  };
  loop?: {
    items: string; // Variable name or selector
    do: WorkflowStep[];
  };
  variable?: {
    name: string;
    value: string; // JavaScript expression
  };
}

export class WorkflowExecutor {
  async execute(
    workflow: Workflow,
    context: Record<string, unknown> = {}
  ): Promise<WorkflowResult> {
    const variables = { ...workflow.variables, ...context };
    const results: StepResult[] = [];
    
    for (const step of workflow.steps) {
      const result = await this.executeStep(step, variables);
      results.push(result);
      
      if (!result.ok) {
        break;
      }
    }
    
    return {
      success: results.every(r => r.ok),
      results,
      finalVariables: variables
    };
  }
  
  private async executeStep(
    step: WorkflowStep,
    variables: Record<string, unknown>
  ): Promise<StepResult> {
    switch (step.type) {
      case 'action':
        return this.executeAction(step.action!, variables);
        
      case 'condition':
        const conditionMet = this.evaluateExpression(
          step.condition!.check,
          variables
        );
        const branch = conditionMet ? step.condition!.then : step.condition!.else;
        if (!branch) return { ok: true };
        
        for (const subStep of branch) {
          const result = await this.executeStep(subStep, variables);
          if (!result.ok) return result;
        }
        return { ok: true };
        
      case 'loop':
        const items = this.resolveVariable(step.loop!.items, variables);
        if (!Array.isArray(items)) {
          return { ok: false, detail: 'loop items not an array' };
        }
        
        for (const item of items) {
          variables['$item'] = item;
          for (const subStep of step.loop!.do) {
            const result = await this.executeStep(subStep, variables);
            if (!result.ok) return result;
          }
        }
        return { ok: true };
        
      case 'variable':
        variables[step.variable!.name] = this.evaluateExpression(
          step.variable!.value,
          variables
        );
        return { ok: true };
    }
  }
}
```

---

### Phase 4: Intégration Backend (Priorité Moyenne)

#### A. Nouveaux Endpoints API

**À ajouter dans `backends-extension/`**:

```python
# profile_endpoints.py
@app.post("/profile/load")
async def load_profile(user_id: str):
    """Load user profile from Supabase"""
    pass

@app.post("/profile/save")
async def save_profile(profile: UserProfile):
    """Save user profile to Supabase"""
    pass

@app.post("/profile/learn")
async def learn_from_action(action: ActionLog):
    """ML: Learn from successful action"""
    # Update user preferences based on patterns
    pass

@app.get("/profile/suggestions/{domain}")
async def get_suggestions(domain: str, user_id: str):
    """Get suggested actions for domain"""
    pass

# workflow_endpoints.py
@app.post("/workflow/execute")
async def execute_workflow(workflow: Workflow, context: dict):
    """Execute a workflow with given context"""
    pass

@app.post("/workflow/save")
async def save_workflow(workflow: Workflow):
    """Save workflow template"""
    pass

@app.get("/workflow/templates")
async def list_workflow_templates():
    """List available workflow templates"""
    pass
```

#### B. Service de Machine Learning

**Nouveau fichier: `backends-extension/ml_service.py`**
```python
from sklearn.cluster import KMeans
import numpy as np

class ActionRecommender:
    def __init__(self):
        self.model = None
        
    def train(self, user_history: List[ActionLog]):
        """Train recommendation model on user history"""
        # Feature extraction
        features = []
        for action in user_history:
            features.append([
                hash(action.domain) % 1000,
                hash(action.action_type) % 100,
                action.success_rate,
                action.frequency
            ])
        
        X = np.array(features)
        self.model = KMeans(n_clusters=5)
        self.model.fit(X)
        
    def recommend(
        self,
        current_domain: str,
        context: dict
    ) -> List[ShortcutAction]:
        """Recommend actions for current context"""
        # Return top N actions based on:
        # 1. Domain similarity
        # 2. Context match
        # 3. Success rate
        # 4. Frequency
        pass
```

---

### Phase 5: Nouvelles Fonctionnalités UI (Priorité Basse)

#### A. Panneau de Raccourcis Contextuels

**Nouveau composant: `components/QuickActions.tsx`**
```typescript
interface QuickAction {
  id: string;
  label: string;
  icon: React.ReactNode;
  command: string;
  hotkey?: string;
}

function QuickActions() {
  const [actions, setActions] = useState<QuickAction[]>([]);
  const currentDomain = new URL(window.location.href).hostname;
  
  useEffect(() => {
    // Load suggestions for current domain
    fetchSuggestionsForDomain(currentDomain).then(setActions);
  }, [currentDomain]);
  
  return (
    <div className="quick-actions">
      <h4>Actions rapides pour {currentDomain}</h4>
      <div className="actions-grid">
        {actions.map(action => (
          <button
            key={action.id}
            className="quick-action-btn"
            onClick={() => executeCommand(action.command)}
          >
            {action.icon}
            <span>{action.label}</span>
            {action.hotkey && (
              <kbd className="hotkey">{action.hotkey}</kbd>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}
```

#### B. Éditeur de Workflows Visuel

**Nouveau composant: `components/WorkflowEditor.tsx`**
```typescript
function WorkflowEditor() {
  const [workflow, setWorkflow] = useState<Workflow>(emptyWorkflow);
  
  return (
    <div className="workflow-editor">
      <WorkflowCanvas
        steps={workflow.steps}
        onAddStep={(step) => addStep(workflow, step)}
        onRemoveStep={(index) => removeStep(workflow, index)}
        onReorderSteps={(from, to) => reorderSteps(workflow, from, to)}
      />
      
      <StepLibrary
        onSelectStep={(template) => addStepFromTemplate(workflow, template)}
      />
      
      <WorkflowControls
        onSave={() => saveWorkflow(workflow)}
        onTest={() => testWorkflow(workflow)}
        onExport={() => exportWorkflow(workflow)}
      />
    </div>
  );
}
```

---

## Priorités d'Implémentation

### Sprint 1 (Semaine 1-2): Fixes UI/UX Critiques
- [ ] Générer design system avec ui-ux-pro-max
- [ ] Corriger transparence et contraste
- [ ] Ajouter cursors et hover states
- [ ] Implémenter design tokens
- [ ] Remplacer emojis par SVG icons

### Sprint 2 (Semaine 3-4): Système de Profil
- [ ] Créer structure UserProfile
- [ ] Implémenter ProfileManager
- [ ] Ajouter onglet Profil dans Side Panel
- [ ] Intégrer sauvegarde Supabase
- [ ] Tracking des actions réussies

### Sprint 3 (Semaine 5-6): Actions Avancées
- [ ] Implémenter drag_drop
- [ ] Implémenter extract_table
- [ ] Implémenter conditional
- [ ] Ajouter support multi-onglets
- [ ] Créer MultiTabCoordinator

### Sprint 4 (Semaine 7-8): Workflows et ML
- [ ] Implémenter WorkflowExecutor
- [ ] Créer éditeur visuel de workflows
- [ ] Ajouter service de recommandation ML
- [ ] Implémenter Quick Actions contextuelles

---

## Métriques de Succès

### UI/UX
- ✅ Contrast ratio ≥ 4.5:1 pour tout le texte
- ✅ Tous les éléments interactifs ont `cursor: pointer`
- ✅ Hover states sans layout shift
- ✅ Focus states visibles pour keyboard navigation
- ✅ Aucun emoji comme icon

### Profil Utilisateur
- ✅ Profil chargé en < 500ms
- ✅ Préférences synchronisées entre sessions
- ✅ Suggestions contextuelles en < 200ms
- ✅ Taux d'utilisation des raccourcis > 30%

### Actions
- ✅ 15+ types d'actions disponibles
- ✅ Taux de succès > 85%
- ✅ Support multi-onglets fonctionnel
- ✅ Workflows exécutés sans erreur

### Performance
- ✅ Extension load time < 100ms
- ✅ Widget visible en < 50ms
- ✅ Snapshot generation < 300ms
- ✅ Memory usage < 50MB

---

## Technologies et Dépendances

### Nouvelles Dépendances NPM
```json
{
  "dependencies": {
    "@heroicons/react": "^2.0.0",        // SVG icons
    "react-beautiful-dnd": "^13.1.1",    // Drag & drop
    "reactflow": "^11.0.0",              // Workflow visual editor
    "zustand": "^4.0.0",                 // State management
    "immer": "^10.0.0"                   // Immutable state
  }
}
```

### Nouvelles Dépendances Python (Backend)
```python
scikit-learn==1.3.0     # ML recommendations
pandas==2.0.0           # Data processing
numpy==1.24.0           # Numerical operations
```

---

## Notes de Migration

### Breaking Changes
- ❌ Aucun breaking change pour les utilisateurs existants
- ✅ Profil créé automatiquement au premier lancement
- ✅ Ancienne adaptation conservée et migrée

### Rétrocompatibilité
- Les anciennes actions continuent de fonctionner
- Les préférences existantes sont migrées automatiquement
- L'API backend reste compatible

---

## Ressources et Documentation

### Design System
- Documentation générée dans `design-system/MASTER.md`
- Tokens dans `design-tokens.css`
- Exemples dans `design-system/examples/`

### API
- OpenAPI spec dans `backends-extension/openapi.yaml`
- Exemples dans `backends-extension/examples/`

### Workflows
- Templates dans `workflows/templates/`
- Documentation dans `docs/workflows.md`

---

## Questions Ouvertes

1. **Stockage des workflows**: Supabase ou local storage?
2. **ML training**: Client-side (TensorFlow.js) ou server-side?
3. **Multi-langue**: Supporter anglais + français?
4. **Permissions**: Quelles nouvelles permissions Chrome nécessaires?
5. **Pricing**: Fonctionnalités premium vs free?

---

## Prochaines Étapes Immédiates

1. **Valider le plan avec l'équipe**
2. **Générer design system avec ui-ux-pro-max**
3. **Créer tickets dans Jira/GitHub Issues**
4. **Commencer Sprint 1: Fixes UI/UX**
5. **Préparer environnement de dev pour ML**
