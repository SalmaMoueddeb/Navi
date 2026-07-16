async function getActiveTab() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return tab;
}

function isSystemPage(url) {
    return url.startsWith('chrome://') || url.startsWith('edge://');
}

document.getElementById('start-btn').addEventListener('click', async () => {
    const tab = await getActiveTab();

    if (!tab) {
        alert("Impossible de trouver l'onglet actif.");
        return;
    }

    if (isSystemPage(tab.url)) {
        alert("L'extension ne peut pas fonctionner sur cette page.");
        return;
    }

    try {
        await chrome.tabs.sendMessage(tab.id, { action: 'START_VOICE_QUEST' });
        window.close();
    } catch (err) {
        try {
            await chrome.scripting.insertCSS({
                target: { tabId: tab.id },
                files: ['style.css']
            });
            await chrome.scripting.executeScript({
                target: { tabId: tab.id },
                files: ['content.js']
            });
            await chrome.tabs.sendMessage(tab.id, { action: 'START_VOICE_QUEST' });
            window.close();
        } catch (launchErr) {
            alert('Erreur : ' + (launchErr?.message || String(launchErr)));
        }
    }
});

document.getElementById('reset-btn').addEventListener('click', async () => {
    await chrome.storage.local.remove(['aui_profile', 'aui_interactionMode', 'aui_name']);
    document.getElementById('status').innerText = 'Profil réinitialisé ✓';
    document.getElementById('start-btn').innerText = 'Lancer le Questionnaire';
});

// Affiche le profil actuellement enregistré, s'il existe, et adapte le
// libellé du bouton principal : si un profil existe déjà, on saute le
// questionnaire et on ouvre directement l'assistant.
chrome.storage.local.get(['aui_profile'], (data) => {
    if (data.aui_profile) {
        document.getElementById('status').innerText = `Profil actuel : ${data.aui_profile.type}`;
        document.getElementById('start-btn').innerText = "💬 Ouvrir l'assistant";
    }
});
