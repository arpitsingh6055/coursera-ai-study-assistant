// popup.js — choose the AI and start on the open Coursera tab
QuizSettings.bindForm(document);

async function start(type) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  try {
    await chrome.tabs.sendMessage(tab.id, { type });
    window.close();
  } catch {
    // Nothing answers on other sites, or on a Coursera tab that was open before the extension was loaded.
    document.getElementById('message').textContent = 'Open a Coursera course page, reload it once, then try again.';
  }
}
document.getElementById('solve-all-btn').addEventListener('click', () => start('TRIGGER_SOLVE_ALL'));
document.getElementById('auto-solve-btn').addEventListener('click', () => start('TRIGGER_START'));
