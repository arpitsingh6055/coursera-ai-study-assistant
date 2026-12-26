// extract.js — finds the questions on a Coursera page and reads them without losing content.
(function () {
  'use strict';

  const BLOCK = new Set(['P', 'DIV', 'LI', 'UL', 'OL', 'PRE', 'TABLE', 'FIGURE', 'FIGCAPTION', 'BLOCKQUOTE', 'SECTION',
    'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'FIELDSET', 'LEGEND']);
  const SKIP = 'script, style, noscript, [data-cqs], .katex-html, .MathJax, .MathJax_Preview, .MathJax_Display, mjx-container > svg, mjx-container > mjx-math, input, textarea, button';
  const MIN_IMAGE = 24; // smaller pictures are icons
  const MEDIA = 'video, audio, iframe, object, embed';

  function texOf(el) {
    if (el.matches('script[type^="math/tex"]')) return el.textContent;
    if (!el.matches('.katex, math, mjx-container')) return null;
    const note = el.querySelector('annotation[encoding="application/x-tex"]');
    return note ? note.textContent : null;
  }

  function pictureSize(el) {
    // A lazy picture further down has no size yet, so its real size is unknown until it is loaded.
    if (el.tagName === 'IMG' && !el.complete && !el.getAttribute('width')) return Infinity;
    const r = el.getBoundingClientRect();
    return Math.max(el.naturalWidth || 0, r.width, el.naturalHeight || 0, r.height);
  }

  /** Monaco draws its lines out of order and places them with `top`. */
  function editorText(el) {
    if (el.querySelector('.view-line')) {
      return [...el.querySelectorAll('.view-line')]
        .sort((a, b) => (parseFloat(a.style.top) || 0) - (parseFloat(b.style.top) || 0))
        .map(l => l.textContent.replace(/\u00a0/g, ' '))
        .join('\n');
    }
    return (el.querySelector('.cm-content, .CodeMirror-code')?.innerText || el.innerText || '').replace(/\u00a0/g, ' ');
  }

  /** Reads a node in order. Pictures become [image N] and are added to `images`. */
  function read(root, images, exclude = () => false) {
    let out = '';
    const newline = () => { if (out && !out.endsWith('\n')) out += '\n'; };
    const picture = el => {
      if (pictureSize(el) < MIN_IMAGE) return;
      images.push(el);
      const alt = (el.getAttribute('alt') || el.getAttribute('aria-label') || '').trim();
      out += `${/(^|\s)$/.test(out) ? '' : ' '}[image ${images.length}${alt ? ': ' + alt : ''}] `;
    };

    (function walk(node, pre) {
      if (node.nodeType === Node.TEXT_NODE) {
        const t = node.nodeValue.replace(/\u00a0/g, ' ');
        if (pre) { out += t; return; }
        const flat = t.replace(/\s+/g, ' ');
        out += /(^|\s)$/.test(out) ? flat.replace(/^ /, '') : flat;
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const excluded = exclude(node);
      if (typeof excluded === 'string') { out += `${/(^|\s)$/.test(out) ? '' : ' '}${excluded} `; return; }
      if (excluded) return;
      const tex = texOf(node);
      if (tex !== null) { out += `$${tex.trim()}$`; return; }
      if (node.matches(SKIP) && !(node.matches('button') && node.querySelector('img'))) return; // Coursera wraps zoomable pictures in a button
      if (getComputedStyle(node).display === 'none' && node.tagName !== 'AUDIO') return; // players with their own buttons hide the audio element
      if (node.matches('.monaco-editor, .view-lines')) { newline(); out += editorText(node); newline(); return; }

      const tag = node.tagName.toUpperCase();
      if (tag === 'BR') { out += '\n'; return; }
      if (tag === 'IMG' || tag === 'CANVAS' || tag === 'SVG') { picture(node); return; }
      if (tag === 'AUDIO' || (tag === 'VIDEO' && pictureSize(node) >= MIN_IMAGE)) {
        images.media = [...(images.media || []), node];
        out += ` [${tag.toLowerCase()} ${images.media.length}] `;
        return;
      }
      if (node.matches(MEDIA)) {
        if (pictureSize(node) >= MIN_IMAGE) {
          images.unseen = (images.unseen || 0) + 1;
          out += ` [${tag === 'IFRAME' ? 'embedded content' : tag.toLowerCase()}, not sent] `;
        }
        return;
      }
      if (tag === 'TABLE') {
        newline();
        for (const row of node.rows) {
          out += [...row.cells].map(c => read(c, images, exclude).replace(/\n+/g, ' ')).join(' | ') + '\n';
        }
        return;
      }
      if (tag === 'SUP' || tag === 'SUB') {
        out += (tag === 'SUP' ? '^(' : '_(');
        node.childNodes.forEach(c => walk(c, pre));
        out += ')';
        return;
      }
      const isPre = pre || tag === 'PRE' || /^pre/.test(getComputedStyle(node).whiteSpace);
      const isBlock = BLOCK.has(tag);
      if (isBlock) newline();
      if (tag === 'LI') out += '- ';
      node.childNodes.forEach(c => walk(c, isPre));
      if (isBlock) newline();
    })(root, false);

    return out.replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').replace(/^\n+|\s+$/g, '');
  }

  /** Drops "1." and the grade line ("1 point"), only where they stand alone. */
  function tidyQuestion(text) {
    return text
      .split('\n')
      .filter(l => !/^\s*(\d+(\.\d+)?\s*points?|question\s+\d+)\s*$/i.test(l))
      .join('\n')
      .replace(/^\s*\d+\.\s+/, '')
      .trim();
  }

  const labelOf = input =>
    input.closest('label') ||
    (input.id && document.querySelector(`label[for="${CSS.escape(input.id)}"]`)) ||
    input.closest('.rc-Option') ||
    input.parentElement;

  // ─── Finding questions ─────────────────────────────────────────────────────
  // Coursera's class names change often, so an answer field is found by what it is, and its question is the largest
  // part of the page that holds this field and no other.
  const IGNORE = 'nav, header, footer, aside, #chat-container, [data-testid="HonorCodeAgreement"], [data-testid="peer-comments-section"], [data-testid="acknowledgment-checkpoint"], .rename-box, [role="search"], [role="banner"], [role="navigation"], [data-cqs]';
  const UPLOAD = '.rc-UppyFileUploader, input[type="file"]';
  const TEXT = 'textarea, input[type="text"], input[type="number"], input[type="url"], input:not([type]), [contenteditable="true"], [contenteditable=""]';
  const SELECT = '.rc-FillableBlank [role="button"][aria-haspopup="listbox"], .cds-select-field-root [role="button"][aria-haspopup="listbox"], select';
  const EDITOR = '.monaco-editor, [class*="CodeMirror"]';
  // Course pages have no <main>. An assignment shows its instructions and its form as tabs inside the course frame,
  // while timed/graded quizzes may open inside a fullscreen modal dialog.
  const main = () =>
    [...document.querySelectorAll('.cds-FullscreenDialog-dialog, [role="dialog"]:not(#chat-container):not([class*="bai-"])')]
      .find(d => d.getClientRects().length && d.querySelector('[data-testid^="part-Submission_"], input, textarea, .monaco-editor')) ||
    [...document.querySelectorAll('[data-testid="course-frame-content"] [role="tabpanel"]')].find(p => p.getClientRects().length && p.innerText.trim()) ||
    document.querySelector('[data-testid="course-frame-content"], main, [role="main"], #main') || document.body;
  const shown = el => el.getClientRects().length > 0;
  const describe = el => `${el.getAttribute('aria-label') || ''} ${el.getAttribute('placeholder') || ''}`.trim();

  function fieldsIn(root) {
    const all = sel => [...root.querySelectorAll(sel)].filter(el => !el.closest(IGNORE));
    const fields = [];
    const groups = new Map();
    for (const input of all('input[type="radio"], input[type="checkbox"]')) {
      let owner = input.type === 'radio' && input.name ? `radio:${input.name}` : input.closest('fieldset, [role="group"], [role="radiogroup"]');
      if (!owner) {
        owner = input.parentElement;
        while (owner !== root && owner.querySelectorAll(`input[type="${input.type}"]`).length < 2) owner = owner.parentElement;
      }
      groups.set(owner, [...(groups.get(owner) || []), input]);
    }
    // A single box to tick is a pledge or a setting, not a question.
    for (const inputs of groups.values()) if (inputs.length > 1) fields.push({ type: inputs[0].type, els: inputs });
    for (const el of all(EDITOR)) {
      const ro = el.getAttribute('aria-readonly') === 'true' || !!el.querySelector('textarea[readonly], [aria-readonly="true"]') || !!el.closest('[aria-readonly="true"]');
      if (shown(el) && !ro && !el.matches('.rename-box') && !el.closest('label') && !el.parentElement.closest(EDITOR)) fields.push({ type: 'code', els: [el] });
    }
    for (const el of all(SELECT)) {
      if (!shown(el) || el.closest(EDITOR) || el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
      fields.push({ type: 'select', els: [el] });
    }
    for (const el of all(TEXT)) {
      if (!shown(el) || el.closest(EDITOR) || el.disabled || el.readOnly || el.parentElement.closest('[contenteditable="true"]')) continue;
      if (el.getAttribute('aria-hidden') === 'true' || el.closest('.cds-select-field-root') || el.closest('.rc-FillableBlank')?.querySelector('[role="button"][aria-haspopup="listbox"], select')) continue;
      if (el.closest(UPLOAD) || /search/i.test(describe(el))) continue;
      const link = el.type === 'url' || /\b(url|link)\b/i.test(describe(el));
      fields.push({ type: link ? 'link' : 'text', els: [el] });
    }
    const uploads = all(UPLOAD).filter(el => !el.parentElement.closest('.rc-UppyFileUploader'));
    const known = uploads.length ? [] : all('button, [role="button"]').filter(b => shown(b) && /^(upload|choose|browse|add|select)( an?| your)? files?$/i.test(b.innerText.trim()));
    for (const el of [...uploads, ...known]) fields.push({ type: 'file', els: [el] });
    return fields.sort((a, b) => (a.els[0].compareDocumentPosition(b.els[0]) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
  }

  function areaOf(field, fields, root) {
    const others = fields.filter(f => f !== field).flatMap(f => f.els);
    let el = field.els[0];
    while (!field.els.every(x => el.contains(x))) el = el.parentElement;
    while (el !== root && el.parentElement && !others.some(o => el.parentElement.contains(o))) el = el.parentElement;
    return el;
  }

  /** Every question on a quiz page, in order: [{ block, type, els }] */
  function findQuestions() {
    const parts = [...document.querySelectorAll('[data-testid^="part-Submission_"]')];
    const outer = parts.filter(p => !parts.some(o => o !== p && o.contains(p)));
    if (outer.length) {
      return outer.flatMap(block => {
        const fields = fieldsIn(block);
        const choice = fields.find(f => f.type === 'radio' || f.type === 'checkbox');
        if (choice) return [{ block, ...choice }];
        if (fields.length > 1) return fields.map(f => ({ block, ...f }));
        return [fields[0] ? { block, ...fields[0] } : { block, type: 'other', els: [] }];
      });
    }
    const root = main();
    const fields = fieldsIn(root);
    return fields.map(f => ({ block: areaOf(f, fields, root), ...f }));
  }

  const NEAR = 'img, figure, table, pre, video, audio, iframe';

  /** Pictures, tables or code placed just above the question, never reaching into another question. */
  function contextAbove(block, blocks) {
    const found = [];
    const free = el => !blocks.some(b => b !== block && (b === el || el.contains(b) || b.contains(el)));
    let at = block;
    for (let level = 0; level < 3 && at.parentElement && at.parentElement !== document.body; level++) {
      let prev = at.previousElementSibling;
      for (let i = 0; i < 3 && prev; i++, prev = prev.previousElementSibling) {
        if (!free(prev) || prev.matches(IGNORE)) return found;
        if (prev.matches(NEAR) || prev.querySelector(NEAR)) found.unshift(prev);
      }
      if (prev || !free(at.parentElement) || at.parentElement.matches('main, [role="main"], #main')) break;
      at = at.parentElement;
    }
    return found;
  }

  function question({ block, type, els }, blocks = [block]) {
    const images = [];
    const choice = type === 'radio' || type === 'checkbox';
    const labels = choice ? els.map(labelOf) : [];
    const targetWrap = type === 'select' && els[0] ? (els[0].closest('.rc-FillableBlank') || els[0].closest('.cds-select-field-root') || els[0]) : null;
    const isSelectBlank = el => el.matches?.('.rc-FillableBlank, .cds-select-field-root, select') && (el.tagName === 'SELECT' || !!el.querySelector('[role="button"][aria-haspopup="listbox"], select'));
    const isAnswerPart = el => labels.includes(el) || (targetWrap && el === targetWrap ? '[____]' : (!choice && isSelectBlank(el) ? '[blank]' : !choice && els.includes(el)));

    const above = contextAbove(block, blocks).map(el => read(el, images)).filter(Boolean);
    const prompt =
      block.querySelector('[data-testid="legend"]') ||
      block.querySelector('[data-testid="question-prompt"], [data-testid="prompt"], [id^="prompt-"] [data-testid="cml-viewer"]') ||
      block;
    const starter = type === 'code' && els[0] ? editorText(els[0]).trim() : '';
    const promptText = tidyQuestion(read(prompt, images, isAnswerPart)) || (els[0] ? describe(els[0]) : '');
    const text = starter && !promptText.includes(starter) ? `${promptText}\nStarter code:\n${starter}`.trim() : promptText;
    // Every choice keeps its place, readable or not, so a letter always means the same input.
    let options = choice ? els.map((input, i) => ({
      letter: String.fromCharCode(65 + i),
      input,
      text: read(labels[i], images, el => el !== labels[i] && labels.includes(el)) || '[empty option]',
    })) : [];
    if (type === 'select' && els[0]?.tagName === 'SELECT') {
      const opts = [...els[0].options].filter(o => !o.disabled && !(o.value === '' && /^\s*(select|choose)\b/i.test(o.textContent)));
      options = opts.map((o, i) => ({
        letter: String.fromCharCode(65 + i),
        input: o,
        value: o.value,
        text: o.textContent.replace(/\s+/g, ' ').trim() || '[empty option]',
      }));
    }
    const q = { block, type, els, text: [...above, text].filter(Boolean).join('\n'), options, images, media: images.media || [], unseen: images.unseen || 0 };
    if (starter) q.starter = starter;
    if (type === 'file') q.file = fileRule(els[0], q.text);
    return q;
  }

  // ─── Assignments ───────────────────────────────────────────────────────────
  // Files that are plain text inside. Anything else (PDF, Word, pictures) the person has to make from a draft.
  const MAKEABLE = ['txt', 'md', 'csv', 'tsv', 'json', 'html', 'css', 'js', 'ts', 'py', 'r', 'java', 'c', 'cpp', 'cs', 'go', 'sql', 'xml', 'yaml', 'yml', 'ipynb', 'tex', 'svg'];
  const NAMED = [[/\bpdf\b/i, 'pdf'], [/\b(word document|docx?)\b/i, 'docx'], [/\b(powerpoint|pptx?|slides)\b/i, 'pptx'], [/\b(excel|xlsx?)\b/i, 'xlsx'],
    [/\b(screen ?shot|photo|png|jpe?g)\b/i, 'png'], [/\b(text file|txt)\b/i, 'txt'], [/\bmarkdown\b/i, 'md'], [/\bcsv\b/i, 'csv'], [/\b(jupyter|ipynb)\b/i, 'ipynb'], [/\bpython (file|script)\b/i, 'py']];

  /** { wanted: extensions asked for, make: extensions a draft may have } */
  function fileRule(el, text) {
    const input = el.matches('input') ? el : el.querySelector('input[type="file"]');
    const accept = (input?.accept || '').toLowerCase().split(',').map(a => a.trim());
    let wanted = accept.filter(a => a.startsWith('.')).map(a => a.slice(1));
    if (accept.includes('text/plain')) wanted.push('txt');
    if (accept.includes('application/pdf')) wanted.push('pdf');
    if (accept.includes('image/*')) wanted.push('png');
    if (!wanted.length) wanted = NAMED.filter(([re]) => re.test(text)).map(([, ext]) => ext);
    const make = wanted.filter(e => MAKEABLE.includes(e));
    return { wanted: [...new Set(wanted)], make: make.length ? [...new Set(make)] : wanted.length ? ['txt'] : MAKEABLE };
  }

  /** The assignment on this page: its general instructions and each part to hand in. */
  function assignment() {
    const root = main();
    const fields = fieldsIn(root).filter(f => ['text', 'link', 'file', 'code'].includes(f.type));
    const areas = fields.map(f => ({ block: areaOf(f, fields, root), ...f }));
    // With a single part its area is the whole page, so the instructions are already in it.
    const parts = areas.map(a => question(a, areas.map(x => x.block)));
    const images = [];
    const intro = areas.length === 1 && areas[0].block === root ? '' : read(root, images, el => areas.some(a => a.block === el) || el.matches(IGNORE + ', [role="tablist"]'));
    const links = [...root.querySelectorAll('a[href]')]
      .filter(a => !a.closest(IGNORE) && (a.hasAttribute('download') || /\.(csv|tsv|xlsx?|docx?|pdf|pptx?|zip|ipynb|txt|json|py|r)(\?|$)/i.test(a.href)))
      .map(a => a.innerText.trim() || a.href.split('/').pop().split('?')[0]);
    return { intro, images, media: images.media || [], unseen: images.unseen || 0, parts, links: [...new Set(links)] };
  }

  const loadImage = (src, cors) => new Promise((resolve, reject) => {
    const img = new Image();
    if (cors) img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image did not load'));
    img.src = src;
  });

  function draw(img, width, height) {
    const scale = Math.min(1, 1600 / Math.max(width, height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(width * scale));
    c.height = Math.max(1, Math.round(height * scale));
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; // transparent diagrams would turn black in some chats
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/png');
  }

  /** The picture as a PNG data URL, or null when it cannot be read. */
  async function imageData(el) {
    try {
      const tag = el.tagName.toUpperCase();
      if (tag === 'CANVAS') return draw(el, el.width, el.height);
      if (tag === 'SVG') {
        const box = el.getBoundingClientRect();
        const copy = el.cloneNode(true);
        copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
        copy.setAttribute('width', box.width);
        copy.setAttribute('height', box.height);
        const img = await loadImage('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(copy)));
        return draw(img, box.width, box.height);
      }
      const src = el.currentSrc || el.src;
      let img = await loadImage(src, true).catch(() => null);
      if (!img) {
        const got = await chrome.runtime.sendMessage({ type: 'FETCH_IMAGE', url: src });
        if (!got?.dataUrl) return null;
        img = await loadImage(got.dataUrl);
      }
      return draw(img, img.naturalWidth || 800, img.naturalHeight || 600);
    } catch (e) {
      console.warn('[QuizAI] image could not be read:', e);
      return null;
    }
  }

  // ─── Audio and video ───────────────────────────────────────────────────────
  const reachable = async url => {
    const direct = await fetch(url).catch(() => null);
    if (direct?.ok) return { text: () => direct.clone().text(), type: direct.headers.get('content-type') || '', blob: () => direct.blob() };
    const got = await chrome.runtime.sendMessage({ type: 'FETCH_MEDIA', url }).catch(() => null);
    if (!got?.dataUrl) return null;
    const copy = await fetch(got.dataUrl);
    return { text: () => copy.clone().text(), type: got.dataUrl.slice(5).split(';')[0], blob: () => copy.blob() };
  };

  /** The spoken words, from the captions that belong to the recording, or ''. */
  async function captions(el) {
    const tracks = [...el.querySelectorAll('track')].filter(t => ['captions', 'subtitles'].includes(t.kind) && t.src);
    const own = document.documentElement.lang.slice(0, 2) || 'en';
    const track = tracks.find(t => t.default) || tracks.find(t => t.srclang.startsWith(own)) || tracks[0];
    if (!track) return '';
    try {
      const vtt = (await (await reachable(track.src))?.text()) || '';
      const lines = vtt.replace(/\r/g, '').split('\n\n').filter(b => b.includes('-->'))
        .flatMap(b => b.split('\n').slice(b.split('\n').findIndex(l => l.includes('-->')) + 1))
        .map(l => l.replace(/<[^>]*>/g, '').trim()).filter(Boolean);
      return lines.filter((l, i) => l !== lines[i - 1]).join(' ').slice(0, 20000);
    } catch {
      return '';
    }
  }

  const MAX_AUDIO = 5 * 1024 * 1024; // a task has to fit in the browser's 10 MB of session storage
  const AUDIO_EXT = { 'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a' };

  /** An audio recording as { dataUrl, ext }, or null when it is too large, a video, or cannot be read. */
  async function audioData(el) {
    if (el.tagName !== 'AUDIO') return null;
    try {
      const file = await reachable(el.currentSrc || el.src || el.querySelector('source')?.src);
      const ext = AUDIO_EXT[file?.type.split(';')[0]];
      const blob = ext && (await file.blob());
      if (!blob || blob.size > MAX_AUDIO) return null;
      return await new Promise(done => {
        const r = new FileReader();
        r.onload = () => done({ dataUrl: r.result, ext });
        r.onerror = () => done(null);
        r.readAsDataURL(blob);
      });
    } catch {
      return null;
    }
  }

  /** Every complete {...} in the text; braces inside JSON strings do not count. */
  function jsonObjects(text) {
    const found = [];
    for (let i = text.indexOf('{'); i >= 0; i = text.indexOf('{', i)) {
      let depth = 0, inString = false, end = -1;
      for (let j = i; j < text.length; j++) {
        const c = text[j];
        if (inString) {
          if (c === '\\') j++;
          else if (c === '"') inString = false;
        } else if (c === '"') inString = true;
        else if (c === '{') depth++;
        else if (c === '}' && --depth === 0) { end = j; break; }
      }
      if (end < 0) { i++; continue; }
      try { found.push(JSON.parse(text.slice(i, end + 1))); i = end + 1; } catch { i++; }
    }
    return found;
  }

  /** { questionNumber: { a: [], file, note } } from the reply, or null when it holds no readable answers. */
  function parseAnswers(text) {
    const reply = jsonObjects(text).reverse().find(o => Array.isArray(o.answers));
    if (!reply) return null;
    const map = {};
    for (const item of reply.answers) {
      if (!item || !Number.isInteger(Number(item.q))) continue;
      map[Number(item.q)] = {
        a: (Array.isArray(item.a) ? item.a : [item.a]).filter(a => a !== null && a !== undefined && a !== '').map(String),
        file: item.file && typeof item.file.content === 'string' ? item.file : null,
        note: typeof item.note === 'string' ? item.note.trim().slice(0, 400) : '',
      };
    }
    return Object.keys(map).length ? map : null;
  }

  function fileName(name, make) {
    const base = String(name || '').split(/[\\/]/).pop().replace(/[^\p{L}\p{N} ._-]+/gu, '').replace(/^[. ]+/, '').slice(0, 80);
    const ext = base.includes('.') ? base.split('.').pop().toLowerCase() : '';
    if (make.includes(ext)) return base;
    return `${(ext ? base.slice(0, -ext.length - 1) : base) || 'draft'}.${make.includes('txt') ? 'txt' : make[0]}`;
  }

  /** Checks an answer against its question. A doubtful answer is an error, never a guess. */
  function checkAnswer(q, item) {
    const nothing = item?.note || 'The AI gave no answer for this one';
    if (q.type === 'file') {
      return item?.file?.content.trim() ? { file: { name: fileName(item.file.name, q.file.make), content: item.file.content } } : { error: nothing };
    }
    if (!item?.a.length) return { error: nothing };
    if (q.type === 'text') return { text: item.a.join('\n').trim() };
    if (q.type === 'code') {
      const raw = item.a.join('\n').trim();
      const fenced = raw.match(/^```[a-zA-Z0-9_-]*\r?\n([\s\S]*?)\r?\n?```$/);
      return { text: (fenced ? fenced[1] : raw).trim() };
    }
    const letters = [...new Set(item.a.map(a => a.trim().toUpperCase().replace(/[.)]$/, '')))];
    let picked = letters.map(l => q.options.find(o => o.letter === l));
    if (q.type === 'select' && picked.includes(undefined) && item.a.length === 1) {
      const norm = s => s.toLowerCase().replace(/\s+/g, ' ').trim();
      const byText = q.options.find(o => norm(o.text) === norm(item.a[0]));
      if (byText) picked = [byText];
    }
    if (!picked.length || picked.includes(undefined)) return { error: q.type === 'select' && !q.options.length ? 'This dropdown had no choices to pick from' : 'The AI’s answer did not match any option' };
    if ((q.type === 'radio' || q.type === 'select') && picked.length !== 1) return { error: 'The AI chose several options, but only one is allowed' };
    return { picked };
  }

  globalThis.QuizExtract = { findQuestions, question, assignment, areaOf, main, read, editorText, imageData, captions, audioData, parseAnswers, checkAnswer, fileRule };
})();
