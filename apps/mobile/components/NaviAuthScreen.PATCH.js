/**
 * PATCH pour NaviAuthScreen.js
 * 
 * INSTRUCTIONS:
 * Remplacer le bloc de code à partir de la ligne ~193 où il y a:
 * "// Password: optional keyboard path (« taper »)."
 * 
 * CHERCHER CE BLOC (lignes 193-233):
 */

/*
      // Password: optional keyboard path (« taper »).
      if (step.field === 'password' && isTypingRequest(heard.text)) {
        await naviVoice.speak(
          "D'accord, tapez votre mot de passe. Dites « prêt » quand vous avez fini."
        );
        setShowPassword(false);
        setTimeout(() => passwordInputRef.current?.focus?.(), 300);
        const ready = await naviVoice.speakThenListen({
          say: '',
          retries: 2,
          quietEmptyRetries: 1,
          emptyPrompt: "Dites « prêt » quand le mot de passe est tapé.",
        });
        if (voiceCancelled.current) return;
        if (!isReadyAfterTyping(ready.text) && !isAffirmative(ready.text)) {
          await naviVoice.speak('On réessaie le mot de passe.');
          continue;
        }
        const livePassword = String(passwordLiveRef.current || password || '').trim();
        if (!livePassword) {
          await naviVoice.speak("Je n'ai pas trouvé de mot de passe. On réessaie.");
          continue;
        }
        voiceValues.current.password = livePassword;
        setPassword(livePassword);
        const lengthConfirm = passwordLengthConfirm(livePassword);
        const confirm = await naviVoice.speakThenListen({
          say: lengthConfirm,
          retries: 1,
          quietEmptyRetries: 1,
          emptyPrompt: 'Dites oui ou non.',
        });
        if (voiceCancelled.current) return;
        if (!confirm.ok || isNegative(confirm.text) || !isAffirmative(confirm.text)) {
          await naviVoice.speak('D'accord, on recommence le mot de passe.');
          voiceValues.current.password = '';
          setPassword('');
          continue;
        }
        continue;
      }
*/

/**
 * REMPLACER PAR CE NOUVEAU CODE:
 */

// ══════════════════════════════════════════════════════════════
// FIX: Capture directe du mot de passe OU option clavier
// ══════════════════════════════════════════════════════════════
if (step.field === 'password' && isTypingRequest(heard.text)) {
  // Option 1: Clavier (si l'utilisateur dit "taper")
  await naviVoice.speak(
    "D'accord, tapez votre mot de passe. Dites « prêt » quand vous avez fini."
  );
  setShowPassword(false);
  setTimeout(() => passwordInputRef.current?.focus?.(), 300);
  
  const ready = await naviVoice.speakThenListen({
    say: '',
    retries: 2,
    quietEmptyRetries: 1,
    emptyPrompt: "Dites « prêt » quand le mot de passe est tapé.",
  });
  
  if (voiceCancelled.current) return;
  
  if (!isReadyAfterTyping(ready.text) && !isAffirmative(ready.text)) {
    await naviVoice.speak('On réessaie le mot de passe.');
    continue;
  }
  
  const livePassword = String(passwordLiveRef.current || password || '').trim();
  if (!livePassword) {
    await naviVoice.speak("Je n'ai pas trouvé de mot de passe. On réessaie.");
    continue;
  }
  
  voiceValues.current.password = livePassword;
  setPassword(livePassword);
  
  const lengthConfirm = passwordLengthConfirm(livePassword);
  const confirm = await naviVoice.speakThenListen({
    say: lengthConfirm,
    retries: 1,
    quietEmptyRetries: 1,
    emptyPrompt: 'Dites oui ou non.',
  });
  
  if (voiceCancelled.current) return;
  
  if (!confirm.ok || isNegative(confirm.text) || !isAffirmative(confirm.text)) {
    await naviVoice.speak('D'accord, on recommence le mot de passe.');
    voiceValues.current.password = '';
    setPassword('');
    continue;
  }
  
  continue;
}

// NOUVEAU: Option 2: Dictée directe du mot de passe
if (step.field === 'password') {
  const value = String(heard.text || '').trim();
  
  if (!heard.ok || !value || value.length < 1) {
    await naviVoice.speak(
      "Je n'ai pas bien entendu votre mot de passe. Réessayez, ou dites 'taper' pour le clavier."
    );
    continue;
  }
  
  // Confirmer sans lire le mot de passe (sécurité!)
  const lengthConfirm = passwordLengthConfirm(value);
  const confirm = await naviVoice.speakThenListen({
    say: lengthConfirm,
    retries: 1,
    quietEmptyRetries: 1,
    emptyPrompt: 'Dites oui pour confirmer, non pour recommencer.',
  });
  
  if (voiceCancelled.current) return;
  
  if (!confirm.ok || isNegative(confirm.text)) {
    await naviVoice.speak('D'accord, on recommence le mot de passe.');
    continue;
  }
  
  if (!isAffirmative(confirm.text)) {
    const again = await naviVoice.speakThenListen({
      say: 'Dites oui pour valider, ou non pour refaire.',
      retries: 1,
      quietEmptyRetries: 1,
    });
    
    if (voiceCancelled.current) return;
    
    if (!isAffirmative(again.text)) {
      await naviVoice.speak('D'accord, on recommence le mot de passe.');
      continue;
    }
  }
  
  // Capturer le mot de passe
  voiceValues.current.password = value;
  passwordLiveRef.current = value;
  setPassword(value);
  
  continue;
}
// ══════════════════════════════════════════════════════════════

/**
 * RÉSULTAT:
 * - Si l'utilisateur dit "taper" → Clavier
 * - Si l'utilisateur dicte son mot de passe directement → Capturé!
 * - Confirmation sans jamais lire le mot de passe à voix haute
 */
