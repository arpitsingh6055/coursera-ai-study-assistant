// extract.js — turns a Coursera question into text, options and images without losing content.
(function () {
  'use strict';

  const BLOCK = new Set(['P', 'DIV', 'LI', 'UL', 'OL', 'PRE', 'TABLE', 'FIGURE', 'FIGCAPTION', 'BLOCKQUOTE', 'SECTION',
    'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'FIELDSET', 'LEGEND']);
  const SKIP = 'script, style, noscript, [data-cqs], .katex-html, .MathJax, .MathJax_Preview, .MathJax_Display, mjx-container > svg, mjx-container > mjx-math, input, textarea, button';
  const MIN_IMAGE = 24; // smaller pictures are icons
  const CHOICE = 'input[type="radio"], input[type="checkbox"]';

  function texOf(el) {
    if (el.matches('script[type^="math/tex"]')) return el.textContent;
    if (!el.matches('.katex, math, mjx-container')) return null;
    const note = el.querySelector('annotation[encoding="application/x-tex"]');
    return note ? note.textContent : null;
  }

  function pictureSize(el) {
    const r = el.getBoundingClientRect();
    return Math.max(el.naturalWidth || 0, r.width, el.naturalHeight || 0, r.height);
  }

  /** Monaco draws its lines out of order and places them with `top`. */
  function editorText(el) {
    return [...el.querySelectorAll('.view-line')]
      .sort((a, b) => (parseFloat(a.style.top) || 0) - (parseFloat(b.style.top) || 0))
      .map(l => l.textContent.replace(/\u00a0/g, ' '))
      .join('\n');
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
      if (node.nodeType !== Node.ELEMENT_NODE || exclude(node)) return;
      const tex = texOf(node);
      if (tex !== null) { out += `$${tex.trim()}$`; return; }
      if (node.matches(SKIP) && !(node.matches('button') && node.querySelector('img'))) return; // Coursera wraps zoomable pictures in a button
      if (getComputedStyle(node).display === 'none') return;
      if (node.matches('.monaco-editor, .view-lines')) { newline(); out += editorText(node); newline(); return; }

      const tag = node.tagName.toUpperCase();
      if (tag === 'BR') { out += '\n'; return; }
      if (tag === 'IMG' || tag === 'CANVAS' || tag === 'SVG') { picture(node); return; }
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

  function typeOf(block) {
    if (block.querySelector('input[type="checkbox"]')) return 'checkbox';
    if (block.querySelector('input[type="radio"]')) return 'radio';
    return 'text';
  }

  /** Pictures, tables or code Coursera places just above the question, never reaching into another question. */
  function contextAbove(block, blocks) {
    const found = [];
    let prev = block.previousElementSibling;
    for (let i = 0; i < 3 && prev; i++, prev = prev.previousElementSibling) {
      const at = prev;
      if (blocks.some(b => b === at || at.contains(b) || b.contains(at))) break;
      if (at.matches('img, figure, table, pre') || at.querySelector('img, figure, table, pre')) found.unshift(at);
    }
    return found;
  }

  function question(block, blocks = [block]) {
    const images = [];
    const type = typeOf(block);
    const inputs = type === 'text' ? [] : [...block.querySelectorAll(`input[type="${type}"]`)];
    const labels = inputs.map(labelOf);
    const isAnswerPart = el =>
      labels.includes(el) || (el.matches('.monaco-editor') && type === 'text');

    const above = contextAbove(block, blocks).map(el => read(el, images)).filter(Boolean);
    const prompt =
      block.querySelector('[data-testid="legend"]') ||
      block.querySelector('[data-testid="question-prompt"], [data-testid="prompt"]') ||
      block;
    const text = tidyQuestion(read(prompt, images, isAnswerPart));
    // Every choice keeps its place, readable or not, so a letter always means the same input.
    const options = inputs.map((input, i) => ({
      letter: String.fromCharCode(65 + i),
      input,
      text: read(labels[i], images, el => el !== labels[i] && labels.includes(el)) || '[empty option]',
    }));
    return { block, type, text: [...above, text].filter(Boolean).join('\n'), options, images };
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

  /** { questionNumber: answers[] } from the reply, or null when it holds no readable answers. */
  function parseAnswers(text) {
    const reply = jsonObjects(text).reverse().find(o => Array.isArray(o.answers));
    if (!reply) return null;
    const map = {};
    for (const item of reply.answers) {
      if (!item || !Number.isInteger(Number(item.q))) continue;
      map[Number(item.q)] = (Array.isArray(item.a) ? item.a : [item.a]).filter(a => a !== null && a !== undefined && a !== '').map(String);
    }
    return Object.keys(map).length ? map : null;
  }

  /** Checks an answer against its question. A doubtful answer is an error, never a guess. */
  function checkAnswer(q, raw) {
    if (!raw || !raw.length) return { error: 'The AI gave no answer for this question. Left blank.' };
    if (q.type === 'text') return { text: raw.join('\n').trim() };
    const letters = [...new Set(raw.map(a => a.trim().toUpperCase().replace(/[.)]$/, '')))];
    const picked = letters.map(l => q.options.find(o => o.letter === l));
    if (picked.includes(undefined)) return { error: 'The AI’s answer did not match any option. Left blank.' };
    if (q.type === 'radio' && picked.length !== 1) return { error: 'The AI chose several options for a single-choice question. Left blank.' };
    return { picked };
  }

  globalThis.QuizExtract = { question, imageData, parseAnswers, checkAnswer, CHOICE };
})();
