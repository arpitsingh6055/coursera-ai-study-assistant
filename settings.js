// settings.js — the person's AI choice. Shared by the popup, the settings page and content.js.
(function () {
  'use strict';

  const SERVICES = { chatgpt: 'ChatGPT', claude: 'Claude', gemini: 'Gemini' };
  const DEFAULTS = { service: 'chatgpt', backup: 'none', thinking: false };

  function clean(raw) {
    const s = { ...DEFAULTS, ...(raw || {}) };
    if (!SERVICES[s.service]) s.service = DEFAULTS.service;
    if (!SERVICES[s.backup] || s.backup === s.service) s.backup = 'none';
    return { service: s.service, backup: s.backup, thinking: s.thinking === true };
  }

  async function load() {
    return clean((await chrome.storage.local.get('aiChoice')).aiChoice);
  }

  async function save(settings) {
    const next = clean(settings);
    await chrome.storage.local.set({ aiChoice: next });
    return next;
  }

  /** Connects the three controls (#ai-service, #ai-backup, #ai-thinking); every change is saved at once. */
  async function bindForm(doc) {
    const service = doc.getElementById('ai-service');
    const backup = doc.getElementById('ai-backup');
    const thinking = doc.getElementById('ai-thinking');
    const show = s => {
      service.value = s.service;
      for (const o of backup.options) o.disabled = o.value === s.service;
      backup.value = s.backup;
      thinking.checked = s.thinking;
    };
    show(await load());
    const store = async () =>
      show(await save({ service: service.value, backup: backup.value, thinking: thinking.checked }));
    for (const el of [service, backup, thinking]) el.addEventListener('change', store);
  }

  globalThis.QuizSettings = { SERVICES, load, save, bindForm };
})();
