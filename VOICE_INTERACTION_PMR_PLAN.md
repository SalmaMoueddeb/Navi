# 🎤 Plan d'Amélioration - Interaction Vocale pour PMR

## 🎯 Objectif Principal
**Rendre Navi 100% utilisable par commande vocale pour les Personnes à Mobilité Réduite (PMR)**

---

## ❌ Problèmes Actuels Identifiés

### 1. **Problème Critique: Login/Signup Vocal**
- ❌ Ne comprend pas le format email dicté
- ❌ N'écoute pas le mot de passe correctement
- ❌ Pas de feedback vocal clair sur ce qui a été capturé

### 2. **Problème: Activation Vocale ("Hey Navi")**
- ❌ "Hey Navi" ne démarre pas toujours le chat
- ❌ Variations du wake word pas reconnues ("Salut Navi", "Dis Navi", etc.)
- ❌ Délai trop long entre wake word et début d'écoute

### 3. **Problème: Interaction Continue**
- ❌ Utilisateur doit cliquer sur le bouton micro à chaque fois
- ❌ Pas de mode "mains-libres" continu
- ❌ L'agent ne continue pas d'écouter après avoir répondu

### 4. **Problème: Arrêt de la Conversation**
- ❌ Mots de fin mal reconnus ("arrêter", "si tous", "stop")
- ❌ Pas de liste complète de phrases de sortie
- ❌ Parfois continue d'écouter même après demande d'arrêt

### 5. **Problème: Feedback Vocal Insuffisant**
- ❌ Ne dit pas ce qu'il fait pendant une action
- ❌ Pas de confirmation vocale des clics/remplissages
- ❌ Erreurs affichées visuellement mais pas parlées



---

## ✅ Solutions Détaillées

### Solution 1: Améliorer le Login/Signup Vocal

#### A) Amélioration de la Capture Email

**Problème actuel**: `spokenToEmail()` ne gère pas tous les cas

**Améliorations à apporter**:

```javascript
// services/calculations/voiceAuthFlow.js

function spokenToEmail(raw) {
  let text = String(raw || '')
    .toLowerCase()
    .trim();
  
  // 1. Normaliser les séparateurs
  text = text
    .replace(/\s*(arobase|arrobase|at|chez|a)\s*/gi, '@')
    .replace(/\s*(point|dot|points)\s*/gi, '.')
    .replace(/\s*(tiret|trait d'union|dash|moins)\s*/gi, '-')
    .replace(/\s*(underscore|tiret bas|souligné|underscores)\s*/gi, '_');
  
  // 2. Gérer les domaines communs dictés en français
  const domainReplacements = {
    'gmail': 'gmail',
    'g mail': 'gmail',
    'je mail': 'gmail',
    'hotmail': 'hotmail',
    'outlook': 'outlook',
    'yahoo': 'yahoo',
    'orange': 'orange',
    'free': 'free',
    'sfr': 'sfr',
    'laposte': 'laposte',
    'wanadoo': 'wanadoo',
  };
  
  for (const [spoken, correct] of Object.entries(domainReplacements)) {
    const regex = new RegExp(`\\b${spoken}\\b`, 'gi');
    text = text.replace(regex, correct);
  }
  
  // 3. Nettoyer les espaces
  text = text.replace(/\s+/g, '');
  
  // 4. Corrections communes
  text = text
    .replace(/@@+/g, '@')  // Double arobase
    .replace(/\.{2,}/g, '.')  // Points multiples
    .replace(/@\./g, '@')  // @ suivi direct de point
    .replace(/\.@/g, '@');  // Point avant @
  
  return text;
}
```



#### B) Amélioration de la Capture Mot de Passe

**Problème**: Le mot de passe n'est pas écouté correctement (on-device uniquement)

**Solution**: Offrir deux méthodes avec confirmation claire

```javascript
// Nouveau prompt plus clair
const PROMPTS = {
  name: 'Comment vous appelez-vous ?',
  email: 'Quelle est votre adresse email ? Dictez lettre par lettre si besoin.',
  password: 'Maintenant, votre mot de passe. Vous pouvez le dicter, ou dire "taper" pour utiliser le clavier.',
};

// Nouvelle logique de capture mot de passe
async function capturePassword({ onDeviceReady, allowTyping = true }) {
  // Option 1: Dicter (on-device preferred)
  if (onDeviceReady) {
    await naviVoice.speak(PROMPTS.password);
    const result = await naviVoice.speakThenListen({
      say: null,  // Déjà parlé
      onDevice: true,
      retries: 2,
      emptyPrompt: "Je n'ai rien entendu. Dictez votre mot de passe, ou dites 'taper'."
    });
    
    if (result.text && result.text.toLowerCase() !== 'taper') {
      // Confirmation SANS lire le mot de passe
      await naviVoice.speak(
        `J'ai noté un mot de passe de ${result.text.length} caractères. C'est correct ?`
      );
      const confirm = await naviVoice.speakThenListen({
        say: null,
        retries: 1
      });
      
      if (isAffirmative(confirm.text)) {
        return { password: result.text, method: 'voice' };
      }
    }
  }
  
  // Option 2: Clavier
  if (allowTyping) {
    await naviVoice.speak("D'accord, tapez votre mot de passe. Dites 'prêt' quand vous avez fini.");
    return { password: null, method: 'keyboard', waitForTyping: true };
  }
  
  return { password: null, method: 'failed' };
}
```



#### C) Exemple de Flow Complet Login Vocal

```javascript
// Nouveau fichier: services/VoiceAuthenticationFlow.js

export class VoiceAuthenticationFlow {
  constructor() {
    this.values = {};
    this.attempts = {};
  }

  async executeLogin() {
    await naviVoice.speak("Connexion vocale. Je vous écoute.");
    
    // 1. Email
    const emailResult = await this.captureEmail();
    if (!emailResult.ok) {
      await naviVoice.speak("Je n'ai pas compris votre email. Utilisez le clavier.");
      return { success: false, useKeyboard: true };
    }
    this.values.email = emailResult.value;
    
    // 2. Mot de passe
    const passwordResult = await this.capturePassword();
    if (!passwordResult.ok) {
      return { success: false, useKeyboard: true };
    }
    this.values.password = passwordResult.value;
    
    // 3. Confirmation finale
    await naviVoice.speak("Email et mot de passe enregistrés. Je vous connecte.");
    return { success: true, values: this.values };
  }

  async captureEmail(maxAttempts = 3) {
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const prompt = attempt === 1 
        ? "Quelle est votre adresse email ?"
        : "Réessayons. Dictez votre email lentement.";
      
      const result = await naviVoice.speakThenListen({
        say: prompt,
        retries: 1,
        emptyPrompt: "Je n'ai rien entendu."
      });
      
      if (!result.ok || !result.text) continue;
      
      const email = spokenToEmail(result.text);
      
      if (!email.includes('@') || !email.includes('.')) {
        await naviVoice.speak("Cette adresse semble incorrecte.");
        continue;
      }
      
      // Lire lettre par lettre pour confirmation
      const spelled = email.split('').join(' ');
      await naviVoice.speak(`J'ai noté: ${spelled}. C'est correct ?`);
      
      const confirm = await naviVoice.speakThenListen({
        say: null,
        retries: 1
      });
      
      if (isAffirmative(confirm.text)) {
        return { ok: true, value: email };
      }
    }
    
    return { ok: false };
  }

  async capturePassword() {
    // Voir code précédent
  }
}
```



---

### Solution 2: Améliorer le Wake Word ("Hey Navi")

#### A) Ajouter Plus de Variantes

**Problème actuel**: Seules quelques phrases sont reconnues

**Solution**: Étendre la liste des wake phrases

```javascript
// services/voice/phrases.js

export const WAKE_PHRASES = [
  // Existantes
  'hey navi',
  'navi',
  
  // Nouvelles variantes françaises
  'eh navi',
  'hé navi',
  'salut navi',
  'bonjour navi',
  'dis navi',
  'ok navi',
  'alors navi',
  'écoute navi',
  
  // Variantes courtes
  'hey',
  'écoute',
  
  // Variantes d'urgence
  'navi aide',
  'navi aidez moi',
  'navi stp',
  'navi s\'il te plaît',
];

// Normalisation plus agressive
export function matchesWakePhrase(text) {
  const normalized = String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')  // Supprimer accents
    .replace(/[^a-z0-9\s]/g, '')      // Garder que lettres/chiffres
    .trim();
  
  return WAKE_PHRASES.some(phrase => {
    const normalizedPhrase = phrase
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9\s]/g, '');
    
    // Match exact OU au début de la phrase
    return normalized === normalizedPhrase || 
           normalized.startsWith(normalizedPhrase + ' ');
  });
}
```



#### B) Contextual Strings pour iOS

**Optimisation**: Aider le moteur de reconnaissance iOS

```javascript
// components/NaviVoice.js - startWakeWordListener()

ExpoSpeechRecognitionModule.start({
  lang: LANG,
  interimResults: true,
  continuous: true,
  contextualStrings: [
    // ÉLARGIR cette liste
    'Navi',
    'Hey Navi',
    'Salut Navi',
    'Bonjour Navi',
    'Dis Navi',
    'Écoute Navi',
    'Ok Navi',
    'Aide',
    'Écoute',
  ],
});
```

---

### Solution 3: Mode Mains-Libres Automatique

#### A) Auto-Start Conversation Mode

**Problème**: Utilisateur doit cliquer pour activer le micro

**Solution**: Démarrer automatiquement en mode conversation après wake word

```javascript
// Modifier app/_layout.js

useEffect(() => {
  // Démarrer wake word au lancement de l'app
  const startVoiceMode = async () => {
    const started = await naviVoice.startWakeWordListener(async (command, meta) => {
      // Wake word détecté!
      console.log('[Voice] Wake detected:', command);
      
      // NOUVEAU: Entrer directement en mode conversation
      const conversationStarted = await naviVoice.enterConversation({
        seedUtterance: command,  // Le texte après "hey navi"
        announce: false,  // Pas besoin de dire "Oui ?"
        
        onUtterance: async (text) => {
          if (!text) {
            // Premier wake sans commande - demander ce qu'ils veulent
            await naviVoice.speak("Oui, je t'écoute.");
            return;
          }
          
          // Envoyer au système de chat
          const result = await submitUserTurn(text, { interactionMode: 'voice' });
          
          // Si handoff vers browser, changer de tab
          if (result?.started === 'handoff') {
            router.push('/(tabs)/');
          }
        },
        
        onPartial: (partial) => {
          // Afficher transcription en temps réel
          console.log('[Voice] Hearing:', partial);
        },
        
        onListeningChange: (listening) => {
          // Mettre à jour UI (icône micro, etc.)
          setVoiceListening(listening);
        },
        
        onIdleExit: () => {
          // Après 2 tours vides, reprendre le wake word
          naviVoice.speak("Je repasse en veille. Dis 'Hey Navi' quand tu as besoin.");
        }
      });
      
      if (!conversationStarted) {
        console.warn('[Voice] Could not start conversation');
      }
    });
    
    if (!started) {
      console.warn('[Voice] Wake word listener not available');
    }
  };
  
  startVoiceMode();
  
  return () => {
    naviVoice.stopWakeWordListener();
  };
}, []);
```



#### B) Indicateur Visuel pour PMR

**Important**: Pour les utilisateurs sourds-aveugles partiels

```javascript
// Nouveau composant: components/VoiceStatusIndicator.js

import { useEffect, useState } from 'react';
import { View, Text, StyleSheet, Animated } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

export function VoiceStatusIndicator() {
  const [status, setStatus] = useState('idle');  // 'idle', 'listening', 'speaking', 'thinking'
  const pulseAnim = useRef(new Animated.Value(1)).current;
  
  useEffect(() => {
    // S'abonner aux changements d'état vocal
    naviVoice.onSpeakStart = () => setStatus('speaking');
    naviVoice.onSpeakEnd = () => setStatus('idle');
    
    const unsubscribe = subscribeVoiceListening((listening) => {
      setStatus(listening ? 'listening' : 'idle');
    });
    
    return unsubscribe;
  }, []);
  
  useEffect(() => {
    if (status === 'listening') {
      // Animation pulse pour le micro
      Animated.loop(
        Animated.sequence([
          Animated.timing(pulseAnim, { toValue: 1.3, duration: 600, useNativeDriver: true }),
          Animated.timing(pulseAnim, { toValue: 1, duration: 600, useNativeDriver: true }),
        ])
      ).start();
    } else {
      pulseAnim.setValue(1);
    }
  }, [status]);
  
  if (status === 'idle') return null;
  
  const config = {
    listening: {
      icon: 'mic',
      color: '#FF4444',
      text: "J'écoute...",
      bg: '#FFE5E5'
    },
    speaking: {
      icon: 'volume-high',
      color: '#4CAF50',
      text: 'Navi parle...',
      bg: '#E5F5E5'
    },
    thinking: {
      icon: 'ellipsis-horizontal',
      color: '#FFA500',
      text: 'Réflexion...',
      bg: '#FFF3E5'
    }
  };
  
  const current = config[status];
  
  return (
    <Animated.View 
      style={[
        styles.container, 
        { backgroundColor: current.bg, transform: [{ scale: pulseAnim }] }
      ]}
      accessibilityLiveRegion="polite"
      accessibilityLabel={current.text}
    >
      <Ionicons name={current.icon} size={24} color={current.color} />
      <Text style={[styles.text, { color: current.color }]}>
        {current.text}
      </Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    top: 100,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 999,
    borderWidth: 2,
    borderColor: 'rgba(0,0,0,0.1)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 8,
    elevation: 8,
    zIndex: 9999,
  },
  text: {
    fontSize: 16,
    fontWeight: '700',
  }
});
```



---

### Solution 4: Améliorer les Phrases d'Arrêt

#### A) Liste Complète de Stop Phrases

```javascript
// services/voice/phrases.js

export const STOP_PHRASES = [
  // Français explicites
  'arrête',
  'arrêter',
  'stop',
  'stoppe',
  'arrête d\'écouter',
  'arrête de m\'écouter',
  'arrête ça',
  
  // Français polis
  's\'il te plaît arrête',
  'merci arrête',
  'c\'est bon',
  'c\'est tout',
  'ça suffit',
  'j\'ai fini',
  
  // Variantes "si tous" (mal reconnu)
  'si tous',
  'si tout',
  'sit\'out',
  'sitout',
  
  // Variantes informelles
  'ça va',
  'ok merci',
  'merci navi',
  'au revoir',
  'bye',
  'à plus',
  'ciao',
  
  // Commandes de mise en veille
  'va dormir',
  'en veille',
  'pause',
  'mets en pause',
  'reviens plus tard',
];

export function isStopPhrase(text) {
  const normalized = String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, '')
    .trim();
  
  return STOP_PHRASES.some(phrase => {
    const normalizedPhrase = phrase
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9\s]/g, '');
    
    // Match exact OU phrase contient le mot d'arrêt
    return normalized === normalizedPhrase || 
           normalized.includes(normalizedPhrase);
  });
}
```



#### B) Confirmation d'Arrêt

```javascript
// Modifier _runConversationLoop dans NaviVoice.js

if (isStopPhrase(text)) {
  // Messages d'arrêt variés
  const exitMessages = [
    'D\'accord, je repasse en veille. À bientôt !',
    'Compris, je m\'arrête. Dis "Hey Navi" quand tu as besoin.',
    'Pas de problème, je te laisse. À plus !',
    'Ok, je me mets en pause. Appelle-moi si besoin.',
  ];
  
  const randomMessage = exitMessages[Math.floor(Math.random() * exitMessages.length)];
  
  await this.speak(randomMessage);
  await this.exitConversation({ resumeWake: true });
  break;
}
```

---

### Solution 5: Feedback Vocal Complet pour les Actions

#### A) Narrator Service

**Nouveau service**: Décrit TOUT ce que Navi fait

```javascript
// Nouveau fichier: services/NaviNarrator.js

class NaviNarrator {
  constructor() {
    this.enabled = true;
    this.verbosity = 'normal';  // 'minimal', 'normal', 'detailed'
  }

  setVerbosity(level) {
    this.verbosity = level;
  }

  // Navigation
  async narrateNavigation(url) {
    if (!this.enabled) return;
    const domain = new URL(url).hostname.replace('www.', '');
    await naviVoice.speakAside(`J'ouvre ${domain}`);
  }

  // Recherche
  async narrateSearch(query) {
    if (!this.enabled) return;
    await naviVoice.speakAside(`Je recherche ${query}`);
  }

  async narrateSearchResults(count) {
    if (!this.enabled) return;
    if (count === 0) {
      await naviVoice.speakAside("Aucun résultat trouvé.");
    } else if (count === 1) {
      await naviVoice.speakAside("Un résultat trouvé.");
    } else {
      await naviVoice.speakAside(`${count} résultats trouvés.`);
    }
  }

  // Formulaires
  async narrateFormField(field, value) {
    if (!this.enabled) return;
    const messages = {
      email: `Email rempli : ${value}`,
      name: `Nom rempli : ${value}`,
      search: `Recherche : ${value}`,
      password: 'Mot de passe rempli.',
    };
    await naviVoice.speakAside(messages[field] || `Champ ${field} rempli.`);
  }

  // Clics
  async narrateClick(elementDescription) {
    if (!this.enabled) return;
    await naviVoice.speakAside(`Je clique sur ${elementDescription}`);
  }

  // Scroll
  async narrateScroll(direction) {
    if (!this.enabled || this.verbosity === 'minimal') return;
    await naviVoice.speakAside(`Je fais défiler vers le ${direction}`);
  }

  // Erreurs
  async narrateError(error) {
    if (!this.enabled) return;
    await naviVoice.speakAside(`Erreur : ${error}`);
  }

  // Filtres
  async narrateFilter(filterType, value) {
    if (!this.enabled) return;
    const messages = {
      price: `Filtrage par prix : moins de ${value} euros`,
      rating: `Filtrage par note : ${value} étoiles et plus`,
      brand: `Filtrage par marque : ${value}`,
    };
    await naviVoice.speakAside(messages[filterType] || 'Filtre appliqué.');
  }

  // Résultats structurés
  async narrateProductList(products) {
    if (!this.enabled) return;
    
    if (this.verbosity === 'minimal') {
      await naviVoice.speakAside(`${products.length} produits affichés.`);
      return;
    }
    
    // Lire les 3 premiers
    const top3 = products.slice(0, 3);
    let description = `Voici les ${Math.min(3, products.length)} premiers : `;
    
    for (let i = 0; i < top3.length; i++) {
      const p = top3[i];
      description += `${i + 1}, ${p.name}, ${p.price} euros. `;
    }
    
    if (products.length > 3) {
      description += `Et ${products.length - 3} autres produits.`;
    }
    
    await naviVoice.speakAside(description);
  }

  // Chargement
  async narrateLoading(isLoading) {
    if (!this.enabled || this.verbosity === 'minimal') return;
    if (isLoading) {
      await naviVoice.speakAside("Chargement en cours...");
    } else {
      await naviVoice.speakAside("Chargement terminé.");
    }
  }
}

export const naviNarrator = new NaviNarrator();
export default naviNarrator;
```



#### B) Intégration du Narrator dans les Actions

```javascript
// Modifier services/NaviBrowserConversation.js

import naviNarrator from './NaviNarrator';

export async function submitUserTurn(text, options = {}) {
  const trimmed = String(text || '').trim();
  if (!trimmed && !options.image) return { route: 'ignored' };
  
  const contextManager = getNaviContextManager();
  const sessionContext = contextManager.getContextForPrompt();
  
  const response = await sendChatMessage(trimmed, {
    ...options,
    pageContext: host?.getPageContext?.() || null,
    sessionContext,
  });
  
  if (!response || response.isError) {
    // NOUVEAU: Narrer les erreurs
    if (options.interactionMode === 'voice') {
      await naviNarrator.narrateError(response.errorMessage || 'Une erreur est survenue');
    }
    return { route: 'chat', response };
  }
  
  // NOUVEAU: Narrer selon le type d'action
  if (options.interactionMode === 'voice') {
    switch (response.action) {
      case 'navigate':
        await naviNarrator.narrateNavigation(response.url);
        break;
      
      case 'search':
        await naviNarrator.narrateSearch(response.query);
        break;
      
      case 'fill_form':
        await naviNarrator.narrateFormField(response.field, response.value);
        break;
      
      case 'click':
        await naviNarrator.narrateClick(response.elementDescription);
        break;
    }
    
    // Narrer les résultats
    if (response.searchResults && response.searchResults.length > 0) {
      contextManager.updateAfterSearch(response.query, response.searchResults, response.site);
      await naviNarrator.narrateSearchResults(response.searchResults.length);
      
      // Optionnel: Lire les premiers résultats
      if (naviNarrator.verbosity === 'detailed') {
        await naviNarrator.narrateProductList(response.searchResults);
      }
    }
  }
  
  return { route: 'chat', response };
}
```



---

## 🎛️ Paramètres d'Accessibilité

### Nouveau Panneau de Paramètres Vocaux

```javascript
// Nouveau fichier: components/VoiceSettingsPanel.js

import { View, Text, Switch, TouchableOpacity, StyleSheet } from 'react-native';
import Slider from '@react-native-community/slider';

export function VoiceSettingsPanel() {
  const [voiceEnabled, setVoiceEnabled] = useState(naviVoice.isEnabled);
  const [narratorEnabled, setNarratorEnabled] = useState(naviNarrator.enabled);
  const [verbosity, setVerbosity] = useState(naviNarrator.verbosity);
  const [speechRate, setSpeechRate] = useState(0.95);
  const [speechPitch, setSpeechPitch] = useState(1.1);
  const [autoConversation, setAutoConversation] = useState(true);

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Paramètres Vocaux</Text>
      
      {/* Mode Vocal Activé */}
      <View style={styles.setting}>
        <Text style={styles.label}>Mode vocal</Text>
        <Switch 
          value={voiceEnabled}
          onValueChange={(v) => {
            setVoiceEnabled(v);
            naviVoice.isEnabled = v;
          }}
        />
      </View>
      
      {/* Narrateur (décrit les actions) */}
      <View style={styles.setting}>
        <Text style={styles.label}>Narrateur (décrit les actions)</Text>
        <Switch 
          value={narratorEnabled}
          onValueChange={(v) => {
            setNarratorEnabled(v);
            naviNarrator.enabled = v;
          }}
        />
      </View>
      
      {/* Niveau de détail */}
      <View style={styles.setting}>
        <Text style={styles.label}>Niveau de détail</Text>
        <View style={styles.segmented}>
          {['minimal', 'normal', 'detailed'].map(level => (
            <TouchableOpacity
              key={level}
              style={[
                styles.segment,
                verbosity === level && styles.segmentActive
              ]}
              onPress={() => {
                setVerbosity(level);
                naviNarrator.setVerbosity(level);
              }}
            >
              <Text style={styles.segmentText}>
                {level === 'minimal' ? 'Minimal' : 
                 level === 'normal' ? 'Normal' : 'Détaillé'}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>
      
      {/* Vitesse de parole */}
      <View style={styles.setting}>
        <Text style={styles.label}>Vitesse de parole: {speechRate.toFixed(2)}x</Text>
        <Slider
          style={styles.slider}
          minimumValue={0.5}
          maximumValue={1.5}
          value={speechRate}
          onValueChange={setSpeechRate}
          onSlidingComplete={(value) => {
            // Mettre à jour la config
            VOICE_CONFIG.rate = value;
          }}
        />
      </View>
      
      {/* Hauteur de voix */}
      <View style={styles.setting}>
        <Text style={styles.label}>Hauteur: {speechPitch.toFixed(2)}</Text>
        <Slider
          style={styles.slider}
          minimumValue={0.5}
          maximumValue={2.0}
          value={speechPitch}
          onValueChange={setSpeechPitch}
          onSlidingComplete={(value) => {
            VOICE_CONFIG.pitch = value;
          }}
        />
      </View>
      
      {/* Conversation automatique */}
      <View style={styles.setting}>
        <Text style={styles.label}>
          Démarrer automatiquement après "Hey Navi"
        </Text>
        <Switch 
          value={autoConversation}
          onValueChange={setAutoConversation}
        />
      </View>
      
      {/* Test */}
      <TouchableOpacity 
        style={styles.testButton}
        onPress={() => {
          naviVoice.speak("Bonjour, ceci est un test de la voix de Navi.");
        }}
      >
        <Text style={styles.testButtonText}>Tester la voix</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: 20,
  },
  title: {
    fontSize: 24,
    fontWeight: 'bold',
    marginBottom: 20,
  },
  setting: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 15,
    borderBottomWidth: 1,
    borderBottomColor: '#E0E0E0',
  },
  label: {
    fontSize: 16,
    flex: 1,
  },
  segmented: {
    flexDirection: 'row',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#007AFF',
    overflow: 'hidden',
  },
  segment: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: '#FFF',
  },
  segmentActive: {
    backgroundColor: '#007AFF',
  },
  segmentText: {
    fontSize: 14,
  },
  slider: {
    width: 200,
  },
  testButton: {
    marginTop: 30,
    backgroundColor: '#007AFF',
    padding: 15,
    borderRadius: 12,
    alignItems: 'center',
  },
  testButtonText: {
    color: '#FFF',
    fontSize: 16,
    fontWeight: '600',
  }
});
```



---

## 📋 Plan d'Implémentation

### Phase 1: Fixes Critiques Login/Signup (3 jours)

**Priorité 1**: Les PMR DOIVENT pouvoir se connecter

- [ ] **Jour 1**: Améliorer `spokenToEmail()`
  - Ajouter domaines communs (gmail, hotmail, etc.)
  - Gérer les variantes dictées
  - Tests avec vraies dictées vocales
  - Fichier: `services/calculations/voiceAuthFlow.js`

- [ ] **Jour 2**: Améliorer capture mot de passe
  - Option dictée + option clavier
  - Confirmation sans lire le mot de passe
  - Feedback vocal clair
  - Fichier: `services/VoiceAuthenticationFlow.js` (nouveau)

- [ ] **Jour 3**: Flow complet + tests
  - Créer `VoiceAuthenticationFlow` class
  - Intégrer dans écran login/signup
  - Tests utilisateurs PMR
  - Documentation

**Livrables**:
- Login/Signup 100% vocal fonctionnel
- Tests automatisés du flow
- Documentation utilisateur

---

### Phase 2: Wake Word et Auto-Conversation (3 jours)

**Priorité 2**: Interaction mains-libres

- [ ] **Jour 1**: Élargir wake phrases
  - Ajouter 20+ variantes françaises
  - Améliorer normalisation
  - Tests avec accents/variations
  - Fichier: `services/voice/phrases.js`

- [ ] **Jour 2**: Auto-start conversation
  - Modifier `app/_layout.js`
  - Démarrer wake word au lancement
  - Entrer en conversation automatiquement
  - Fichiers: `app/_layout.js`, `components/NaviVoice.js`

- [ ] **Jour 3**: Indicateur visuel
  - Créer `VoiceStatusIndicator` component
  - Animation pulse pour écoute
  - États: idle/listening/speaking/thinking
  - Fichier: `components/VoiceStatusIndicator.js` (nouveau)

**Livrables**:
- "Hey Navi" fonctionne à 95%+
- Mode conversation automatique
- Indicateur visuel accessible

---

### Phase 3: Stop Phrases et Narrator (3 jours)

**Priorité 3**: Contrôle et feedback

- [ ] **Jour 1**: Stop phrases complètes
  - Ajouter 30+ variantes d'arrêt
  - Gérer "si tous" (mal reconnu)
  - Confirmation d'arrêt variée
  - Fichier: `services/voice/phrases.js`

- [ ] **Jour 2**: Créer Narrator service
  - Créer `NaviNarrator` class
  - Méthodes pour chaque action
  - 3 niveaux de verbosité
  - Fichier: `services/NaviNarrator.js` (nouveau)

- [ ] **Jour 3**: Intégrer narrator
  - Narrer navigation, recherche, clics
  - Narrer résultats de recherche
  - Narrer erreurs
  - Fichier: `services/NaviBrowserConversation.js`

**Livrables**:
- Arrêt vocal fiable
- Narrateur décrivant toutes les actions
- Verbosité configurable

---

### Phase 4: Paramètres et Accessibilité (2 jours)

**Priorité 4**: Personnalisation

- [ ] **Jour 1**: Panneau de paramètres
  - Créer `VoiceSettingsPanel`
  - On/off pour chaque feature
  - Sliders vitesse/hauteur
  - Fichier: `components/VoiceSettingsPanel.js` (nouveau)

- [ ] **Jour 2**: Intégration et tests
  - Ajouter dans Settings screen
  - Sauvegarder préférences (AsyncStorage)
  - Tests avec utilisateurs PMR
  - Documentation

**Livrables**:
- Panneau de paramètres vocaux complet
- Préférences sauvegardées
- Guide d'accessibilité

---

### Phase 5: Tests E2E et Optimisation (2 jours)

**Priorité 5**: Validation

- [ ] **Tests E2E vocaux**
  - Scénario 1: Login complet vocal
  - Scénario 2: Recherche + filtrage vocal
  - Scénario 3: Navigation multi-pages
  - Scénario 4: Gestion d'erreurs

- [ ] **Optimisations**
  - Réduire latence wake → écoute
  - Améliorer détection accents régionaux
  - Optimiser mémoire (long running voice)
  - Performance monitoring

**Livrables**:
- Suite de tests E2E vocaux
- Rapport de performance
- Corrections de bugs

---

## 📊 Estimation Totale

- **Phase 1**: 3 jours (CRITIQUE)
- **Phase 2**: 3 jours (IMPORTANT)
- **Phase 3**: 3 jours (IMPORTANT)
- **Phase 4**: 2 jours
- **Phase 5**: 2 jours

**Total**: ~13 jours (2.5 semaines)



---

## 🧪 Scénarios de Test pour PMR

### Scénario 1: Connexion 100% Vocale

```
PMR: [Ouvre l'app]
Navi: "Salut ! Moi c'est Navi, ton assistant personnel..."

PMR: "Hey Navi"
Navi: "Oui, je t'écoute."

PMR: "Connexion"
Navi: "Content de te revoir ! Quelle est votre adresse email ?"

PMR: "jean point dupont arobase gmail point com"
Navi: "J'ai noté: j e a n point d u p o n t arobase g m a i l point c o m. C'est correct ?"

PMR: "Oui"
Navi: "Parfait ! Et votre mot de passe ? Dictez-le, ou dites 'taper' pour utiliser le clavier."

PMR: "mon mot de passe est soleil 2024"
Navi: "J'ai noté un mot de passe de 15 caractères. C'est correct ?"

PMR: "Oui"
Navi: "Parfait, je vous connecte."
[Connexion réussie]

✅ SUCCÈS: L'utilisateur s'est connecté sans toucher l'écran
```

---

### Scénario 2: Recherche et Filtrage Vocal

```
PMR: "Hey Navi"
Navi: "Oui ?"

PMR: "Cherche des smartphones sur Boulanger"
Navi: "J'ouvre boulanger.com"
[Navigation]
Navi: "Je recherche smartphones"
[Recherche]
Navi: "15 résultats trouvés. Voici les 3 premiers: 1, Samsung Galaxy A54, 279 euros. 2, iPhone 13, 699 euros. 3, Xiaomi Redmi Note 12, 199 euros. Et 12 autres produits."

PMR: "Filtre par prix moins de 300 euros"
Navi: "Filtrage par prix : moins de 300 euros"
[Filtre appliqué]
Navi: "5 résultats filtrés."

PMR: "Montre-moi le moins cher"
[Tri par prix]
Navi: "Le produit le moins cher est: Xiaomi Redmi Note 12, 199 euros."

PMR: "Ouvre-le"
Navi: "J'ouvre la page produit"
[Navigation vers le produit]

PMR: "Lis-moi les caractéristiques"
Navi: "Écran 6,67 pouces. Mémoire 128 Go. Batterie 5000 mAh..."

PMR: "Merci, arrête"
Navi: "Compris, je me mets en pause. Appelle-moi si besoin."

✅ SUCCÈS: Recherche, filtrage, tri, et navigation 100% vocale
```

---

### Scénario 3: Gestion d'Erreur Vocale

```
PMR: "Hey Navi"
Navi: "Oui ?"

PMR: "Ouvre darty point fr"
Navi: "J'ouvre darty.fr"
[Navigation]

PMR: "Cherche des aspirateurs"
Navi: "Je recherche aspirateurs"
[Tentative de recherche]
Navi: "Je n'arrive pas à trouver le champ de recherche sur cette page. Voulez-vous que j'essaie de recharger la page, ou de chercher visuellement ?"

PMR: "Cherche visuellement"
Navi: "Je prends un screenshot pour localiser le champ"
[Vision AI]
Navi: "Trouvé ! Je clique maintenant."
[Recherche réussie]
Navi: "12 résultats trouvés."

✅ SUCCÈS: Erreur gérée avec alternatives vocales
```

---

### Scénario 4: Arrêt en Français Naturel

```
PMR: "Hey Navi"
Navi: "Oui ?"

PMR: "C'est bon"
Navi: "D'accord, je repasse en veille. À bientôt !"

[Plus tard]

PMR: "Hey Navi"
Navi: "Oui ?"

PMR: "Si tous"  [mal reconnu de "stop"]
Navi: "Ok, je me mets en pause. Appelle-moi si besoin."

[Plus tard]

PMR: "Salut Navi"
Navi: "Oui ?"

PMR: "Ça suffit merci"
Navi: "Pas de problème, je te laisse. À plus !"

✅ SUCCÈS: Toutes les variantes d'arrêt fonctionnent
```

---

## 🔍 Autres Problèmes Potentiels à Vérifier

### 1. **Accents Régionaux**
- Test avec accents: Paris, Marseille, Québec, Belgique, Suisse
- Vérifier wake word avec différents accents
- Ajuster contextualStrings si nécessaire

### 2. **Bruit Ambiant**
- Test dans environnement bruyant
- Activer noise cancellation si disponible
- Augmenter le seuil de confiance

### 3. **Vitesse de Parole**
- Test avec parole lente (personnes âgées)
- Test avec parole rapide
- Ajuster timeouts en conséquence

### 4. **Longues Sessions**
- Vérifier memory leaks après 30min d'écoute
- Tester batterie avec wake word continu
- Optimiser si nécessaire

### 5. **Interruptions**
- Test: Appel téléphonique pendant conversation
- Test: Notification pendant écoute
- Test: App en background puis foreground

### 6. **Permissions**
- Demander micro au premier lancement
- Expliquer pourquoi (accessibilité PMR)
- Guider vers settings si refusé



---

## 📝 Checklist de Déploiement

### Avant de Commencer
- [ ] Backup du code actuel
- [ ] Tester fonctions vocales existantes
- [ ] Documenter bugs actuels
- [ ] Préparer devices de test (iOS + Android)

### Phase 1: Login/Signup Vocal
- [ ] Améliorer `spokenToEmail()` avec domaines
- [ ] Créer `VoiceAuthenticationFlow` class
- [ ] Tester avec 10 emails différents dictés
- [ ] Tester capture mot de passe on-device
- [ ] Intégrer dans screens login/signup
- [ ] Tests avec utilisateurs PMR (si possible)

### Phase 2: Wake Word
- [ ] Élargir liste WAKE_PHRASES (20+ variantes)
- [ ] Améliorer `matchesWakePhrase()` normalisation
- [ ] Ajouter contextualStrings iOS
- [ ] Tester "Hey Navi", "Salut Navi", "Écoute Navi"
- [ ] Auto-start conversation après wake
- [ ] Tests avec différents accents

### Phase 3: Conversation Continue
- [ ] Modifier `app/_layout.js` pour auto-start
- [ ] Créer `VoiceStatusIndicator` component
- [ ] Intégrer indicateur dans toutes les screens
- [ ] Tester conversation multi-tours
- [ ] Tester idle exit après 2 tours vides

### Phase 4: Stop Phrases
- [ ] Élargir liste STOP_PHRASES (30+ variantes)
- [ ] Gérer "si tous" et variantes
- [ ] Messages d'arrêt variés
- [ ] Tester tous les mots d'arrêt
- [ ] Confirmer wake word redémarre après stop

### Phase 5: Narrator
- [ ] Créer `NaviNarrator` class
- [ ] Implémenter toutes les méthodes de narration
- [ ] Intégrer dans `submitUserTurn`
- [ ] Intégrer dans agent actions
- [ ] Tester 3 niveaux de verbosité
- [ ] Vérifier que parole ne se chevauche pas

### Phase 6: Paramètres
- [ ] Créer `VoiceSettingsPanel` component
- [ ] Ajouter dans Settings screen
- [ ] Implémenter sauvegarde AsyncStorage
- [ ] Charger préférences au lancement
- [ ] Tester tous les sliders/switches

### Tests E2E
- [ ] Scénario 1: Login complet vocal
- [ ] Scénario 2: Recherche + filtrage vocal
- [ ] Scénario 3: Navigation multi-pages
- [ ] Scénario 4: Gestion d'erreurs
- [ ] Scénario 5: Longue session (30min)
- [ ] Scénario 6: Interruptions (appels, etc.)

### Documentation
- [ ] Guide utilisateur vocal
- [ ] Guide développeur (API vocale)
- [ ] Vidéo démo pour PMR
- [ ] FAQ accessibilité

### Déploiement
- [ ] Code review
- [ ] Tests beta avec PMR
- [ ] Merge dans develop
- [ ] Tests de régression complets
- [ ] Merge dans main
- [ ] Déploiement staging
- [ ] Déploiement production
- [ ] Monitoring vocal (analytics)

---

## 🎯 Critères de Succès

### Critères Fonctionnels
- ✅ Login/Signup 100% vocal en < 2 minutes
- ✅ Wake word détecté à 95%+ (toutes variantes)
- ✅ Conversation continue sans clic
- ✅ Stop phrases reconnues à 95%+
- ✅ Toutes les actions narrées vocalement
- ✅ Latence wake → écoute < 1 seconde
- ✅ Pas de mémoire leak après 1h d'écoute

### Critères UX
- ✅ Feedback vocal immédiat (< 500ms)
- ✅ Confirmations claires à chaque étape
- ✅ Erreurs expliquées vocalement
- ✅ Alternatives proposées en cas d'échec
- ✅ Pas de chevauche

ment de parole

### Critères Accessibilité
- ✅ 100% utilisable sans toucher l'écran
- ✅ Compatible avec accents régionaux
- ✅ Fonctionne dans bruit ambiant léger
- ✅ Respecte vitesse de parole utilisateur
- ✅ Indicateurs visuels pour sourds partiels
- ✅ Paramètres personnalisables

---

## 🚀 Prochaines Étapes

**Que voulez-vous que je fasse maintenant ?**

1. **Commencer Phase 1** (Login/Signup vocal - CRITIQUE pour PMR)
2. **Créer les fichiers de base** (NaviNarrator, VoiceAuthenticationFlow, etc.)
3. **Améliorer spokenToEmail() maintenant** (fix rapide)
4. **Voir un prototype de l'interface** (VoiceStatusIndicator mockup)
5. **Autre chose ?**

**Dites-moi le numéro ou décrivez ce que vous voulez !** 🎤

---

## 📚 Ressources et Références

### Documentation
- [Expo Speech Recognition](https://docs.expo.dev/versions/latest/sdk/speech-recognition/)
- [React Native Voice](https://github.com/react-native-voice/voice)
- [Expo Speech (TTS)](https://docs.expo.dev/versions/latest/sdk/speech/)
- [WCAG 2.1 Guidelines](https://www.w3.org/WAI/WCAG21/quickref/)

### Tests Accessibilité
- VoiceOver (iOS) testing
- TalkBack (Android) testing
- Voice Access (Android) testing

### Benchmarks
- Siri response time: ~800ms
- Google Assistant: ~600ms
- Alexa: ~1200ms
- **Objectif Navi**: < 1000ms

