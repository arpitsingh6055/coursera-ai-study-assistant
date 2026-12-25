// settings.js — the person's AI choice, and the controls for it (panel, popup and settings page).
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

  const load = async () => clean((await chrome.storage.local.get('aiChoice')).aiChoice);

  async function save(change) {
    const next = clean({ ...(await load()), ...change });
    await chrome.storage.local.set({ aiChoice: next });
    return next;
  }

  /** Small DOM builder. Strings always become text, never markup. */
  function h(tag, props = {}, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k in el && typeof v !== 'string') el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    el.append(...children.flat().filter(c => c !== null && c !== undefined && c !== false));
    return el;
  }

  /** Fills `root` with the AI choice; `full` adds the backup and thinking settings. */
  async function controls(root, full) {
    const group = `ai-${Math.random().toString(36).slice(2)}`;
    const draw = s => {
      const pick = h('div', { class: 'segments', role: 'radiogroup', 'aria-label': 'AI to ask' },
        Object.entries(SERVICES).map(([id, name]) =>
          h('label', {}, h('input', { type: 'radio', name: group, value: id, checked: id === s.service, onchange: () => save({ service: id }) }), h('span', {}, name))));
      const more = full && [
        h('label', { class: 'row' }, h('span', {}, 'If it fails, ask'),
          h('select', { id: 'ai-backup', onchange: e => save({ backup: e.target.value }) },
            h('option', { value: 'none', selected: s.backup === 'none' }, 'No one'),
            Object.entries(SERVICES).filter(([id]) => id !== s.service).map(([id, name]) => h('option', { value: id, selected: id === s.backup }, name)))),
        h('label', { class: 'row' }, h('span', {}, 'Think longer when offered'),
          h('input', { type: 'checkbox', id: 'ai-thinking', checked: s.thinking, onchange: e => save({ thinking: e.target.checked }) })),
      ];
      const focused = (root.getRootNode().activeElement || document.activeElement)?.value;
      const had = root.contains(root.getRootNode().activeElement);
      root.replaceChildren(pick, ...(more || []));
      if (had) [...root.querySelectorAll('input, select')].find(i => i.value === focused)?.focus();
    };
    draw(await load());
    const changed = (c, area) => {
      if (!root.isConnected) chrome.storage.onChanged.removeListener(changed);
      else if (area === 'local' && c.aiChoice) draw(clean(c.aiChoice.newValue));
    };
    chrome.storage.onChanged.addListener(changed);
  }

  globalThis.QuizSettings = { SERVICES, load, save, controls, h };
})();
