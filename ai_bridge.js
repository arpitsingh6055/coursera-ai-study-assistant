// ai_bridge.js — runs on ChatGPT, Claude and Gemini. Acts only in a tab the extension opened for a task: types the
// questions, checks they are all there, sends once, and returns the answer to that message.
(() => {
  'use strict';

  const HOST = location.hostname;
  const SERVICE =
    HOST === 'chatgpt.com' || HOST.endsWith('.chatgpt.com')
      ? 'chatgpt'
      : HOST === 'claude.ai' || HOST.endsWith('.claude.ai')
        ? 'claude'
        : HOST === 'gemini.google.com' || HOST.endsWith('.gemini.google.com')
          ? 'gemini'
          : null;

  if (!SERVICE || window.top !== window) return;
  if (globalThis.__quizAiBridgeV1) return;
  globalThis.__quizAiBridgeV1 = true;

  const MARKER_PREFIX = '[QUIZ_TASK:';
  const MARKER_KEY = 'QUIZ_TASK';
  const MARKER_RE = /\[QUIZ_TASK:([^\]]+)\]/;
  const COMPOSER_STABLE_MS = 1200;
  const READY_TIMEOUT_MS = 40000;
  const VERIFY_TIMEOUT_MS = 8000;
  const VERIFY_SETTLE_MS = 600;
  const ATTACH_TIMEOUT_MS = 30000;
  const SEND_BUTTON_TIMEOUT_MS = 60000;
  const SEND_FALLBACK_WAIT_MS = 4000;
  const USER_TURN_TIMEOUT_MS = 60000;
  const REPLY_TIMEOUT_MS = 300000;
  const MISSING_TURN_TIMEOUT_MS = 20000;

  const RATE_LIMIT_BANNER_RE =
    /\b(?:you['’]?ve reached (?:your|our|the)(?:\s+[\w-]+){0,4}\s+limit|our systems have detected unusual activity|too many requests|http\s*429|rate limit(?: has been)? reached|usage cap reached|message cap reached|out of (?:free )?messages)\b|\busage limit\b.*\b(?:try again|later|upgrade|reset)\b/i;
  const NOT_SEND_RE = /dictate|voice|attach|add files|model|mode|stop|microphone|photo|search|think/i;
  const NOT_STOP_RE = /read|aloud|speech|voice|dictat/i;
  const REMOVE_LABEL_RE = /remove|delete/i;

  const CHATGPT_THINKING_MENU = [
    'button[aria-label*="Thinking" i]',
    'button[aria-label*="Reasoning" i]',
    '[role="button"][title*="Thinking" i]',
    '[role="button"][title*="Reasoning" i]',
  ];
  const CHATGPT_THINKING_MEDIUM = [
    '[role="menuitem"][aria-label*="Medium" i]',
    '[role="option"][aria-label*="Medium" i]',
    'button[aria-label*="Medium" i]',
  ];
  const GEMINI_MODE = '[data-test-id="bard-mode-menu-button"], button[aria-label*="mode picker" i]';
  const CLAUDE_MODEL = '[data-testid="model-selector-dropdown"]';

  function sendMsg(message) {
    try {
      const runtime = globalThis.chrome && globalThis.chrome.runtime;
      if (!runtime || typeof runtime.sendMessage !== 'function') {
        return Promise.reject(new Error('Extension context invalidated.'));
      }
      return Promise.resolve(runtime.sendMessage(message));
    } catch (e) {
      return Promise.reject(e instanceof Error ? e : new Error(String(e)));
    }
  }

  function visible(e) {
    if (!e || e.nodeType !== 1) return false;
    const s = getComputedStyle(e);
    if (s.display === 'none' || s.visibility === 'hidden') return false;
    if (e.getClientRects().length > 0) return true;
    return s.display === 'contents' && [...e.children].some(visible);
  }

  function find(variants, root = document) {
    for (const q of variants) {
      const e = [...root.querySelectorAll(q)].find(visible);
      if (e) return e;
    }
    return null;
  }

  const text = e => (e && (e.innerText || e.textContent)) || '';
  const label = e => `${e.getAttribute('aria-label') || ''} ${e.innerText || e.textContent || ''}`.trim();
  const nodes = selector => [...document.querySelectorAll(selector)].filter(visible);
  const menuItems = () => nodes('[role="menuitem"],[role="menuitemradio"],[role="option"]');
  const escapeMenu = () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
  };

  async function sleep(ms) {
    for (let left = ms; left > 0; left -= 250) {
      await new Promise(r => setTimeout(r, Math.min(left, 250)));
    }
  }

  // Single MutationObserver with a 250 ms fallback timer keeps background tabs responsive.
  async function wait(read, timeout = 20000) {
    const end = Date.now() + timeout;
    const root = document.documentElement || document.body;
    let wake = null;
    const observer =
      typeof MutationObserver === 'function' && root
        ? new MutationObserver(() => {
            if (read()) {
              if (wake) wake();
            }
          })
        : null;
    if (observer) observer.observe(root, { childList: true, subtree: true });
    try {
      while (Date.now() < end) {
        const value = read();
        if (value) return value;
        const remaining = Math.max(20, end - Date.now());
        await new Promise(resolve => {
          let settled = false;
          const done = () => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            wake = null;
            resolve();
          };
          wake = done;
          const timer = setTimeout(done, Math.min(250, remaining));
        });
      }
    } finally {
      if (observer) observer.disconnect();
    }
    throw new Error('Critical selector/state did not become ready');
  }

  const canon = s =>
    String(s || '')
      .replace(/[\u200b-\u200d\u2060\ufeff]/g, '')
      .replace(/\u00a0/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  // Chat boxes may turn list dashes, asterisks and backticks into formatting. Every other symbol changes a question.
  const core = s => String(s || '').replace(/^\s*[-•]\s+/gm, '').replace(/[\s*`\u200b-\u200d\u2060\ufeff]+/g, '');

  function sameText(actual, expected) {
    if (canon(actual) === canon(expected)) return true;
    const a = core(actual);
    const b = core(expected);
    return b.length > 0 && a === b;
  }

  function describeMismatch(actual, expected) {
    const a = canon(actual);
    const b = canon(expected);
    let i = 0;
    while (i < a.length && i < b.length && a[i] === b[i]) i++;
    return `expected ${b.length} chars, editor holds ${a.length}, first difference at character ${i}`;
  }

  const readEditor = e => (e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement ? e.value : e.innerText || '');

  function selectAll(editor) {
    const doc = editor.ownerDocument;
    const range = doc.createRange();
    range.selectNodeContents(editor);
    const root = editor.getRootNode();
    const selection = (root.getSelection && root.getSelection()) || (doc.defaultView && doc.defaultView.getSelection()) || getSelection();
    if (selection) {
      selection.removeAllRanges();
      selection.addRange(range);
    }
  }

  function pasteText(editor, value) {
    const win = editor.ownerDocument.defaultView || window;
    const DT = win.DataTransfer;
    const CE = win.ClipboardEvent;
    if (typeof DT !== 'function' || typeof CE !== 'function') return false;
    try {
      const data = new DT();
      data.setData('text/plain', value);
      return !editor.dispatchEvent(new CE('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    } catch {
      return false;
    }
  }

  function insert(editor, value) {
    if (!document.hidden) editor.focus({ preventScroll: true });
    if (editor instanceof HTMLInputElement || editor instanceof HTMLTextAreaElement) {
      const proto = editor instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value');
      if (setter && setter.set) setter.set.call(editor, value);
      editor.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }));
      return;
    }
    const doc = editor.ownerDocument;
    const win = doc.defaultView || window;
    const ok = () => sameText(readEditor(editor), value);
    // 1) execCommand keeps framework editors (ProseMirror, Quill) in sync.
    selectAll(editor);
    if (typeof doc.execCommand === 'function') doc.execCommand('insertText', false, value);
    // 2) Synthetic plain-text paste for editors that intercept paste natively.
    if (!ok()) {
      selectAll(editor);
      pasteText(editor, value);
    }
    // 3) Last resort for simple contenteditables.
    if (!ok()) {
      editor.replaceChildren(
        ...value
          .split('\n')
          .flatMap((line, i) => (i ? [doc.createElement('br'), doc.createTextNode(line)] : [doc.createTextNode(line)])),
      );
      const IE = win.InputEvent || InputEvent;
      editor.dispatchEvent(new IE('input', { bubbles: true, inputType: 'insertText', data: value }));
    }
  }

  function clearComposer(editor) {
    if (!document.hidden) editor.focus({ preventScroll: true });
    if (editor instanceof HTMLTextAreaElement || editor instanceof HTMLInputElement) {
      insert(editor, '');
      return;
    }
    const range = document.createRange();
    range.selectNodeContents(editor);
    const selection = getSelection();
    if (selection) {
      selection.removeAllRanges();
      selection.addRange(range);
    }
    document.execCommand('delete');
    if (readEditor(editor).trim()) {
      editor.replaceChildren();
      editor.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
    }
  }

  const DRIVERS = {
    chatgpt: {
      service: 'chatgpt',
      name: 'ChatGPT',
      allowSignedOut: true,
      composer: [
        '#prompt-textarea[contenteditable="true"]',
        '.ProseMirror[contenteditable="true"]',
        'textarea#prompt-textarea',
        'textarea[name="prompt"]',
        '[aria-label="Chat with ChatGPT"]',
      ],
      area: editor => (editor && editor.closest('form')) || document.querySelector('form[data-chatgpt-composer]'),
      userTurn: '[data-message-author-role="user"], [data-turn="user"], [data-user-message-bubble]',
      assistantTurn: '[data-message-author-role="assistant"], [data-turn="assistant"], [data-response-body]',
      turnWrapper: '[data-message-author-role], [data-turn], [data-user-message-bubble], article',
      outside: 'form, nav, aside, header, [contenteditable="true"]',
      replyBlocks: ['[data-dil-response]', '.markdown, [data-message-content]'],
      saidPrefix: /^ChatGPT said:\s*/i,
      send: [
        'button[data-testid="send-button"]',
        'button[aria-label="Send prompt"]',
        'button[aria-label="Send message"]',
        'button[aria-label="Send"]',
        'form[data-chatgpt-composer] button[type="submit"]',
      ],
      stop: ['button[data-testid="stop-button"]', 'button[data-testid*="stop" i]', 'button[aria-label*="stop" i]'],
      streaming: reply =>
        !!reply.closest('[data-talvt-turn-state]:not([data-talvt-turn-state="complete"])') ||
        !!reply.querySelector('[data-talvt-turn-state]:not([data-talvt-turn-state="complete"]), [aria-busy="true"], .result-streaming') ||
        reply.getAttribute('aria-busy') === 'true',
      login: ['form[data-logged-out]', 'button[data-testid="login-button"]', 'a[href="/auth/login"]'],
      challenge: ['iframe[src*="challenges.cloudflare.com"]', '#challenge-running', '#challenge-stage'],
      blockedPath: /\/auth\/|\/login|\/challenge/,
      extraFileInputSelector: null,
      async thinking(want, report) {
        const toggle = () =>
          nodes('main button, form button').find(
            b => /^think(ing)?$/i.test((b.innerText || b.getAttribute('aria-label') || '').trim()) && b.hasAttribute('aria-pressed'),
          );
        const t = toggle();
        if (t) {
          if ((t.getAttribute('aria-pressed') === 'true') !== want) {
            t.click();
            await sleep(600);
          }
          const next = toggle();
          if (want) report(next && next.getAttribute('aria-pressed') === 'true' ? 'verified' : 'unverified');
          return;
        }
        if (!want) return;
        const menu = find(CHATGPT_THINKING_MENU);
        if (menu) {
          menu.click();
          await sleep(500);
          const medium = find(CHATGPT_THINKING_MEDIUM) || menuItems().find(e => /\bmedium\b/i.test(e.textContent || ''));
          if (medium) {
            medium.click();
            await sleep(400);
            report('verified');
            return;
          }
          escapeMenu();
        }
        report('skipped');
      },
    },
    gemini: {
      service: 'gemini',
      name: 'Gemini',
      allowSignedOut: true,
      // Quill keeps a second hidden .ql-clipboard contenteditable; exclude it.
      composer: [
        'rich-textarea .ql-editor[contenteditable="true"]',
        'div.ql-editor[role="textbox"][contenteditable="true"]',
        '[contenteditable="true"][aria-label*="prompt for Gemini" i]',
      ],
      area: editor =>
        (editor && editor.closest('input-area-v2, .input-area-container, fieldset, form')) ||
        document.querySelector('input-area-v2, .input-area-container'),
      userTurn: 'user-query, .user-query-container',
      assistantTurn: 'model-response',
      turnWrapper: 'user-query, .user-query-container, model-response, .conversation-container',
      outside:
        'form, nav, aside, header, [contenteditable="true"], rich-textarea, input-area-v2, bard-sidenav, side-navigation-v2, mat-sidenav, conversations-list, [role="navigation"]',
      replyBlocks: ['message-content .markdown', 'message-content', '.model-response-text'],
      saidPrefix: /^(Gemini said:?|Show thinking)\s*/i,
      send: ['button[aria-label="Send message"]', 'button.send-button', 'button[data-test-id="send-button"]', 'button[aria-label^="Send" i]'],
      stop: ['button[aria-label="Stop response"]', 'button[aria-label*="Stop" i]', 'button.stop'],
      streaming: reply =>
        reply.getAttribute('aria-busy') === 'true' ||
        !!reply.querySelector('[aria-busy="true"], .processing-state, .loading-content-spinner-container, [data-test-id="loading"]'),
      login: [],
      challenge: ['iframe[src*="recaptcha"]', 'form[action*="sorry" i]'],
      blockedPath: /^\/sorry\b/,
      extraFileInputSelector: 'input[type="file"].hidden-file-input',
      async thinking(want, report) {
        const picker = () => find([GEMINI_MODE]);
        const isAuto = () => /currently auto\b|^\s*auto\b/i.test(label(picker() || document.body));
        const p = picker();
        if (!p) {
          if (want) report('skipped');
          return;
        }
        if (!isAuto()) {
          p.click();
          await sleep(700);
          const auto = menuItems().find(e => /^\s*auto\b/i.test(e.textContent || ''));
          if (auto) {
            auto.click();
            await sleep(600);
          } else {
            escapeMenu();
          }
        }
        if (want) report(isAuto() ? 'verified' : 'unverified');
      },
    },
    claude: {
      service: 'claude',
      name: 'Claude',
      allowSignedOut: false,
      composer: [
        '[data-testid="chat-input"][contenteditable="true"]',
        'div.ProseMirror[contenteditable="true"][role="textbox"]',
        '[contenteditable="true"][aria-label*="prompt to Claude" i]',
      ],
      area: editor => (editor && editor.closest('fieldset, form')) || document.querySelector('fieldset'),
      userTurn: '[data-testid="user-message"]',
      assistantTurn: '[data-testid="assistant-message"]',
      turnWrapper: '[data-testid="user-message"], [data-testid="transcript-row"]',
      outside: 'form, fieldset, nav, aside, header, [contenteditable="true"], [data-testid="chat-header"]',
      replyBlocks: [
        '[data-reply-words] .standard-markdown',
        '[data-reply-words] [data-cds="Prose"]',
        '[data-reply-words]',
        '.font-claude-response',
      ],
      saidPrefix: /^Claude responded:\s*/i,
      send: ['button[data-testid="chat-input-send"]', 'button[aria-label="Send message"]', 'button[aria-label^="Send" i]'],
      stop: ['button[data-testid="stop-button"]', 'button[aria-label="Stop response"]', 'button[aria-label*="Stop" i]'],
      streaming: reply => {
        const host = reply.closest('[data-is-streaming]') || reply;
        const status = reply.querySelector('[data-testid="TurnStatus"]');
        return (
          host.getAttribute('data-is-streaming') === 'true' ||
          !!reply.querySelector('[data-is-streaming="true"]') ||
          (!!status && status.getAttribute('data-state') === 'running')
        );
      },
      login: ['a[href="/login"]', 'button[data-testid="login-button"]'],
      challenge: ['iframe[src*="challenges.cloudflare.com"]', '#challenge-running', '#challenge-stage'],
      blockedPath: /^\/(login|signup|magic-link)\b/,
      extraFileInputSelector: 'input[data-testid="file-upload"]',
      async thinking(want, report) {
        if (!want) return;
        const picker = find([CLAUDE_MODEL]);
        if (!picker) {
          report('skipped');
          return;
        }
        if (!/\blow\b/i.test(label(picker))) {
          report('verified');
          return;
        }
        picker.click();
        await sleep(700);
        const effort = menuItems().find(e => /^\s*effort\b/i.test(e.textContent || ''));
        if (effort) {
          for (const type of ['pointerenter', 'pointermove', 'mouseenter', 'mousemove']) {
            const Ctor = type.startsWith('pointer') ? PointerEvent : MouseEvent;
            effort.dispatchEvent(new Ctor(type, { bubbles: true }));
          }
          effort.click();
          await sleep(700);
        }
        const medium = menuItems().find(e => /^\s*medium\b/i.test(e.textContent || ''));
        if (!medium) {
          escapeMenu();
          escapeMenu();
          report('skipped');
          return;
        }
        medium.click();
        await sleep(600);
        escapeMenu();
        report(/\bmedium\b/i.test(label(find([CLAUDE_MODEL]) || document.body)) ? 'verified' : 'unverified');
      },
    },
  };

  const site = DRIVERS[SERVICE];
  const composer = () => find(site.composer);
  const area = () => site.area(composer());
  const marker = id => `${MARKER_PREFIX}${id}]`;
  const idOf = user => {
    const m = MARKER_RE.exec(text(user));
    return m ? m[1] : '';
  };
  const userTurns = () => nodes(site.userTurn);
  const assistantTurns = () => nodes(site.assistantTurn);
  const outsideConversation = e => !!e.closest(site.outside);

  let lastComposer = null;
  let composerSince = 0;
  function chatReady() {
    const input = composer();
    if (input !== lastComposer || document.readyState !== 'complete') {
      lastComposer = input;
      composerSince = Date.now();
      return false;
    }
    return (
      !!input &&
      input.isConnected &&
      visible(input) &&
      !input.hasAttribute('disabled') &&
      input.getAttribute('aria-disabled') !== 'true' &&
      Date.now() - composerSince >= COMPOSER_STABLE_MS
    );
  }

  function markerElement(id) {
    const needle = marker(id);
    if (!document.body) return null;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!n.nodeValue || !n.nodeValue.includes(MARKER_KEY)) continue;
      // Marker may be split across sibling spans; climb until the ancestor holds all of it.
      let el = n.parentElement;
      for (let depth = 0; el && depth < 5 && !(el.textContent || '').includes(needle); depth++) {
        el = el.parentElement;
      }
      if (el && (el.textContent || '').includes(needle) && !outsideConversation(el) && visible(el)) return el;
    }
    return null;
  }

  function turnFor(id) {
    const byAttribute = userTurns().find(e => text(e).includes(marker(id)));
    if (byAttribute) return byAttribute;
    const el = markerElement(id);
    return el ? el.closest(site.turnWrapper) || el : null;
  }

  function relevantAssistant(user) {
    const byAttribute = assistantTurns().find(
      a => !!(user.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING) && !a.contains(user),
    );
    if (byAttribute) return byAttribute;
    const ourMarker = marker(idOf(user));
    for (let el = user, depth = 0; el && el !== document.body && depth < 8; el = el.parentElement, depth++) {
      for (let sib = el.nextElementSibling; sib; sib = sib.nextElementSibling) {
        if (sib.matches('form, fieldset') || sib.querySelector('form, fieldset, [contenteditable="true"]')) return null;
        if (visible(sib) && text(sib).includes('{') && !text(sib).includes(ourMarker)) return sib;
      }
    }
    return null;
  }

  function replyValue(node) {
    let blocks = [];
    for (const q of site.replyBlocks) {
      blocks = [...node.querySelectorAll(q)].filter(b => !(b.parentElement && b.parentElement.closest(q)));
      if (blocks.some(b => text(b).trim())) break;
    }
    const joined = blocks
      .map(b => text(b).trim())
      .filter(Boolean)
      .join('\n');
    return (joined || text(node)).replace(site.saidPrefix, '').trim();
  }

  function replyByPosition(user, prompt) {
    const tail = prompt.replace(/\s+/g, '').slice(-60);
    if (tail.length < 20) return '';
    const form = area();
    const range = document.createRange();
    range.setStartBefore(user);
    if (form && user.compareDocumentPosition(form) & Node.DOCUMENT_POSITION_FOLLOWING) {
      range.setEndBefore(form);
    } else {
      range.setEndAfter(document.body.lastChild || document.body);
    }
    const all = range.toString();
    const map = [];
    let packed = '';
    for (let i = 0; i < all.length; i++) {
      if (!/\s/.test(all[i])) {
        packed += all[i];
        map.push(i);
      }
    }
    const at = packed.lastIndexOf(tail);
    if (at < 0) return '';
    return all
      .slice(map[at + tail.length - 1] + 1)
      .trim()
      .replace(site.saidPrefix, '')
      .trim();
  }

  function completeJson(value) {
    const from = value.indexOf('{');
    const to = value.lastIndexOf('}');
    if (from < 0 || to <= from) return false;
    try {
      JSON.parse(value.slice(from, to + 1));
      return true;
    } catch {
      return false;
    }
  }

  function detectRateLimitBanner() {
    const errorSelectors =
      '[role="alert"], [data-testid*="error"], .text-token-text-error, [class*="toast"], [class*="error"], [class*="banner"], [class*="callout"]';
    for (const el of nodes(errorSelectors)) {
      if (el.closest(`nav, aside, ${site.userTurn}`)) continue;
      if (RATE_LIMIT_BANNER_RE.test(text(el))) return `${site.name} reports a usage limit. No retry was sent.`;
    }
    const activeComposer = composer();
    const composerBlocked =
      !activeComposer || activeComposer.getAttribute('aria-disabled') === 'true' || activeComposer.hasAttribute('disabled');
    if (composerBlocked) {
      for (const el of nodes('main [role="status"], main p, main span, form p, form span')) {
        if (el.closest(`nav, aside, ${site.userTurn}`)) continue;
        if (el.closest(site.assistantTurn)) continue;
        if (RATE_LIMIT_BANNER_RE.test(text(el))) return `${site.name} reports a usage limit. No retry was sent.`;
      }
    }
    return null;
  }

  function loginBlocks() {
    if (!site.login.length || !find(site.login)) return false;
    // ChatGPT and Gemini work signed out; a visible composer overrides a login button.
    return !(site.allowSignedOut && !!composer());
  }

  function errorPage() {
    if (site.blockedPath.test(location.pathname) || find(site.challenge) || loginBlocks()) {
      return `Sign in to ${site.name} or resolve its challenge in the visible tab.`;
    }
    return detectRateLimitBanner();
  }

  function stopButton() {
    for (const q of site.stop) {
      const e = [...document.querySelectorAll(q)].find(b => visible(b) && !NOT_STOP_RE.test(b.getAttribute('aria-label') || ''));
      if (e) return e;
    }
    const form = area();
    if (!form) return null;
    return (
      [...form.querySelectorAll('button')].filter(visible).find(b => {
        const lbl = b.getAttribute('aria-label') || '';
        return /\b(stop|cancel|interrupt)\b/i.test(lbl) && !NOT_STOP_RE.test(lbl);
      }) || null
    );
  }

  function sendButton() {
    const direct = find(site.send);
    if (direct) return direct;
    const form = area();
    if (!form) return null;
    const buttons = [...form.querySelectorAll('button')].filter(visible);
    return (
      buttons.find(b => /^\s*send\b/i.test(b.getAttribute('aria-label') || '')) ||
      buttons.find(b => b.getAttribute('type') === 'submit' && !NOT_SEND_RE.test(b.getAttribute('aria-label') || '')) ||
      null
    );
  }

  const isReplyStreaming = reply => !!reply && site.streaming(reply);
  const diagnose = id =>
    `marker on page: ${text(document.body).includes(marker(id)) ? 'yes' : 'no'}; user turns found by attribute: ${userTurns().length}; assistant turns found by attribute: ${assistantTurns().length}`;

  function fileFromDataUrl(item, index) {
    const dataUrl = item && typeof item.dataUrl === 'string' ? item.dataUrl : '';
    const m = /^data:([^;,]+);base64,(.+)$/s.exec(dataUrl);
    if (!m) throw new Error(`File ${index + 1} could not be read. Nothing was sent.`);
    const mime = m[1];
    const bin = atob(m[2]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const name = item && item.name ? String(item.name) : `image-${index + 1}.png`;
    return new File([bytes], name, { type: mime });
  }

  function imageFileInput(form, audio) {
    const candidates = [...form.querySelectorAll('input[type="file"]')];
    if (site.extraFileInputSelector) {
      for (const el of document.querySelectorAll(site.extraFileInputSelector)) {
        if (!candidates.includes(el)) candidates.push(el);
      }
    }
    return (
      candidates.find(input => {
        const accept = (input.accept || '').toLowerCase();
        if (audio) return !accept.trim() || accept.includes('audio/') || accept.includes('.mp3') || accept.includes('*/*');
        return !accept.trim() || accept.includes('image/') || accept.includes('.png') || accept.includes('*/*');
      }) || null
    );
  }

  function attachmentCount(form) {
    const imgs = [...form.querySelectorAll('img')].filter(visible).length;
    const removes = [...form.querySelectorAll('[aria-label]')].filter(
      el => visible(el) && REMOVE_LABEL_RE.test(el.getAttribute('aria-label') || ''),
    ).length;
    return Math.max(imgs, removes);
  }

  async function attachImages(images) {
    const editor = composer();
    const form = area();
    if (!editor || !form) {
      throw new Error(`${site.name} message box was not found, so the images could not be attached. Nothing was sent.`);
    }
    const files = images.map((item, i) => fileFromDataUrl(item, i));
    const before = attachmentCount(form);
    const win = editor.ownerDocument.defaultView || window;
    const DT = win.DataTransfer;
    const CE = win.ClipboardEvent;
    if (typeof DT !== 'function') {
      throw new Error(`${site.name} does not support DataTransfer here, so the images could not be attached. Nothing was sent.`);
    }
    const input = imageFileInput(form, files.some(f => f.type.startsWith('audio/')));
    const dt = new DT();
    for (const f of files) dt.items.add(f);
    if (input) {
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    } else if (typeof CE === 'function') {
      editor.dispatchEvent(new CE('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    } else {
      throw new Error(`${site.name} has no image input or paste support, so the images could not be attached. Nothing was sent.`);
    }
    try {
      await wait(() => {
        const currentForm = area() || form;
        return attachmentCount(currentForm) >= before + files.length;
      }, ATTACH_TIMEOUT_MS);
    } catch {
      const currentForm = area() || form;
      const grown = Math.max(0, attachmentCount(currentForm) - before);
      throw new Error(`${site.name} images could not be attached (${grown}/${files.length} appeared). Nothing was sent.`);
    }
  }

  function startupBlockReason() {
    if (site.blockedPath.test(location.pathname)) {
      return `Sign in to ${site.name} or resolve its check in the visible tab.`;
    }
    if (!site.allowSignedOut && site.login.length && find(site.login)) {
      return `${site.name} requires signing in before a prompt can be sent.`;
    }
    return null;
  }

  async function waitForReadyOrBlocked() {
    const immediate = startupBlockReason();
    if (immediate) return { blocked: immediate };
    try {
      return await wait(() => {
        const blocked = startupBlockReason();
        if (blocked) return { blocked };
        if (chatReady()) return { ready: true };
        return null;
      }, READY_TIMEOUT_MS);
    } catch {
      // Reported only now, because these checks often pass on their own.
      if (find(site.challenge)) return { blocked: `${site.name} is showing a security check. Complete it in that tab, then try again.` };
      if (site.login.length && find(site.login)) {
        return { blocked: `${site.name} requires signing in before a prompt can be sent.` };
      }
      const rateLimit = detectRateLimitBanner();
      if (rateLimit) return { blocked: rateLimit };
      return { blocked: `${site.name} did not show a usable message box within 40 seconds.` };
    }
  }

  async function runTask(task) {
    const taskId = String(task.taskId);
    const prompt = String(task.prompt || '');
    const images = Array.isArray(task.images) ? task.images : [];
    const full = `${marker(taskId)}\n${prompt}`;
    let clicked = false;
    let thinkingState = 'skipped';
    let resultSent = false;

    const reportProgress = stage => sendMsg({ type: 'BRIDGE_PROGRESS', taskId, stage }).catch(() => undefined);
    const sendResult = payload => {
      if (resultSent) return Promise.resolve();
      resultSent = true;
      return sendMsg(payload).catch(() => undefined);
    };

    try {
      await reportProgress('preparing');
      const err = errorPage();
      if (err) throw new Error(err);

      if (userTurns().length || assistantTurns().length) {
        throw new Error(`This ${site.name} conversation is not empty. Open a fresh chat; nothing was sent.`);
      }

      const editor = composer();
      if (!editor) throw new Error(`${site.name} message box disappeared. Nothing was sent.`);
      const leftover = readEditor(editor).trim();
      if (leftover) {
        if (!leftover.includes(MARKER_PREFIX)) {
          throw new Error(`${site.name} has unsent text in its message box that this extension did not write. Nothing was sent.`);
        }
        clearComposer(editor);
        await sleep(400);
        if (readEditor(composer() || editor).trim()) {
          throw new Error(`An earlier unsent prompt could not be cleared from ${site.name}. Nothing was sent.`);
        }
      }

      if (task.thinking === true && typeof site.thinking === 'function') {
        try {
          await site.thinking(true, state => {
            thinkingState = state;
          });
        } catch {
          thinkingState = 'unverified';
        }
      }

      if (images.length > 0) {
        await attachImages(images);
        // ChatGPT may answer an upload with a notice, such as "File added to chat only", which covers the message box.
        await sleep(800);
        for (const b of nodes('[role="dialog"] button')) if (/^close( dialog)?$/i.test(b.getAttribute('aria-label') || '')) b.click();
        await sleep(300);
        await reportProgress('images_attached');
      }

      const activeForInsert = composer() || editor;
      insert(activeForInsert, full);

      const verify = () => {
        const active = composer();
        return active && active.isConnected && sameText(readEditor(active), full) ? active : null;
      };
      await wait(verify, VERIFY_TIMEOUT_MS).catch(() => {
        const active = composer();
        const detail = active ? describeMismatch(readEditor(active), full) : 'composer not found';
        throw new Error(`${site.name}’s message box did not keep the complete questions. They were NOT sent. (${detail})`);
      });
      await sleep(VERIFY_SETTLE_MS);
      if (!verify()) {
        throw new Error(`${site.name}’s message box did not keep the complete questions. They were NOT sent. (text changed after insertion)`);
      }
      await reportProgress('prompt_verified');

      const sendEl = await wait(() => {
        if (turnFor(taskId)) return { previousSend: true };
        if (!verify()) return null;
        const b = sendButton();
        return b && !b.hasAttribute('disabled') && b.getAttribute('aria-disabled') !== 'true' ? b : null;
      }, SEND_BUTTON_TIMEOUT_MS).catch(() => {
        const form = area();
        const labels = [...(form ? form.querySelectorAll('button') : [])]
          .filter(visible)
          .map(b => b.getAttribute('aria-label') || text(b).trim())
          .filter(Boolean)
          .slice(0, 8)
          .join(' | ');
        throw new Error(
          `${site.name} Send button was not found or stayed disabled. Visible composer buttons: ${labels || 'none'}. The prompt was NOT sent.`,
        );
      });

      if (sendEl instanceof HTMLElement) {
        if (!verify()) throw new Error('Composer changed immediately before Send. It was NOT sent.');
        clicked = true;
        sendEl.click();
        await reportProgress('sent');
        await wait(() => turnFor(taskId) || !verify(), SEND_FALLBACK_WAIT_MS).catch(() => undefined);
        if (!turnFor(taskId) && verify()) {
          const active = composer();
          if (active) {
            if (!document.hidden) active.focus({ preventScroll: true });
            for (const type of ['keydown', 'keypress', 'keyup']) {
              active.dispatchEvent(
                new KeyboardEvent(type, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }),
              );
            }
            const form = active.closest('form');
            await sleep(1500);
            if (!turnFor(taskId) && verify() && form && typeof form.requestSubmit === 'function') {
              form.requestSubmit();
            }
          }
        }
      } else {
        await reportProgress('sent');
      }

      await wait(() => turnFor(taskId), USER_TURN_TIMEOUT_MS).catch(() => {
        throw new Error(`Send result cannot be verified (${diagnose(taskId)}).`);
      });

      let last = '';
      let changed = Date.now();
      const began = Date.now();
      let missingSince = 0;
      let answeringReported = false;
      while (Date.now() - began < REPLY_TIMEOUT_MS) {
        const loopErr = errorPage();
        if (loopErr) throw new Error(loopErr);
        const currentUser = turnFor(taskId);
        // Sites briefly unmount the turn when switching from new-chat URL to conversation URL.
        if (!currentUser) {
          missingSince = missingSince || Date.now();
          if (Date.now() - missingSince > MISSING_TURN_TIMEOUT_MS) {
            throw new Error('The verified user turn disappeared; conversation may have changed.');
          }
          await sleep(500);
          continue;
        }
        missingSince = 0;
        const reply = relevantAssistant(currentUser);
        const nowText = (reply ? replyValue(reply) : '') || replyByPosition(currentUser, prompt);
        if (nowText !== last) {
          last = nowText;
          changed = Date.now();
          if (last && !answeringReported) {
            answeringReported = true;
            await reportProgress('answering');
          }
        }
        const still = Date.now() - changed;
        const jsonDone = completeJson(last);
        const looksLikeIncompleteJson = last.includes('{') && !jsonDone;
        const streaming = isReplyStreaming(reply);
        const stopping = !!stopButton();
        const generating = stopping || streaming;
        if (
          last &&
          (reply ? reply.isConnected : true) &&
          ((jsonDone && !streaming && still >= 1500) ||
            // In a background tab Gemini can leave its "still writing" flag on after the answer is complete.
            (jsonDone && !stopping && still >= 6000) ||
            (!generating && !looksLikeIncompleteJson && still >= 2500) ||
            (!generating && looksLikeIncompleteJson && still >= 15000))
        ) {
          await sendResult({ type: 'BRIDGE_RESULT', taskId, text: last, thinking: thinkingState });
          return;
        }
        await sleep(500);
      }
      throw new Error(`${site.name} response did not finish within 5 minutes.`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!clicked) {
        try {
          const box = composer();
          if (box && readEditor(box).includes(MARKER_PREFIX) && !turnFor(taskId)) clearComposer(box);
        } catch {
          // best effort
        }
      }
      await sendResult({ type: 'BRIDGE_RESULT', taskId, error: message.slice(0, 1000), sent: clicked, thinking: thinkingState });
    }
  }

  async function main() {
    const status = await waitForReadyOrBlocked();
    if (status && status.blocked) {
      await sendMsg({ type: 'BRIDGE_BLOCKED', reason: status.blocked }).catch(() => undefined);
      return;
    }
    let response;
    try {
      response = await sendMsg({ type: 'BRIDGE_READY' });
    } catch {
      return;
    }
    if (!response || !response.task) return;
    await runTask(response.task);
  }

  void main();
})();
