async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}
async function startQuestionnaireOnActiveTab() {
  const tab = await getActiveTab();
  if (!tab) {
    throw new Error('Aucun onglet actif trouvé.');
  }
  if (tab.url.startsWith('chrome://') || tab.url.startsWith('edge://')) {
    throw new Error("L'extension ne peut pas fonctionner sur cette page.");
  }
  try {
    await chrome.tabs.sendMessage(tab.id, { action: 'START_VOICE_QUEST' });
  } catch (err) {
    try {
      await chrome.scripting.insertCSS({
        target: { tabId: tab.id },
        files: ['style.css']
      });
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['page-extraction.js', 'page-adaptation.js', 'content.js']
      });
      await chrome.tabs.sendMessage(tab.id, { action: 'START_VOICE_QUEST' });
    } catch (injectErr) {
      throw injectErr;
    }
  }
}
chrome.commands.onCommand.addListener(async (command) => {
  if (command === 'open-questionnaire') {
    await startQuestionnaireOnActiveTab();
  }
});
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.action === 'START_VOICE_QUEST') {
    startQuestionnaireOnActiveTab()
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }
});
