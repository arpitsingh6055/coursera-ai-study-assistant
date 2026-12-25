// popup.js — the AI choice, and what can be done on the open tab
QuizSettings.controls(document.getElementById('choice'), true);

(async () => {
  const message = document.getElementById('message');
  const open = document.getElementById('open');
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const page = await chrome.tabs.sendMessage(tab.id, { type: 'PAGE_INFO' }).catch(() => null);
  const text = {
    quiz: 'A quiz is open. The panel on the page suggests answers.',
    assignment: 'An assignment is open. The panel on the page writes a draft.',
    review: 'A classmate’s work is open. The panel lists what is left to judge.',
    course: 'The panel shows what is left in this course and when it is due.',
    none: 'Open a quiz or assignment in one of your courses.',
  };
  // Nothing answers on other sites, or on a Coursera tab that was open before the extension was loaded.
  message.textContent = page ? text[page.kind] : 'Open a Coursera course, or reload it if it is already open.';
  open.hidden = !page || page.kind === 'none';
  open.addEventListener('click', async () => {
    await chrome.tabs.sendMessage(tab.id, { type: 'OPEN_PANEL' }).catch(() => undefined);
    window.close();
  });
})();
