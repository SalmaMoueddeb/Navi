# 🚀 Guide d'Intégration - Fixes Vocaux

## ✅ Fichiers Déjà Modifiés

1. ✅ **services/voice/phrases.js** - Wake phrases élargies + fuzzy matching
2. ✅ **services/NaviContextManager.js** - Ajout switchSite() et goToPreviousSite()
3. ✅ **services/naviIntentClassifier.js** - Nouveau fichier créé

## 📝 Fichiers à Modifier Manuellement

### 1. components/NaviAuthScreen.js

**Localisation**: Ligne ~193 (chercher "// Password: optional keyboard path")

**Action**: Appliquer le patch depuis `NaviAuthScreen.PATCH.js`

**Résumé du changement**:
- Ajouter une branche pour capturer le mot de passe dicté directement
- Garder l'option clavier avec "taper"
- Ne jamais lire le mot de passe à voix haute

---

### 2. app/_layout.js

**Localisation**: Section voice setup dans useEffect

**Action**: Intégrer l'intent classifier dans le wake word listener

**Code à ajouter en haut du fichier**:
```javascript
import { interpretCommand, INTENTS } from '@/services/naviIntentClassifier';
import { submitUserTurn } from '@/services/NaviBrowserConversation';
```

**Code à modifier dans le useEffect** (chercher `startWakeWordListener`):

```javascript
const started = await naviVoice.startWakeWordListener(async (command, meta) => {
  console.log('[Voice] Wake detected:', command);
  
  // ══════════════════════════════════════════════════════════════
  // NOUVEAU: Classifier l'intent AVANT d'entrer en conversation
  // ══════════════════════════════════════════════════════════════
  const interpretation = interpretCommand(command);
  console.log('[Voice] Intent:', interpretation);
  
  // Gérer les intents directs (sans conversation)
  if (interpretation.action) {
    switch (interpretation.action.type) {
      case 'navigate_auth':
        // "Connecter" ou "S'inscrire" → Navigation vers auth
        await naviVoice.speak(
          interpretation.action.mode === 'login' 
            ? "Je vous emmène à la connexion." 
            : "Je vous emmène à l'inscription."
        );
        
        // TODO: Implémenter navigation vers votre écran auth
        // Si vous avez un AuthScreen navigable:
        // router.push('/auth') ou équivalent
        
        // Temporaire: Démarrer directement le voice guide si AuthScreen existe
        // authScreenRef?.current?.startVoiceGuide();
        return;
      
      case 'navigate':
        // "Va sur boulanger.com" → Navigation directe
        await naviVoice.speak(`J'ouvre ${interpretation.entities.site}`);
        router.push('/(tabs)/');
        await submitUserTurn(`Va sur ${interpretation.entities.url}`, { 
          interactionMode: 'voice' 
        });
        return;
      
      case 'stop_conversation':
        // "Arrête" → Ne rien faire
        await naviVoice.speak("D'accord.");
        return;
    }
  }
  // ══════════════════════════════════════════════════════════════
  
  // Le reste du code existant pour enterConversation...
  const conversationStarted = await naviVoice.enterConversation({
    seedUtterance: command,
    announce: false,
    
    onUtterance: async (text) => {
      if (!text) {
        await naviVoice.speak("Oui, je t'écoute.");
        return;
      }
      
      // ══════════════════════════════════════════════════════════════
      // NOUVEAU: Classifier aussi pendant la conversation
      // ══════════════════════════════════════════════════════════════
      const turnIntent = interpretCommand(text);
      
      if (turnIntent.action && turnIntent.action.type === 'navigate_auth') {
        await naviVoice.exitConversation({ resumeWake: true });
        await naviVoice.speak("Je vous emmène à la connexion.");
        // router.push('/auth');
        return;
      }
      // ══════════════════════════════════════════════════════════════
      
      const result = await submitUserTurn(text, { interactionMode: 'voice' });
      
      if (result?.started === 'handoff') {
        router.push('/(tabs)/');
      }
    },
    
    // ... reste du code existant
  });
});
```

---

### 3. services/NaviBrowserConversation.js

**Action**: Ajouter la reprise automatique de conversation

**Code à ajouter en haut**:
```javascript
import naviVoice from '@/components/NaviVoice';
import { prefersVoice } from './naviVoiceSession';
```

**Code à modifier dans submitUserTurn** (début de la fonction):

```javascript
export async function submitUserTurn(
  text,
  { interactionMode = 'text', speak = null, image = null, imageUri = null } = {}
) {
  const trimmed = String(text || '').trim();
  if (!trimmed && !image) return { route: 'ignored' };

  const shouldSpeak = speak == null ? interactionMode === 'voice' : speak;
  const contextManager = getNaviContextManager();
  const sessionContext = contextManager.getContextForPrompt();

  // ══════════════════════════════════════════════════════════════
  // NOUVEAU: Sauvegarder l'état de conversation
  // ══════════════════════════════════════════════════════════════
  const wasInConversation = naviVoice.inConversation;
  const shouldResumeConversation = wasInConversation && prefersVoice();
  
  if (wasInConversation) {
    const conv = naviVoice._conversation;
    if (conv) conv.paused = true;
  }
  // ══════════════════════════════════════════════════════════════

  // ... reste du code existant ...
}
```

**Code à ajouter AVANT chaque return** dans submitUserTurn:

```javascript
// ══════════════════════════════════════════════════════════════
// NOUVEAU: Reprendre la conversation
// ══════════════════════════════════════════════════════════════
if (shouldResumeConversation) {
  const conv = naviVoice._conversation;
  if (conv) {
    conv.paused = false;
    conv.skipEmpty = false;
  }
}
// ══════════════════════════════════════════════════════════════
```

---

## 🧪 Tests à Effectuer

### Test 1: Mot de Passe Vocal
```
1. Démarrer voice guide dans login
2. Dire email
3. Quand demandé le mot de passe, le DICTER directement
4. Confirmer
✅ Le mot de passe doit être capturé!
```

### Test 2: Intent "Connecter"
```
1. Dire "Connecter" (sans "Hey Navi")
2. Vérifier navigation vers auth
✅ Doit ouvrir l'écran de connexion!
```

### Test 3: Wake Word Variations
```
1. Essayer: "Navi", "Navie", "Navy", "Hey Navi"
2. Toutes doivent être détectées
✅ Fuzzy matching fonctionne!
```

### Test 4: Conversation Continue
```
1. "Hey Navi"
2. "Va sur boulanger.com"
3. Sans dire "Hey Navi" à nouveau:
   "Cherche des smartphones"
✅ Doit continuer d'écouter!
```

### Test 5: Multi-Sites
```
1. "Va sur fnac.com"
2. "Cherche des TVs"
3. "Va sur darty.fr"
4. "Cherche des TVs"
5. "Retour" ou "Précédent"
✅ Doit revenir sur fnac avec le contexte!
```

---

## 📊 Checklist de Déploiement

- [ ] Backup du code actuel
- [ ] Appliquer patch NaviAuthScreen.js
- [ ] Modifier app/_layout.js (intent classifier)
- [ ] Modifier NaviBrowserConversation.js (conversation continue)
- [ ] Test 1: Mot de passe vocal
- [ ] Test 2: Intent "connecter"
- [ ] Test 3: Wake word variations
- [ ] Test 4: Conversation continue
- [ ] Test 5: Multi-sites
- [ ] Tests de régression
- [ ] Déploiement

---

## 🆘 Troubleshooting

### Problème: "Connecter" ne fait rien
**Solution**: Vérifier que l'intent classifier est bien importé et appelé dans app/_layout.js

### Problème: Mot de passe toujours pas capturé
**Solution**: Vérifier que le patch NaviAuthScreen.js a été appliqué correctement (ligne ~193)

### Problème: Wake word pas détecté
**Solution**: Vérifier que phrases.js a bien été modifié avec fuzzy matching

### Problème: Conversation s'arrête après action
**Solution**: Vérifier que NaviBrowserConversation.js a le code de reprise de conversation

---

## 📞 Support

Si vous rencontrez des problèmes:
1. Vérifiez les logs console pour les erreurs
2. Testez chaque fix individuellement
3. Comparez avec les fichiers .PATCH fournis
4. Demandez de l'aide avec les logs d'erreur spécifiques
