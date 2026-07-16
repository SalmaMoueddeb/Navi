// ============================================================================
// CONFIGURATION — URLs des workflows n8n
// ============================================================================
// 1) PROFILE_WEBHOOK_URL : appelé UNE SEULE FOIS, à la fin du questionnaire,
//    pour qu'un agent IA (Mistral) transforme les réponses en profil
//    d'accessibilité structuré (JSON), ensuite sauvegardé dans le navigateur.
// 2) ROUTER_WEBHOOK_URL : appelé à CHAQUE FOIS que l'utilisateur répond à la
//    question "Comment pouvons-nous vous aider aujourd'hui ?" — c'est le
//    workflow "Router" qui classe l'intention (CREATE_ACCOUNT, BROWSER_ACTION,
//    SEARCH_DOCTOR, WEBSITE_ASSISTANT...) et déclenche le bon sous-workflow.
// 3) SIMPLIFY_WEBHOOK_URL : appelé UNIQUEMENT quand le Router classe la
//    demande comme WEBSITE_ASSISTANT. Contrairement aux autres, ce n'est PAS
//    le Router qui l'appelle (il n'a pas accès au DOM de l'onglet actif) :
//    c'est content.js qui envoie directement le HTML de la page courante à
//    l'agent "Page Simplifier", qui renvoie une adaptation (résumé simplifié
//    + CSS + sélecteurs à masquer) appliquée immédiatement sur la page.
const PROFILE_WEBHOOK_URL = 'https://molka123.app.n8n.cloud/webhook/profile';
const ROUTER_WEBHOOK_URL = 'https://molka123.app.n8n.cloud/webhook/voice';
const SIMPLIFY_WEBHOOK_URL = 'https://molka123.app.n8n.cloud/webhook/simplify-page';

let currentStep = 0;
let responses = {};
let questions = [];
let interactionMode = null; // 'voice' | 'text'
let recognizing = false;

let userProfile = {
    type: 'standard',
    fontSize: '16px',
    contrast: 'normal',
    voiceSpeed: 1.0,
    highContrast: false
};

// --- Étape 0 : mode d'interaction, posée AVANT tout le reste -------------
const modeQuestion = {
    id: '__mode__',
    text: "Bienvenue. Je vais personnaliser votre navigation afin de vous aider à utiliser les sites web plus facilement. Voulez-vous une aide vocale ?",
    type: 'choice',
    options: ['Oui', 'Non']
};

const profilingQuestions = [
    {
        id: 'profile_guidance',
        text: 'Comment préférez-vous être guidé ?',
        type: 'choice',
        options: [
            'Je préfère réaliser la démarche seul.',
            'Je préfère être guidé étape par étape.',
            "Je préfère que l'IA réalise le plus d'actions possibles pour moi."
        ]
    },
    {
        id: 'profile_information_density',
        text: 'Comment préférez-vous voir les informations ?',
        type: 'choice',
        options: [
            'Une seule information à la fois.',
            'Quelques informations par étape.',
            'Toutes les informations en même temps.'
        ]
    },
    {
        id: 'profile_text_complexity',
        text: 'Lorsque le texte est compliqué, que préférez-vous ?',
        type: 'choice',
        options: [
            'Une reformulation en langage simple.',
            'Une explication détaillée.',
            'Le texte d’origine.'
        ]
    },
    {
        id: 'profile_focus_support',
        text: 'Qu’est-ce qui vous aide le plus à rester concentré ?',
        type: 'choice',
        options: [
            'Une interface très épurée.',
            'Moins d’animations et d’effets visuels.',
            "L'interface d’origine."
        ]
    },
    {
        id: 'profile_intervention_timing',
        text: 'À quel moment souhaitez-vous que j’intervienne ?',
        type: 'choice',
        options: [
            'Seulement lorsque je le demande.',
            'Lorsque je semble bloqué.',
            'Le plus souvent possible.'
        ]
    }
];

const nameQuestion = { id: 'name', text: 'Quel est votre nom complet ?' };

// Le questionnaire de PROFILAGE seul (sans la question d'aide, qui a son
// propre écran, affiché après — que le profil vienne d'être créé ou qu'il
// soit déjà connu).
const standardQuestions = [
    ...profilingQuestions,
    nameQuestion
];

// La question d'aide vit désormais dans son propre mini-écran de type "chat".
const helpQuestion = {
    id: 'message',
    text: "Comment pouvons-nous vous aider aujourd'hui ?"
};

async function loadQuestions() {
    questions = [modeQuestion, ...standardQuestions];
}

function getFirstMissingQuestionIndex() {
    return questions.findIndex((question) => {
        const answer = responses[question.id];
        return !answer || !String(answer).trim();
    });
}

// --- Profil local instantané (aperçu pendant que l'utilisateur répond) ---
function previewProfile() {
    return applyLocal('standard', '16px', false, 1.0);
}

function applyLocal(type, fontSize, highContrast, voiceSpeed) {
    userProfile = { type, fontSize, contrast: highContrast ? 'high' : 'normal', voiceSpeed, highContrast };
    styleModal();
    return userProfile;
}

function styleModal() {
    const overlay = document.getElementById('voice-quest-overlay');
    if (!overlay) return;
    const container = overlay.querySelector('.quest-container');
    container.style.fontSize = userProfile.fontSize;
    overlay.classList.toggle('high-contrast', !!userProfile.highContrast);
    overlay.classList.toggle('dyslexia-mode', userProfile.type === 'dyslexia');
}

// --- Application GLOBALE au site (persiste au-delà du questionnaire) -----
function applyGlobalAdaptation(profile) {
    ensureBaseStyle();
    document.documentElement.style.setProperty('--aui-font-scale',
        profile.type === 'visual_impairment' ? '1.5' : profile.type === 'elderly' || profile.type === 'dyslexia' ? '1.25' : '1');
    document.body.classList.toggle('aui-high-contrast', !!profile.highContrast);
    document.body.classList.toggle('aui-dyslexia', profile.type === 'dyslexia');
    document.body.classList.toggle('aui-large-targets', profile.type === 'elderly' || profile.type === 'visual_impairment');
}

// --- Voix : synthèse et reconnaissance (natif, gratuit) -------------------
function readText(text, onEnd) {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'fr-FR';
    utterance.rate = userProfile.voiceSpeed;
    if (onEnd) utterance.onend = onEnd;
    window.speechSynthesis.speak(utterance);
}

function readQuestionWithChoices(q) {
    let toRead = q.text;
    if (q.type === 'choice') {
        toRead += '. Options : ' + q.options.map((o, i) => `${i + 1}, ${o}`).join('. ');
    }
    readText(toRead);
}

function listenOnce() {
    return new Promise((resolve, reject) => {
        const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SR) return reject(new Error('SpeechRecognition non supporté'));
        const rec = new SR();
        rec.lang = 'fr-FR';
        rec.onresult = (e) => resolve(e.results[0][0].transcript);
        rec.onerror = (e) => reject(e.error);
        rec.start();
        recognizing = true;
        rec.onend = () => (recognizing = false);
    });
}

function matchChoice(transcript, options) {
    const t = transcript.toLowerCase();
    const numbers = ['un', 'une', 'deux', 'trois', 'quatre'];
    for (let i = 0; i < options.length; i++) {
        if (t.includes(String(i + 1)) || t.includes(numbers[i])) return options[i];
    }
    let best = null, bestScore = 0;
    for (const opt of options) {
        const words = opt.toLowerCase().replace(/[^\wàâäéèêëïîôöùûüç\s]/g, '').split(/\s+/);
        const score = words.filter(w => w.length > 2 && t.includes(w)).length;
        if (score > bestScore) { bestScore = score; best = opt; }
    }
    return best || options[0];
}

// --- Construction de l'UI, une question à la fois (QUESTIONNAIRE) --------
function createUI() {
    if (document.getElementById('voice-quest-overlay')) return;

    const overlay = document.createElement('div');
    overlay.id = 'voice-quest-overlay';
    overlay.innerHTML = `
        <div class="quest-container" role="dialog" aria-modal="true" aria-labelledby="quest-text" tabindex="-1">
            <div id="profile-badge" class="profile-badge hidden"></div>
            <div class="quest-progress-bar"><div id="quest-progress-fill" class="quest-progress-fill"></div></div>
            <div id="quest-progress" class="quest-progress">Question 1 / ${questions.length}</div>
            <div id="quest-text" class="quest-question"></div>
            <div id="quest-choices" class="quest-choices hidden"></div>
            <input type="text" id="quest-input" class="quest-input hidden" placeholder="Votre réponse ici...">
            <div class="quest-buttons">
                <button id="btn-voice" class="btn-voice" title="Écouter la question et les choix">🔊</button>
                <button id="btn-mic" class="btn-mic hidden" title="Répondre à la voix">🎙️</button>
                <button id="btn-prev" class="btn-prev" disabled>← Précédent</button>
                <button id="btn-next" class="btn-next">Suivant →</button>
            </div>
            <div id="profile-display" class="profile-display hidden"></div>
        </div>
    `;
    document.body.appendChild(overlay);

    const container = overlay.querySelector('.quest-container');
    const input = document.getElementById('quest-input');
    const nextBtn = document.getElementById('btn-next');
    const prevBtn = document.getElementById('btn-prev');
    const voiceBtn = document.getElementById('btn-voice');
    const micBtn = document.getElementById('btn-mic');
    const textEl = document.getElementById('quest-text');
    const progressEl = document.getElementById('quest-progress');
    const progressFill = document.getElementById('quest-progress-fill');
    const choicesEl = document.getElementById('quest-choices');
    const profileBadge = document.getElementById('profile-badge');
    const profileDisplay = document.getElementById('profile-display');

    async function handleMicAnswer(q) {
        micBtn.classList.add('listening');
        try {
            const transcript = await listenOnce();
            if (q.type === 'choice') {
                const choice = matchChoice(transcript, q.options);
                input.value = choice;
                highlightChoice(choice);
                await commitCurrentAnswer(choice, true);
            } else {
                input.value = transcript;
                await commitCurrentAnswer(transcript, true);
            }
        } catch {
            readText("Je n'ai pas entendu, réessayez.");
        } finally {
            micBtn.classList.remove('listening');
        }
    }

    function highlightChoice(value) {
        choicesEl.querySelectorAll('.choice-btn').forEach(b => {
            b.classList.toggle('selected', b.innerText === value);
        });
    }

    async function commitCurrentAnswer(rawValue, autoAdvance = false) {
        const q = questions[currentStep];
        const value = String(rawValue || '').trim();

        if (!value) {
            textEl.innerText = '⚠️ Veuillez répondre à cette question.';
            return false;
        }

        if (q.id === '__mode__') {
            interactionMode = value === 'Oui' ? 'voice' : 'text';
        }

        responses[q.id] = value;

        if (autoAdvance) {
            currentStep++;
            updateStep();
        }

        return true;
    }

    const updateStep = () => {
        if (currentStep >= questions.length) return finishQuestionnaire();

        const q = questions[currentStep];
        progressEl.innerText = `Question ${currentStep + 1} / ${questions.length}`;
        progressFill.style.width = `${((currentStep) / questions.length) * 100}%`;
        textEl.innerText = q.text;
        input.value = responses[q.id] || '';

        if (q.type === 'choice') {
            input.classList.add('hidden');
            choicesEl.classList.remove('hidden');
            choicesEl.innerHTML = '';
            q.options.forEach((opt) => {
                const btn = document.createElement('button');
                btn.className = 'choice-btn';
                btn.innerText = opt;
                if (responses[q.id] === opt) btn.classList.add('selected');
                btn.onclick = () => { input.value = opt; highlightChoice(opt); nextBtn.click(); };
                choicesEl.appendChild(btn);
            });
        } else {
            input.classList.remove('hidden');
            choicesEl.classList.add('hidden');
        }

        micBtn.classList.toggle('hidden', interactionMode !== 'voice' && q.id !== '__mode__');

        prevBtn.disabled = currentStep === 0;
        nextBtn.innerText = currentStep === questions.length - 1 ? 'Terminer ✓' : 'Suivant →';

        if (interactionMode === 'voice' || q.id === '__mode__') {
            readQuestionWithChoices(q);
        }
        if (q.type === 'choice') {
            container.focus();
        } else {
            input.focus();
        }

        if (currentStep === profilingQuestions.length) {
            const p = previewProfile();
            profileBadge.classList.remove('hidden');
            profileBadge.innerText = `👾 ${describeProfile(p.type)}`;
            profileDisplay.classList.remove('hidden');
            profileDisplay.innerHTML = `
                <h4>Profil provisoire</h4>
                <p><strong>Type :</strong> ${p.type}</p>
                <p><strong>Confirmé par l'IA à la fin du questionnaire</strong></p>`;
        }
    };

    voiceBtn.onclick = () => readQuestionWithChoices(questions[currentStep]);
    micBtn.onclick = () => handleMicAnswer(questions[currentStep]);

    nextBtn.onclick = () => {
        const value = input.value.trim();
        commitCurrentAnswer(value, true);
    };

    prevBtn.onclick = () => { if (currentStep > 0) { currentStep--; updateStep(); } };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') nextBtn.click(); });

    container.addEventListener('keydown', (e) => {
        const q = questions[currentStep];
        if (q.type !== 'choice' || choicesEl.classList.contains('hidden')) return;

        const key = e.key.toLowerCase();
        let index = -1;

        if (q.id === '__mode__') {
            if (key === 'o' || key === '1') index = 0;
            else if (key === 'n' || key === '2') index = 1;
        } else {
            const digit = parseInt(key, 10);
            if (!isNaN(digit) && digit >= 1 && digit <= q.options.length) index = digit - 1;
        }

        if (index >= 0) {
            const buttons = choicesEl.querySelectorAll('.choice-btn');
            if (buttons[index]) buttons[index].click();
        }
    });

    updateStep();
}

function describeProfile(type) {
    switch (type) {
        case 'elderly': return 'Personne âgée - Grand texte, contraste élevé';
        case 'dyslexia': return 'Dyslexie - Police adaptée, espacement augmenté';
        case 'visual_impairment': return 'Malvoyance - Très grand texte, contraste maximum';
        default: return 'Standard';
    }
}

// --- Fin du questionnaire : un AGENT IA (via n8n /profile) construit le profil
async function finishQuestionnaire() {
    const overlay = document.getElementById('voice-quest-overlay');
    const textEl = document.getElementById('quest-text');

    const missingIndex = getFirstMissingQuestionIndex();
    if (missingIndex !== -1) {
        currentStep = missingIndex;
        textEl.innerText = '⚠️ Merci de répondre à toutes les questions avant l’envoi.';
        setTimeout(() => document.getElementById('voice-quest-overlay') && createUI(), 0);
        return;
    }

    textEl.innerText = "Analyse de votre profil en cours...";
    overlay.querySelector('.quest-buttons').style.display = 'none';
    overlay.querySelector('#quest-input').style.display = 'none';
    overlay.querySelector('#quest-choices').style.display = 'none';
    showSpinner(overlay.querySelector('.quest-container'));

    const payload = {
        interactionMode,
        reponses: responses,
        url: window.location.href,
        date: new Date().toISOString()
    };

    let finalProfile = userProfile;

    try {
        const res = await fetch(PROFILE_WEBHOOK_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        if (!res.ok) throw new Error('n8n error');
        const data = await res.json();
        if (data.profile) finalProfile = data.profile;
    } catch (e) {
        console.warn('n8n indisponible, profil local conservé', e);
    }

    hideSpinner(overlay.querySelector('.quest-container'));
    userProfile = finalProfile;
    applyGlobalAdaptation(userProfile);

    await chrome.storage.local.set({
        aui_profile: userProfile,
        aui_interactionMode: interactionMode,
        aui_name: responses.name || null
    });

    const summary = `Profil confirmé : ${describeProfile(userProfile.type)}.`;
    textEl.innerText = `✅ ${summary}`;
    if (interactionMode === 'voice') readText(summary);

    // Une fois le profil créé, on enchaîne directement sur l'écran d'aide —
    // pas besoin de refermer puis rouvrir la fenêtre.
    setTimeout(() => showHelpPrompt(overlay), 1400);
}

// ============================================================================
// ÉCRAN D'ASSISTANCE — "Comment pouvons-nous vous aider aujourd'hui ?"
// Affiché : (a) juste après la création d'un nouveau profil, ou
//           (b) immédiatement si un profil existait déjà (pas de questionnaire).
// Chaque message envoyé est routé via le workflow n8n "Router" (/webhook/voice)
// qui détermine l'intention (CREATE_ACCOUNT, BROWSER_ACTION, SEARCH_DOCTOR,
// WEBSITE_ASSISTANT, UNKNOWN) et déclenche le sous-workflow correspondant.
// ============================================================================
function showHelpPrompt(existingOverlay) {
    let overlay = existingOverlay || document.getElementById('voice-quest-overlay');
    if (!overlay) {
        overlay = document.createElement('div');
        overlay.id = 'voice-quest-overlay';
        document.body.appendChild(overlay);
    }

    overlay.innerHTML = `
        <div class="quest-container assistant-container" role="dialog" aria-modal="true" aria-labelledby="assistant-title" tabindex="-1">
            <button id="assistant-close" class="assistant-close" aria-label="Fermer">✕</button>
            <div class="card-header">
                <div class="img-avatar" aria-hidden="true">👾</div>
                <div>
                    <div id="assistant-title" class="text-chat">Assistant</div>
                    <div id="profile-badge" class="profile-badge">${describeProfile(userProfile.type)}</div>
                </div>
            </div>
            <div class="card-body">
                <div id="assistant-chat" class="assistant-chat"></div>
                <div class="message-input">
                    <div class="assistant-input-row">
                        <textarea id="assistant-input" class="quest-input assistant-input" placeholder="Écrivez votre demande ici..." rows="1"></textarea>
                        <button id="assistant-mic" class="btn-mic ${interactionMode === 'voice' ? '' : 'hidden'}" title="Parler">🎙️</button>
                        <button id="assistant-send" class="btn-next assistant-send" title="Envoyer">Envoyer</button>
                    </div>
                </div>
            </div>
        </div>
    `;
    styleModal();
    overlay.classList.remove('closing');

    const chat = document.getElementById('assistant-chat');
    const input = document.getElementById('assistant-input');
    const sendBtn = document.getElementById('assistant-send');
    const micBtn = document.getElementById('assistant-mic');
    const closeBtn = document.getElementById('assistant-close');

    function addBubble(text, who = 'bot') {
        const bubble = document.createElement('div');
        bubble.className = `chat-bubble ${who}`;
        bubble.innerText = text;
        chat.appendChild(bubble);
        chat.scrollTop = chat.scrollHeight;
        return bubble;
    }

    function addTypingIndicator() {
        const bubble = document.createElement('div');
        bubble.className = 'chat-bubble bot typing';
        bubble.innerHTML = '<span></span><span></span><span></span>';
        chat.appendChild(bubble);
        chat.scrollTop = chat.scrollHeight;
        return bubble;
    }

    addBubble(`Bonjour${responses.name ? ' ' + responses.name : ''} 👋 ${helpQuestion.text}`, 'bot');
    if (interactionMode === 'voice') {
        readText(`Bonjour. ${helpQuestion.text}`);
    }

    async function handleWebsiteAssistant(userRequestText) {
        const typing = addTypingIndicator();
        try {
            const html = document.documentElement.outerHTML;
            const res = await fetch(SIMPLIFY_WEBHOOK_URL, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    url: window.location.href,
                    html,
                    profile: userProfile,
                    request: userRequestText
                })
            });
            typing.remove();

            if (!res.ok) throw new Error('simplify-page error');
            const data = await res.json();
            const adaptation = data.adaptation || data;
            applyPageAdaptation(adaptation);

            const reply = adaptation.simplifiedSummary
                ? `${adaptation.simplifiedSummary}\n\n✅ J'ai aussi simplifié l'affichage de cette page pour vous.`
                : "✅ J'ai simplifié l'affichage de cette page pour vous.";
            addBubble(reply, 'bot');
            if (interactionMode === 'voice') readText(reply);
        } catch (e) {
            typing.remove();
            const reply = "Désolé, je n'arrive pas à analyser cette page pour le moment. Réessayez dans un instant.";
            addBubble(reply, 'bot');
            if (interactionMode === 'voice') readText(reply);
            console.warn('Erreur Page Simplifier n8n', e);
        }
    }

    async function sendMessage() {
        const text = input.value.trim();
        if (!text) return;
        addBubble(text, 'user');
        input.value = '';
        sendBtn.disabled = true;
        const typing = addTypingIndicator();

        try {
            const res = await fetch(ROUTER_WEBHOOK_URL, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    prompt: text,
                    profile: userProfile,
                    interactionMode,
                    url: window.location.href,
                    date: new Date().toISOString()
                })
            });
            typing.remove();

            if (!res.ok) throw new Error('router error');
            const data = await res.json();
            const output = data.output || data;

            if (output.intent === 'WEBSITE_ASSISTANT') {
                // Le Router a déjà répondu avec l'intention ; c'est ici, côté
                // extension, qu'on envoie le HTML réel de la page active à
                // l'agent "Page Simplifier" (le Router n'y a pas accès).
                await handleWebsiteAssistant(text);
            } else {
                const reply = output.task
                    ? `D'accord : ${output.task}`
                    : "C'est noté, je m'en occupe.";
                addBubble(reply, 'bot');
                if (interactionMode === 'voice') readText(reply);
            }
        } catch (e) {
            typing.remove();
            const reply = "Désolé, je n'arrive pas à joindre l'assistant pour le moment. Réessayez dans un instant.";
            addBubble(reply, 'bot');
            if (interactionMode === 'voice') readText(reply);
            console.warn('Erreur Router n8n', e);
        } finally {
            sendBtn.disabled = false;
            input.focus();
        }
    }

    sendBtn.onclick = sendMessage;
    input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            sendMessage();
        }
    });
    micBtn.onclick = async () => {
        micBtn.classList.add('listening');
        try {
            const transcript = await listenOnce();
            input.value = transcript;
            await sendMessage();
        } catch {
            readText("Je n'ai pas entendu, réessayez.");
        } finally {
            micBtn.classList.remove('listening');
        }
    };
    closeBtn.onclick = () => closeOverlay(overlay);

    input.focus();
}

function closeOverlay(overlay) {
    if (!overlay) return;
    overlay.classList.add('closing');
    setTimeout(() => overlay.remove(), 250);
}

function showSpinner(container) {
    if (container.querySelector('.aui-spinner')) return;
    const spinner = document.createElement('div');
    spinner.className = 'aui-spinner';
    container.appendChild(spinner);
}

function hideSpinner(container) {
    const spinner = container.querySelector('.aui-spinner');
    if (spinner) spinner.remove();
}

// --- Bandeau discret quand un profil est déjà connu -----------------------
function showKnownProfileToast(profile) {
    const existing = document.getElementById('aui-toast');
    if (existing) existing.remove();
    const toast = document.createElement('div');
    toast.id = 'aui-toast';
    toast.innerHTML = `
        <span>👾 ${describeProfile(profile.type)} appliqué</span>
        <button id="aui-toast-redo">Refaire le test</button>
        <button id="aui-toast-close" aria-label="Fermer">✕</button>
    `;
    document.body.appendChild(toast);
    toast.querySelector('#aui-toast-close').onclick = () => toast.remove();
    toast.querySelector('#aui-toast-redo').onclick = async () => {
        await chrome.storage.local.remove(['aui_profile', 'aui_interactionMode', 'aui_name']);
        toast.remove();
        window.dispatchEvent(new CustomEvent('START_VOICE_QUEST'));
    };
    setTimeout(() => toast.remove(), 6000);
}

// --- Point d'entrée : applique le profil connu sans rouvrir le questionnaire
(async function init() {
    const stored = await chrome.storage.local.get(['aui_profile', 'aui_interactionMode', 'aui_name']);
    if (stored.aui_profile) {
        userProfile = stored.aui_profile;
        interactionMode = stored.aui_interactionMode || 'text';
        responses.name = stored.aui_name || undefined;
        applyGlobalAdaptation(userProfile);
        showKnownProfileToast(userProfile);
    }
})();

// --- Déclenché par le clic sur "Lancer le Questionnaire" dans le popup ----
async function startQuestionnaire() {
    const stored = await chrome.storage.local.get(['aui_profile', 'aui_interactionMode', 'aui_name']);

    if (stored.aui_profile) {
        // Profil déjà connu : on saute le questionnaire et on va directement
        // à l'écran "Comment pouvons-nous vous aider aujourd'hui ?".
        userProfile = stored.aui_profile;
        interactionMode = stored.aui_interactionMode || 'text';
        responses.name = stored.aui_name || undefined;
        applyGlobalAdaptation(userProfile);
        showHelpPrompt();
        return;
    }

    await loadQuestions();
    currentStep = 0;
    responses = {};
    interactionMode = null;
    userProfile = { type: 'standard', fontSize: '16px', contrast: 'normal', voiceSpeed: 1.0, highContrast: false };
    createUI();
}

window.addEventListener('START_VOICE_QUEST', () => {
    startQuestionnaire();
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.action === 'START_VOICE_QUEST') {
        startQuestionnaire()
            .then(() => sendResponse({ ok: true }))
            .catch((err) => {
                console.error('Erreur lors du lancement du questionnaire', err);
                sendResponse({ ok: false, error: err?.message || String(err) });
            });
        return true;
    }
});

// ============================================================================
// MOTEUR D'ADAPTATION DE PAGE
// Applique concrètement au DOM de l'onglet actif la réponse de l'agent n8n
// "Page Simplifier" : CSS généré, options de mise en page, éléments à masquer.
// Tout est calculé EN FONCTION DU PROFIL stocké dans le navigateur, et chaque
// adaptation peut être annulée (bouton "Rétablir la page").
// ============================================================================

// CSS de base : donne un sens aux classes posées par applyGlobalAdaptation()
// (aui-high-contrast, aui-dyslexia, aui-large-targets) et à --aui-font-scale.
const AUI_BASE_CSS = `
html { font-size: calc(100% * var(--aui-font-scale, 1)) !important; }
body.aui-high-contrast { background: #000 !important; color: #fff !important; }
body.aui-high-contrast h1, body.aui-high-contrast h2, body.aui-high-contrast h3,
body.aui-high-contrast h4, body.aui-high-contrast h5, body.aui-high-contrast h6,
body.aui-high-contrast p, body.aui-high-contrast li, body.aui-high-contrast span,
body.aui-high-contrast label, body.aui-high-contrast td, body.aui-high-contrast th { color: #fff !important; }
body.aui-high-contrast a { color: #ffd600 !important; text-decoration: underline !important; }
body.aui-high-contrast button, body.aui-high-contrast input,
body.aui-high-contrast select, body.aui-high-contrast textarea { background: #fff !important; color: #000 !important; border: 2px solid #000 !important; }
body.aui-dyslexia, body.aui-dyslexia * { font-family: Verdana, Tahoma, Arial, sans-serif !important; line-height: 1.8 !important; letter-spacing: .05em !important; word-spacing: .12em !important; }
body.aui-large-targets a, body.aui-large-targets button, body.aui-large-targets input,
body.aui-large-targets select, body.aui-large-targets [role="button"] { min-height: 44px !important; min-width: 44px !important; }
`;

function ensureBaseStyle() {
    if (!document.head || document.getElementById('aui-base-style')) return;
    const style = document.createElement('style');
    style.id = 'aui-base-style';
    style.textContent = AUI_BASE_CSS;
    document.head.appendChild(style);
}

// Sélecteurs qu'il est interdit de masquer (contenu essentiel), même si le
// LLM en proposait un par erreur — garde-fou côté extension, en plus de
// celui du workflow n8n ("Build Safe Response").
const AUI_FORBIDDEN_HIDE = new Set([
    'html', 'body', 'main', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'a', 'img',
    'article', 'section', 'div', 'span', 'ul', 'ol', 'li', 'table', 'thead',
    'tbody', 'form', 'input', 'textarea', 'select', 'button', 'label', 'video',
    'audio', 'canvas', '*', ':root'
]);

function isSafeHideSelector(sel) {
    if (typeof sel !== 'string') return false;
    const s = sel.trim();
    if (!s || s.length > 150) return false;
    if (/[{}<>;]/.test(s)) return false; // empêche l'injection de règles CSS
    if (AUI_FORBIDDEN_HIDE.has(s.toLowerCase())) return false;
    // Balise "nue" interdite (ex: 'p', 'div'), mais sélecteur qualifié ok
    // (ex: 'div.encart-pub', 'nav:not([role="main"])')
    const first = s.toLowerCase().split(/[\s>+~:\[#.]/, 1)[0];
    if (first && AUI_FORBIDDEN_HIDE.has(first) && !/[#.:\[]/.test(s)) return false;
    return true;
}

// Nettoie le CSS renvoyé par le LLM avant injection dans la page.
function sanitizeCss(css) {
    const raw = String(css || '').slice(0, 8000);
    // On refuse tout CSS qui masquerait la page entière
    if (/(^|[^\w-])(html|body|main)\s*[,{][^}]*display\s*:\s*none/i.test(raw)) return '';
    return raw
        .replace(/<\/style/gi, '')
        .replace(/@import[^;}]+;?/gi, '')
        .replace(/expression\s*\([^)]*\)/gi, '')
        .replace(/url\s*\(\s*['"]?\s*javascript:[^)]*\)/gi, '')
        .replace(/behavior\s*:[^;}]+;?/gi, '');
}

// CSS déduit des options de mise en page + du profil stocké dans le navigateur.
function buildLayoutCss(layout = {}, profile = {}) {
    const css = [];
    if (layout.columns === 1) {
        css.push('main, article, [role="main"] { max-width: 78ch !important; margin-left: auto !important; margin-right: auto !important; float: none !important; }');
    }
    if (layout.largeButtons) {
        css.push('button, input[type="button"], input[type="submit"], [role="button"] { min-height: 48px !important; padding: 12px 22px !important; font-size: 1.05rem !important; }');
    }
    if (layout.increasedSpacing) {
        css.push('p, li, td, th { line-height: 1.9 !important; margin-bottom: .9em !important; }');
        css.push('h1, h2, h3, h4, h5, h6 { margin-top: 1.2em !important; margin-bottom: .6em !important; }');
    }
    if (layout.hideNonEssential) {
        css.push('iframe[src*="doubleclick" i], iframe[src*="/ads" i], ins, [class*="cookie-banner" i], [id*="cookie-banner" i] { display: none !important; }');
    }
    if (profile.highContrast) {
        css.push('img, video { filter: contrast(1.1); }');
    }
    if (profile.type === 'dyslexia' || profile.type === 'elderly') {
        css.push('* { animation: none !important; transition: none !important; scroll-behavior: auto !important; }');
    }
    return css.join('\n');
}

// Point d'entrée appelé après la réponse du webhook /simplify-page.
function applyPageAdaptation(adaptation) {
    if (!adaptation || typeof adaptation !== 'object') return false;

    ensureBaseStyle();
    applyGlobalAdaptation(userProfile); // réaffirme le profil stocké (taille, contraste...)

    const hideSelectors = (Array.isArray(adaptation.elementsToHideSelectors) ? adaptation.elementsToHideSelectors : [])
        .filter(isSafeHideSelector)
        .slice(0, 20);

    const cssBlocks = [
        '/* Adaptation générée selon le profil navigateur : ' + (userProfile.type || 'standard') + ' */',
        buildLayoutCss(adaptation.layout || {}, userProfile),
        sanitizeCss(adaptation.cssOverrides),
        hideSelectors.length ? hideSelectors.join(',\n') + ' { display: none !important; }' : ''
    ].filter(Boolean).join('\n');

    let styleEl = document.getElementById('aui-page-adaptation');
    if (!styleEl) {
        styleEl = document.createElement('style');
        styleEl.id = 'aui-page-adaptation';
        (document.head || document.documentElement).appendChild(styleEl);
    }
    styleEl.textContent = cssBlocks;

    showAdaptationBadge(adaptation);
    return true;
}

// Petit badge flottant : confirme l'adaptation et permet de l'annuler.
function showAdaptationBadge(adaptation) {
    const old = document.getElementById('aui-adaptation-badge');
    if (old) old.remove();

    const badge = document.createElement('div');
    badge.id = 'aui-adaptation-badge';
    badge.setAttribute('role', 'status');
    badge.style.cssText = 'position:fixed;bottom:16px;left:16px;z-index:2147483645;display:flex;gap:8px;align-items:center;background:#1a1a2e;color:#fff;padding:8px 12px;border-radius:24px;font:14px/1.4 Arial,sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.35);';

    const label = document.createElement('span');
    label.textContent = '👾 Page adaptée' + (adaptation.readingLevel ? ' · ' + adaptation.readingLevel : '');

    const undo = document.createElement('button');
    undo.type = 'button';
    undo.textContent = 'Rétablir la page';
    undo.style.cssText = 'background:#fff;color:#1a1a2e;border:none;border-radius:16px;padding:4px 10px;cursor:pointer;font:inherit;';
    undo.onclick = () => resetPageAdaptation(true);

    const dismiss = document.createElement('button');
    dismiss.type = 'button';
    dismiss.textContent = '✕';
    dismiss.setAttribute('aria-label', 'Masquer ce badge (l’adaptation reste active)');
    dismiss.style.cssText = 'background:transparent;color:#fff;border:none;cursor:pointer;font:inherit;';
    dismiss.onclick = () => badge.remove();

    badge.append(label, undo, dismiss);
    document.body.appendChild(badge);
}

// Annule l'adaptation : la page retrouve son affichage d'origine.
function resetPageAdaptation(announce = false) {
    document.getElementById('aui-page-adaptation')?.remove();
    document.getElementById('aui-adaptation-badge')?.remove();
    if (announce && interactionMode === 'voice') {
        readText("La page est revenue à son affichage d'origine.");
    }
}