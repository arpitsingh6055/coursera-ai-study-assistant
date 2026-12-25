// content.js — reads the quiz, asks the chosen AI, fills in its suggestions, then stops.
// It never ticks the honor pledge and never submits: the person checks the answers and submits.

(function () {
  'use strict';

  // State that survives page changes: { phase: 'collect' | 'fill' | 'review', courseSlug, quizUrls: string[], currentIndex }
  const STATE_KEY = 'cqsAutoState';

  const href = location.href;
  const isAssignmentsPage = /\/home\/(assignments|grades)/.test(href);
  const isQuizPage = /\/(assignment-submission|quiz|exam)(\/|\b)/.test(href);
  const courseSlug = href.match(/coursera\.org\/learn\/([^/?#]+)/)?.[1] || '';

  let running = false;
  let stopped = false;
  let activeTask = null; // { taskId, onMessage, stop }

  // ════════════════════════════════════════════════════════════════════════════
  //  INIT
  // ════════════════════════════════════════════════════════════════════════════
  async function init() {
    injectStyles();
    const state = await getState();

    if (state?.phase === 'collect' && isAssignmentsPage) {
      showToolbar('Looking for quizzes you have not finished...', ['stop']);
      await delay(1500);
      await collectQuizzes(state);
      return;
    }
    if (state?.phase === 'fill' && isQuizPage) {
      await delay(2000);
      await runQuiz(state);
      return;
    }
    if (state?.phase === 'review') {
      showReview(state, 'Check the answers and submit the quiz yourself.');
      return;
    }
    showIdle();
  }

  // ════════════════════════════════════════════════════════════════════════════
  //  TOOLBAR
  // ════════════════════════════════════════════════════════════════════════════
  const BUTTONS = {
    page: { id: 'cqs-start-btn', text: 'Answer this quiz', run: () => runQuiz(null) },
    all: { id: 'cqs-quiz-btn', text: 'Go through all quizzes', run: startQueue },
    next: { id: 'cqs-next-btn', text: 'Next quiz', run: nextQuiz },
    stop: { id: 'cqs-stop-btn', text: 'Stop', run: stopAll },
  };

  function showToolbar(status, buttons) {
    let bar = document.getElementById('cqs-toolbar');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'cqs-toolbar';
      document.body.appendChild(bar);
    }
    bar.innerHTML = '<div class="cqs-hub-logo">Quiz AI</div><div id="cqs-status-wrap"><span id="cqs-status" role="status"></span></div>';
    setStatus(status);
    for (const name of buttons) {
      const b = document.createElement('button');
      b.id = BUTTONS[name].id;
      b.type = 'button';
      b.textContent = BUTTONS[name].text;
      b.addEventListener('click', () => BUTTONS[name].run());
      bar.appendChild(b);
    }
  }

  function setStatus(text) {
    const el = document.getElementById('cqs-status');
    if (el) el.textContent = text;
  }

  function showIdle(status = 'Ready') {
    showToolbar(status, isQuizPage ? ['page'] : courseSlug ? ['all'] : []);
  }

  function showReview(state, message) {
    const total = state.quizUrls.length;
    const more = state.currentIndex + 1 < total;
    showToolbar(`Quiz ${state.currentIndex + 1} of ${total}. ${message}`, more ? ['next', 'stop'] : ['stop']);
  }

  // ════════════════════════════════════════════════════════════════════════════
  //  QUEUE — one quiz at a time, the person moves it on
  // ════════════════════════════════════════════════════════════════════════════
  async function startQueue() {
    if (!courseSlug) {
      showToolbar('Open a Coursera course first.', []);
      return;
    }
    await setState({ phase: 'collect', courseSlug, quizUrls: [], currentIndex: 0 });
    const url = `https://www.coursera.org/learn/${courseSlug}/home/assignments`;
    if (isAssignmentsPage) location.reload();
    else location.href = url;
  }

  async function nextQuiz() {
    const state = await getState();
    const next = (state?.currentIndex ?? 0) + 1;
    if (!state || next >= state.quizUrls.length) return stopAll();
    await setState({ ...state, phase: 'fill', currentIndex: next });
    location.href = state.quizUrls[next];
  }

  async function stopAll() {
    stopped = true;
    activeTask?.stop();
    await clearState();
    showIdle('Stopped');
  }

  /** Fills one quiz and stops for review. `state` is null for a single quiz outside the queue. */
  async function runQuiz(state) {
    if (running) return;
    running = true;
    stopped = false;
    let message;
    try {
      showToolbar('Opening the quiz...', ['stop']);
      if (!findBlocks().length) await clickStartButton();
      if (stopped) return;
      await waitFor(() => findBlocks().length > 0, 12000);
      await delay(800);
      message = await answerQuiz();
    } catch (e) {
      console.error('[QuizAI]', e);
      message = e.message;
    } finally {
      running = false;
    }
    if (message === null) return; // stopped by the person
    if (state) {
      const latest = await getState();
      if (!latest) return;
      const reviewing = { ...latest, phase: 'review' };
      await setState(reviewing);
      showReview(reviewing, message);
    } else showIdle(message);
  }

  // ════════════════════════════════════════════════════════════════════════════
  //  ASKING THE AI
  // ════════════════════════════════════════════════════════════════════════════
  function buildPrompt(questions) {
    const lines = [
      'Answer the quiz questions below.',
      'Rules:',
      '[SINGLE-CHOICE]: exactly one letter.',
      '[MULTI-SELECT]: every correct letter.',
      '[OPEN-ENDED]: only the value if a value is asked for, otherwise 1 to 2 sentences.',
      'Pictures are attached. "[image Q2-1]" means the attached file Q2-1.png.',
      'If a question cannot be answered from what is given, return an empty list for it. Do not guess what is missing.',
      'Reply with one JSON object and nothing else, in this form:',
      '{"answers": [{"q": 1, "a": ["A"]}, {"q": 2, "a": ["A", "C"]}, {"q": 3, "a": ["42"]}]}',
      '',
    ];
    const kind = { radio: '[SINGLE-CHOICE]', checkbox: '[MULTI-SELECT]', text: '[OPEN-ENDED]' };
    questions.forEach((q, i) => {
      const named = t => t.replace(/\[image (\d+)/g, (_, n) => (q.failed.has(Number(n)) ? '[image missing' : `[image Q${i + 1}-${n}`));
      lines.push(`Q${i + 1} ${kind[q.type]}`, named(q.text));
      for (const o of q.options) lines.push(`${o.letter}. ${named(o.text).replace(/\n/g, '\n   ')}`);
      lines.push('');
    });
    return lines.join('\n').trim();
  }

  const STAGES = {
    preparing: 'is getting ready',
    images_attached: 'has the pictures',
    prompt_verified: 'has the questions',
    sent: 'is reading the questions',
    answering: 'is answering',
  };

  /** Sends one prompt to a fresh tab of the service and waits for the answer to this exact task. */
  function askAi(service, thinking, prompt, images) {
    const name = QuizSettings.SERVICES[service];
    const taskId = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const end = (fn, value) => {
        clearTimeout(startTimer);
        clearTimeout(endTimer);
        activeTask = null;
        fn(value);
      };
      const giveUp = text => {
        chrome.runtime.sendMessage({ type: 'CANCEL_AI', taskId }).catch(() => undefined);
        end(reject, new Error(text));
      };
      let startTimer = setTimeout(() => giveUp(`${name} did not open. Check its tab: you may need to sign in.`), 60000);
      const endTimer = setTimeout(() => giveUp(`${name} took too long to answer.`), 480000);
      activeTask = {
        taskId,
        stop: () => { chrome.runtime.sendMessage({ type: 'CANCEL_AI', taskId }).catch(() => undefined); end(resolve, null); },
        onMessage: m => {
          clearTimeout(startTimer);
          if (m.type === 'AI_PROGRESS') setStatus(`${name} ${STAGES[m.stage] || 'is working'}...`);
          else if (m.error) end(reject, new Error(m.error));
          else end(resolve, { text: String(m.text || ''), thinking: m.thinking });
        },
      };
      setStatus(`Opening ${name}...`);
      chrome.runtime
        .sendMessage({ type: 'ASK_AI', taskId, service, thinking, prompt, images })
        .then(r => { if (r?.error && activeTask?.taskId === taskId) end(reject, new Error(r.error)); })
        .catch(e => { if (activeTask?.taskId === taskId) end(reject, e); });
    });
  }

  /** Returns the line to show when done, or null when the person pressed Stop. */
  async function answerQuiz() {
    const blocks = findBlocks();
    if (!blocks.length) return 'No questions found on this page.';

    setStatus('Reading the questions...');
    const questions = blocks.map(b => QuizExtract.question(b, blocks));
    const images = [];
    for (const [i, q] of questions.entries()) {
      q.failed = new Set();
      for (const [n, el] of q.images.entries()) {
        const dataUrl = await QuizExtract.imageData(el);
        if (dataUrl) images.push({ name: `Q${i + 1}-${n + 1}.png`, dataUrl });
        else q.failed.add(n + 1);
      }
    }

    if (stopped) return null;
    const prompt = buildPrompt(questions);
    const choice = await QuizSettings.load();
    const services = [choice.service, ...(choice.backup === 'none' ? [] : [choice.backup])];
    questions.forEach(q => showLoader(q.block));

    let answers = null, used = '', lastError = '', note = '';
    for (const service of services) {
      used = QuizSettings.SERVICES[service];
      try {
        const reply = await askAi(service, choice.thinking, prompt, images);
        if (reply === null) {
          questions.forEach(q => clearBadge(q.block));
          return null;
        }
        answers = QuizExtract.parseAnswers(reply.text);
        if (answers) {
          if (choice.thinking && reply.thinking !== 'verified') note = ' Its thinking mode could not be confirmed.';
          break;
        }
        lastError = `${used} answered, but not in a form that could be read.`;
      } catch (e) {
        lastError = e.message;
      }
      console.warn('[QuizAI]', used, lastError);
    }
    if (!answers) {
      questions.forEach(q => showError(q.block, lastError));
      return `${lastError} Nothing was filled in.`;
    }

    let filled = 0;
    for (const [i, q] of questions.entries()) {
      const result = QuizExtract.checkAnswer(q, answers[i + 1]);
      if (result.error) showError(q.block, result.error);
      else if (!(await fill(q, result))) showError(q.block, 'The answer could not be filled in. Check this question yourself.');
      else {
        showAnswer(q, result, used);
        filled++;
      }
    }
    return `${filled} of ${questions.length} filled in by ${used}.${note} Check them, then submit yourself.`;
  }

  // ════════════════════════════════════════════════════════════════════════════
  //  FILLING IN
  // ════════════════════════════════════════════════════════════════════════════
  async function fill(q, result) {
    if (q.type === 'text') return fillText(q.block, result.text);
    const wanted = new Set(result.picked.map(o => o.letter));
    const inputs = () => [...q.block.querySelectorAll(`input[type="${q.type}"]`)];
    const letter = i => q.options[i]?.letter;
    for (let i = 0; i < q.options.length; i++) {
      const input = inputs()[i]; // looked up again each time: the page may redraw after a click
      if (!input) return false;
      // A radio button is never clicked off; a ticked box the AI did not choose is.
      if (input.checked !== wanted.has(letter(i)) && (wanted.has(letter(i)) || q.type === 'checkbox')) input.click();
      await delay(30);
    }
    return inputs().length === q.options.length && inputs().every((input, i) => input.checked === wanted.has(letter(i)));
  }

  function fillText(block, answer) {
    const box =
      block.querySelector('input[aria-label="Enter answer here"], textarea[aria-label="Enter answer here"], input[placeholder*="Enter answer"], textarea[placeholder*="Enter answer"]') ||
      block.querySelector('input[type="text"], input[type="number"], input:not([type])') ||
      [...block.querySelectorAll('textarea')].find(t => !t.closest('.monaco-editor, [class*="CodeMirror"]')) ||
      block.querySelector('[contenteditable="true"]');
    if (!box) return false;
    box.focus();
    if (box.isContentEditable) {
      getSelection().selectAllChildren(box);
      document.execCommand('insertText', false, answer);
      return box.innerText.trim() !== '';
    }
    // React only notices a value that was set through the element's own setter.
    const proto = box instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(box, answer);
    box.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: answer }));
    box.dispatchEvent(new Event('change', { bubbles: true }));
    box.blur();
    return box.value !== '';
  }


  // ════════════════════════════════════════════════════════════════════════════
  //  PHASE 1B: Collect pending quizzes from the assignments page
  // ════════════════════════════════════════════════════════════════════════════
  async function collectQuizzes(state) {
    const isQuizLink = a => /\/(quiz|exam|assignment-submission)\//.test(a.href);
    await waitFor(() => [...document.querySelectorAll('a')].some(isQuizLink), 12000);
    await delay(1000);

    const urls = new Set();
    for (const a of [...document.querySelectorAll('a')].filter(isQuizLink)) {
      const row = findRowContainer(a);
      if (!(row && isRowCompleted(row))) urls.add(a.href);
    }
    if (!(await getState())) return; // stopped meanwhile
    if (!urls.size) {
      await clearState();
      showIdle('No unfinished quizzes found.');
      return;
    }
    const quizUrls = [...urls];
    await setState({ ...state, phase: 'fill', quizUrls, currentIndex: 0 });
    location.href = quizUrls[0];
  }

  // ── Helper: walk up DOM to find the row/item container of a link ─────────
  function findRowContainer(el) {
    const semantic = el.closest('tr, li, [role="row"], .cds-table-row, [class*="TableRow"]');
    if (semantic) return semantic;

    let node = el;
    for (let d = 0; d < 12; d++) {
      node = node?.parentElement;
      if (!node || node === document.body) return null;
      const cls = (node.className || '').toLowerCase();
      if (cls.includes('row') || cls.includes('item')) return node;

      // Coursera div layout: a div containing multiple children spanning columns
      const txt = node.innerText || '';
      if (node.children.length >= 3 && txt.includes('\n') && txt.length < 600) return node;
    }
    return null;
  }

  // ── Helper: check if a row container shows a green completion indicator ───
  function isRowCompleted(rowEl) {
    if (!rowEl) return false;
    // Check SVG icons — Coursera uses SVG for the green checkmark
    for (const svg of rowEl.querySelectorAll('svg')) {
      const ariaLabel = (svg.getAttribute('aria-label') || '').toLowerCase();
      const cls = (svg.getAttribute('class') || '').toLowerCase();
      const titleTxt = (svg.querySelector('title')?.textContent || '').toLowerCase();
      const all = `${ariaLabel} ${cls} ${titleTxt}`;
      if (/incomplete|uncheck|not (complete|passed|done)/.test(all)) continue;
      if (/complet|check|done|pass|success|verified/.test(all)) return true;
    }
    // Check img alt texts
    for (const img of rowEl.querySelectorAll('img[alt]')) {
      if (/incomplete|uncheck|not (complete|passed|done)/i.test(img.alt)) continue;
      if (/complet|check|done|pass/i.test(img.alt)) return true;
    }
    return false;
  }
  async function clickStartButton() {
    await delay(2000); // wait for SPA to mount

    const primaryTargets = [
      'start', 'resume', 'begin', 'retry', 'retake', 'try again',
      'start quiz', 'resume quiz', 'start exam', 'resume exam',
      'start assignment', 'resume assignment',
      'start new attempt', 'new attempt', 'open quiz', 'open exam',
    ];

    let startBtn = null;

    // Poll for up to 8 seconds (SPA pages load slowly)
    const deadline = Date.now() + 8000;
    const targetRegex = /\b(start|resume|begin|retry|retake|try again)\b.*?\b(quiz|exam|assignment|new attempt)?\b/i;

    // Try testid selectors first
    const testIds = [
      '[data-testid="action-button"]',        // newly discovered graded assignment button
      '[data-testid="CoverPageActionButton"]',// newly discovered practice assignment button
      '[data-testid="start-exam-button"]',
      '[data-testid="resume-exam-button"]',
      '[data-testid="retry-exam-button"]',
      '[data-testid="retake-exam-button"]',
      '[data-testid="start-assignment-button"]',
      '[data-testid="resume-assignment-button"]',
      'button[aria-label*="start" i]',
      'button[aria-label*="resume" i]',
      'button[aria-label*="retry" i]',
    ];

    while (Date.now() < deadline) {

      // Strategy 1: Explicit React ARIA hooks
      for (const sel of testIds) {
        startBtn = document.querySelector(sel);
        if (startBtn) break;
      }
      if (startBtn) break;

      // Strategy 2: Look for the text inside Coursera's specific button label spans
      const labelSpans = document.querySelectorAll('.cds-button-label');
      for (const span of labelSpans) {
        const txt = (span.innerText || span.textContent || '').trim();
        if (targetRegex.test(txt)) {
          startBtn = span.closest('button, [role="button"], a');
          if (startBtn) break;
        }
      }
      if (startBtn) break;

      // Strategy 3: Look at the buttons directly
      if (!startBtn) {
        startBtn = [...document.querySelectorAll('button, [role="button"], a[role="button"]')]
          .find(b => targetRegex.test((b.innerText || b.textContent || '').trim()));
      }

      if (startBtn) break;
      await delay(500);
    }

    if (!startBtn) {
      console.log('[QuizAI] Start/Resume button not found. Assuming quiz is open.');
      return; // No start/resume button — quiz is already open
    }

    // Dispatch a full suite of events to ensure React registers the click
    const events = ['mousedown', 'mouseup', 'click'];
    events.forEach(et => {
      startBtn.dispatchEvent(new MouseEvent(et, { bubbles: true, cancelable: true, view: window }));
    });

    // Also try standard click as fallback
    startBtn.click();
    await delay(1500);

    // ── Handle post-click confirmation modals ─────────────────────────────
    // Coursera shows various modals after clicking Start/Retry:
    //  • "Start a new attempt?" → [Start new attempt] [Cancel]
    //  • "Starting a new attempt" → [Continue] [Cancel]
    //  • Generic confirm → [OK] [Cancel]
    const confirmTargets = [
      'start new attempt', 'continue', 'ok', 'confirm', 'proceed',
      'yes', 'accept', 'begin', 'start attempt',
    ];

    // Poll for up to 4 seconds for a modal to appear
    const modalDeadline = Date.now() + 4000;
    while (Date.now() < modalDeadline) {
      await delay(400);
      // Check for any modal backdrop / dialog
      const dialogScope = document.querySelector(
        '[role="dialog"], .cds-modal-backdrop, .cds-modal-container, [class*="modal"]'
      );
      if (dialogScope) {
        const confirmBtn = [...dialogScope.querySelectorAll('button, [role="button"]')]
          .find(b => confirmTargets.includes((b.innerText?.trim() || '').toLowerCase()));
        if (confirmBtn) {
          confirmBtn.click();
          await delay(2500); // wait for quiz to fully load after confirming
          return;
        }
      }
      // Also check page-level buttons that appeared after the click
      const pageConfirm = [...document.querySelectorAll('button, [role="button"]')]
        .find(b => {
          const txt = (b.innerText?.trim() || '').toLowerCase();
          return confirmTargets.includes(txt) && txt !== 'start'; // don't re-click start
        });
      if (pageConfirm) {
        pageConfirm.click();
        await delay(2000);
        return;
      }
    }

    // No modal appeared — quiz should already be open, give it a moment
    await delay(1000);
    return;
  }

  function findBlocks() {
    const seen = new Set(), results = [];

    // ── Pass 1: All known Coursera data-testid question containers ──────────
    // IMPORTANT: No early return here — we collect ALL types in one unified pass
    const KNOWN_PART_SELS = [
      // MCQ / Checkbox / TextInput — the three main graded question types
      '[data-testid="part-Submission_MultipleChoiceQuestion"]',
      '[data-testid="part-Submission_CheckboxQuestion"]',
      '[data-testid="part-Submission_TextInputQuestion"]',
      // Numeric / short answer variants seen in some courses
      '[data-testid="part-Submission_NumericQuestion"]',
      '[data-testid*="NumericQuestion"]',
      '[data-testid*="TextInput"]',
      // Essay / reflection / free-form
      '[data-testid="part-Submission_ReflectiveQuestion"]',
      '[data-testid="part-Submission_FreeFormTextQuestion"]',
      '[data-testid*="ReflectiveQuestion"]',
      '[data-testid*="FreeForm"]',
      // Generic "part-Submission_*" wildcard — catches any Coursera question part
      '[data-testid^="part-Submission_"]',
    ];

    for (const sel of KNOWN_PART_SELS) {
      document.querySelectorAll(sel).forEach(n => {
        if (!seen.has(n)) { seen.add(n); results.push(n); }
      });
    }

    // ── Pass 2: Catch any text-input questions NOT matched above ────────────
    // Coursera renders "Enter answer here" fill-in-the-blank questions as
    // <input type="text" aria-label="Enter answer here"> or <textarea placeholder="Enter answer here">
    // These may live inside a generic wrapper with no matching data-testid.
    const textInputSelectors = [
      'input[aria-label="Enter answer here"]',
      'textarea[aria-label="Enter answer here"]',
      'input[placeholder*="Enter answer"]',
      'textarea[placeholder*="Enter answer"]',
      'input[data-testid*="text-input"]',
      'textarea[data-testid*="text-input"]',
    ];

    for (const sel of textInputSelectors) {
      document.querySelectorAll(sel).forEach(inp => {
        // Walk up to find a suitable question wrapper div
        let p = inp;
        for (let i = 0; i < 15; i++) {
          p = p?.parentElement;
          if (!p || p === document.body) break;
          // Skip if already captured
          if (seen.has(p)) return;
          // Look for a wrapper that contains a question prompt (text/para) + the input
          if (p.tagName === 'DIV' || p.tagName === 'FIELDSET' || p.tagName === 'SECTION') {
            const hasPrompt = p.querySelector('p, legend, h3, h4, [data-testid="legend"], .rc-CML, [data-testid*="prompt"]');
            const hasInput = p.querySelector('input[type="text"], textarea');
            if (hasPrompt && hasInput) {
              seen.add(p);
              results.push(p);
              return;
            }
          }
        }
        // Fallback: if no good wrapper found, wrap just at grandparent level
        const gp = inp.parentElement?.parentElement;
        if (gp && !seen.has(gp)) {
          seen.add(gp);
          results.push(gp);
        }
      });
    }

    // ── Pass 3: Wider generic fallback for any remaining *visible* question containers
    if (results.length === 0) {
      for (const sel of ['[data-testid*="Question"]', '.rc-FormPartsQuestion']) {
        document.querySelectorAll(sel).forEach(n => {
          if (!seen.has(n)) { seen.add(n); results.push(n); }
        });
      }
    }

    // ── Pass 4: Last-resort — find all radio/checkbox groups not yet captured
    if (results.length === 0) {
      document.querySelectorAll('input[type="radio"],input[type="checkbox"]').forEach(inp => {
        let p = inp;
        for (let i = 0; i < 10; i++) {
          p = p?.parentElement; if (!p) break;
          if (p.querySelectorAll('input[type="radio"],input[type="checkbox"]').length >= 2) {
            if (!seen.has(p)) { seen.add(p); results.push(p); } break;
          }
        }
      });
    }

    // One question can match twice, as an outer part and as something inside it. Keep the outer one once.
    const unique = results.filter(r => !results.some(o => o !== r && o.contains(r)));

    // ── Sort results by vertical DOM position to preserve quiz order ─────────
    unique.sort((a, b) => {
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      return (ra.top + window.scrollY) - (rb.top + window.scrollY);
    });

    console.log(`[QuizAI] findBlocks() found ${unique.length} question(s)`);
    return unique;
  }


  function clearBadge(b) {
    b.querySelectorAll('[data-cqs]').forEach(e => e.remove());
    b.querySelectorAll('.cqs-glow,.cqs-glow-multi').forEach(e => e.classList.remove('cqs-glow', 'cqs-glow-multi'));
  }

  function showLoader(b) {
    clearBadge(b);
    const d = document.createElement('div');
    d.className = 'cqs-loading'; d.setAttribute('data-cqs', '1');
    d.innerHTML = '<div class="cqs-spinner"></div><span>AI solving...</span>';
    b.prepend(d);
  }

  function showError(b, msg) {
    clearBadge(b);
    const d = document.createElement('div');
    d.className = 'cqs-error'; d.setAttribute('data-cqs', '1');
    d.textContent = '⚠ ' + msg;
    b.prepend(d);
  }

  function showAnswer(q, result, aiName) {
    clearBadge(q.block);
    const add = (parent, cls, text) => {
      const d = document.createElement('div');
      d.className = cls;
      if (text !== undefined) d.textContent = text;
      parent.appendChild(d);
      return d;
    };
    const badge = document.createElement('div');
    badge.className = 'cqs-new-badge';
    badge.setAttribute('data-cqs', '1');
    add(add(badge, 'cqs-badge-header'), 'cqs-badge-ai-name', `${aiName} suggests`);
    const list = add(badge, 'cqs-badge-options');
    if (q.type === 'text') add(list, 'cqs-badge-pill', result.text);
    else {
      for (const o of result.picked) {
        add(list, 'cqs-badge-pill', `${o.letter}. ${o.text}`);
        (o.input.closest('label') || o.input.parentElement)?.classList.add(result.picked.length > 1 ? 'cqs-glow-multi' : 'cqs-glow');
      }
    }
    if (q.failed.size) add(badge, 'cqs-badge-logic', 'A picture in this question could not be sent to the AI. Check this one with care.');
    q.block.prepend(badge);
  }

  // ════════════════════════════════════════════════════════════════════════════
  //  STYLES (Ultra-Premium Redesign)
  // ════════════════════════════════════════════════════════════════════════════
  function injectStyles() {
    if (document.getElementById('cqs-styles')) return;
    const s = document.createElement('style');
    s.id = 'cqs-styles';
    s.textContent = `
      @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap');

      /* In-Page Toolbar (Command Hub) */
      #cqs-toolbar {
        position: fixed; bottom: 32px; right: 32px; z-index: 2147483647;
        background: rgba(255, 255, 255, 0.95); backdrop-filter: blur(16px);
        border: 1px solid #e5e7eb; border-radius: 16px;
        padding: 12px 20px; display: flex; align-items: center; gap: 16px;
        font-family: 'Inter', system-ui, -apple-system, sans-serif; font-size: 13.5px; color: #111827;
        box-shadow: 0 12px 32px rgba(0, 0, 0, 0.08), 0 2px 8px rgba(0,0,0,0.04);
        transition: all 0.3s cubic-bezier(0.16, 1, 0.3, 1);
        letter-spacing: -0.01em;
      }
      #cqs-toolbar:hover { transform: translateY(-2px); border-color: rgba(124, 58, 237, 0.3); }

      #cqs-toolbar .cqs-hub-logo { display: flex; align-items: center; gap: 8px; font-weight: 700; color: #111827; }
      #cqs-toolbar .cqs-hub-logo svg { filter: drop-shadow(0 0 6px rgba(124, 58, 237, 0.2)); color: #7c3aed; }

      #cqs-status-wrap { display: flex; flex-direction: column; min-width: 140px; }
      #cqs-status-wrap .cqs-label { font-size: 9px; font-weight: 700; color: #6b7280; text-transform: uppercase; letter-spacing: 0.08em; }

      #cqs-toolbar button {
        border: 1px solid #e5e7eb; border-radius: 10px; padding: 10px 18px;
        font-size: 13.5px; font-weight: 600; cursor: pointer; font-family: inherit;
        transition: all 0.2s ease; white-space: nowrap; display: flex; align-items: center; gap: 8px;
        color: #374151; background: #fff;
      }
      #cqs-toolbar #cqs-start-btn {
        background: #7c3aed !important; color: #ffffff !important; border: none !important;
        box-shadow: 0 4px 14px rgba(124, 58, 237, 0.25);
      }
      #cqs-toolbar #cqs-start-btn:hover {
        background: #6d28d9 !important;
        box-shadow: 0 6px 20px rgba(124, 58, 237, 0.35); transform: translateY(-1px);
      }
      #cqs-toolbar #cqs-start-btn svg { color: #ffffff !important; opacity: 0.9; }

      #cqs-stop-btn { background: transparent !important; color: #ef4444!important; border-color: rgba(239, 68, 68, 0.2)!important; }
      #cqs-stop-btn:hover { background: rgba(239, 68, 68, 0.05) !important; border-color: rgba(239, 68, 68, 0.4)!important; }

      /* AI Answer Badge (Modern Card) */
      .cqs-new-badge {
        background: #fff; border: 1px solid #e5e7eb;
        border-radius: 16px; padding: 16px; margin: 12px 0;
        font-family: 'Inter', sans-serif; color: #111827;
        box-shadow: 0 12px 32px rgba(0, 0, 0, 0.08);
        animation: cqs-slide-in 0.4s cubic-bezier(0.16, 1, 0.3, 1);
      }
      @keyframes cqs-slide-in { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }

      .cqs-badge-header { display: flex; align-items: center; gap: 10px; margin-bottom: 12px; }
      .cqs-badge-ai-icon { width: 30px; height: 30px; background: rgba(124, 58, 237, 0.08); border-radius: 8px; display: flex; align-items: center; justify-content: center; color: #7c3aed; }
      .cqs-badge-ai-name { font-size: 12px; font-weight: 700; color: #4b5563; letter-spacing: 0.02em; }
      .cqs-badge-spacer { flex: 1; }
      .cqs-badge-conf-pill { display: flex; align-items: center; gap: 6px; font-size: 11px; font-weight: 600; padding: 4px 10px; border: 1px solid; border-radius: 20px; }
      .cqs-dot { width: 6px; height: 6px; border-radius: 50%; }

      .cqs-badge-options { display: flex; flex-direction: column; gap: 8px; }
      .cqs-badge-pill {
        background: #f9fafb; border: 1px solid #e5e7eb;
        border-radius: 10px; padding: 12px 14px; font-size: 14.5px; color: #111827; line-height: 1.4;
      }
      .cqs-badge-pill b { color: #7c3aed; font-size: 15px; }

      .cqs-suggested-wrap { background: rgba(16, 185, 129, 0.05); border: 1px solid rgba(16, 185, 129, 0.2); border-radius: 10px; padding: 12px; margin-bottom: 12px; }
      .cqs-suggested-label { display: block; font-size: 10px; font-weight: 700; color: #10b981; margin-bottom: 4px; }
      .cqs-suggested-text { font-size: 14.5px; color: #065f46; font-weight: 500; }

      .cqs-badge-logic { font-size: 13px; color: #4b5563; margin-top: 14px; padding-top: 14px; border-top: 1px solid #e5e7eb; line-height: 1.6; }
      .cqs-badge-logic span { color: #6b7280; font-weight: 700; font-size: 11px; }

      /* Loader & Error */
      .cqs-loading { background: #fff; border: 1px solid #e5e7eb; border-radius: 12px; padding: 14px 20px; display: flex; align-items: center; gap: 12px; color: #4b5563; font-size: 14px; font-weight: 500; margin: 12px 0; box-shadow: 0 4px 12px rgba(0,0,0,0.05); }
      .cqs-spinner { width: 18px; height: 18px; border: 2.5px solid rgba(124, 58, 237, 0.2); border-top-color: #7c3aed; border-radius: 50%; animation: cqs-spin 0.8s linear infinite; }
      @keyframes cqs-spin { to { transform: rotate(360deg); } }

      /* Choice Highlighting (Elite Glow) */
      .cqs-glow {
        position: relative; overflow: visible!important; box-shadow: 0 0 0 2px #7c3aed, 0 8px 24px rgba(124, 58, 237, 0.25)!important;
        border-color: #7c3aed!important; background: rgba(124, 58, 237, 0.05)!important; border-radius: 8px!important;
      }
      .cqs-glow-multi {
        position: relative; overflow: visible!important; box-shadow: 0 0 0 2px #10b981, 0 8px 24px rgba(16, 185, 129, 0.25)!important;
        border-color: #10b981!important; background: rgba(16, 185, 129, 0.05)!important; border-radius: 8px!important;
      }
    `;
    document.head.appendChild(s);
  }

  // ════════════════════════════════════════════════════════════════════════════
  //  STATE HELPERS
  // ════════════════════════════════════════════════════════════════════════════
  function getState() {
    return new Promise(resolve => chrome.storage.local.get([STATE_KEY], d => resolve(d[STATE_KEY] || null)));
  }
  function setState(val) {
    return new Promise(resolve => chrome.storage.local.set({ [STATE_KEY]: val }, resolve));
  }
  function clearState() {
    return new Promise(resolve => chrome.storage.local.remove([STATE_KEY], resolve));
  }

  // ─── Wait for element ──────────────────────────────────────────────────────
  function waitFor(fn, maxMs = 8000) {
    return new Promise(resolve => {
      const result = fn(); if (result) { resolve(result); return; }
      const start = Date.now();
      const id = setInterval(() => {
        const r = fn();
        if (r || Date.now() - start > maxMs) { clearInterval(id); resolve(r); }
      }, 300);
    });
  }

  function delay(ms) { return new Promise(r => setTimeout(r, ms)); }

  // ════════════════════════════════════════════════════════════════════════════
  //  MESSAGES
  // ════════════════════════════════════════════════════════════════════════════
  chrome.runtime.onMessage.addListener((msg, _, sendResponse) => {
    if (msg.type === 'AI_PROGRESS' || msg.type === 'AI_RESULT') {
      if (activeTask && msg.taskId === activeTask.taskId) activeTask.onMessage(msg);
    } else if (msg.type === 'TRIGGER_SOLVE_ALL') {
      runQuiz(null);
      sendResponse({ ok: true });
    } else if (msg.type === 'TRIGGER_START') {
      startQueue();
      sendResponse({ ok: true });
    }
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => setTimeout(init, 1200));
  } else {
    setTimeout(init, 1200);
  }
})();
