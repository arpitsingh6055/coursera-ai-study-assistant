// panel.js — the panel on Coursera pages. It lives in a shadow root, so page styles and ours cannot mix.
(function () {
  'use strict';
  const { h } = QuizSettings;

  const STEPS = ['Reading the page', 'Handing it to the AI', 'Waiting for the answer', 'Filling in'];
  let moreOpen = false;
  let host = null, root = null, view = null, closed = false, chosen = false, notes = '';

  function mark() {
    const t = document.createElement('template');
    t.innerHTML = '<svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><rect width="20" height="20" rx="5" fill="#171717"/><rect x="4" y="10" width="12" height="5" rx="1" fill="#ffec80"/><rect x="4" y="5" width="8" height="2" rx="1" fill="#fff"/></svg>';
    return t.content.firstChild;
  }

  function mount() {
    if (host?.isConnected) return;
    host = h('div', { id: 'csa-panel', 'data-cqs': '1' });
    root = host.attachShadow({ mode: 'open' });
    root.append(h('link', { rel: 'stylesheet', href: chrome.runtime.getURL('ui.css') }), h('section', { class: 'panel ui', 'aria-label': 'Study Assistant' }));
    document.body.append(host);
  }

  /**
   * view: { state, heading, detail, step, choice, notes, sheet: [{ n, done, go }], lines: [], actions: [{ id, label, main, run }] }
   * The course view adds { small, pill, progress: { done, all }, items: [{ title, kind, text, late, left, url }], more: { label, actions } }.
   * A null view removes the panel.
   */
  function show(next) {
    view = next;
    if (!view) { host?.remove(); return; }
    if (!chosen) closed = !!view.small; // until the person opens or closes it themselves
    mount();
    const box = root.querySelector('.panel');
    host.dataset.state = view.state;
    box.classList.toggle('closed', closed);
    if (closed) {
      box.replaceChildren(h('button', { type: 'button', class: 'brand', 'aria-expanded': 'false', onclick: () => toggle(false) }, mark(), view.pill || view.heading));
      return;
    }
    const choice = view.choice && h('div', { class: 'stack' });
    const moreChoice = view.more && h('div', { class: 'stack' });
    box.replaceChildren(
      h('header', {}, h('div', { class: 'brand' }, mark(), 'Study Assistant'),
        h('button', { type: 'button', class: 'icon', 'aria-label': 'Make the panel small', onclick: () => toggle(true) }, '–')),
      h('div', { class: 'stack' },
        h('div', { class: 'tight', role: 'status' }, h('h2', { id: 'heading' }, view.heading), view.detail && h('p', { id: 'detail' }, view.detail)),
        view.progress && h('div', { class: 'progress' },
          h('div', { class: 'bar', 'aria-hidden': 'true' }, Array.from({ length: view.progress.all }, (_, i) => h('span', { class: i < view.progress.done ? 'done' : '' }))),
          h('p', { class: 'small' }, `${view.progress.done} of ${view.progress.all} done`)),
        view.items?.length > 0 && h('ul', { class: 'items' }, view.items.map(i => h('li', {}, h('a', { href: i.url },
          h('span', { class: 'what' }, h('strong', {}, i.title), h('span', {}, i.kind), h('span', { class: i.late ? 'late' : '' }, i.text)),
          i.left && h('span', { class: 'left' }, i.left))))),
        view.step !== undefined && h('ol', { class: 'steps' }, STEPS.map((s, i) => h('li', { class: i < view.step ? 'past' : i === view.step ? 'now' : '' }, s))),
        view.sheet && h('div', { class: 'sheet' }, view.sheet.map(s =>
          h('button', { type: 'button', class: s.done ? 'done' : 'open', 'aria-label': `Go to ${s.n}, ${s.done ? 'filled in' : 'needs you'}`, onclick: s.go }, String(s.n)))),
        (view.lines || []).map(l => h('p', { class: 'small' }, l)),
        choice,
        view.notes && h('label', { class: 'tight' }, h('span', {}, 'Your notes (optional)'),
          h('textarea', { id: 'notes', placeholder: 'Your ideas, results, or text from a file', oninput: e => { notes = e.target.value; } }, notes)),
        view.actions?.length > 0 && h('div', { class: 'actions' }, view.actions.map(a =>
          h('button', { type: 'button', id: a.id, class: a.main ? 'main' : '', onclick: a.run }, a.label))),
        view.more && h('details', { open: moreOpen, ontoggle: e => { moreOpen = e.target.open; } }, h('summary', {}, view.more.label),
          h('div', { class: 'stack' }, moreChoice, h('div', { class: 'actions' }, view.more.actions.map(a =>
            h('button', { type: 'button', id: a.id, onclick: a.run }, a.label)))))));
    if (choice) QuizSettings.controls(choice, false);
    if (moreChoice) QuizSettings.controls(moreChoice, false);
  }

  function toggle(value) {
    closed = value;
    chosen = true;
    show(view);
    root.querySelector('button').focus();
  }

  globalThis.QuizPanel = { show, open: () => { closed = false; chosen = true; }, notes: () => notes.trim(), clearNotes: () => { notes = ''; } };
})();
