// content.js — reads the open quiz or assignment, asks the chosen AI, and puts its suggestions next to each question.
// It never ticks the honor pledge, never uploads and never submits: the person checks everything and hands it in.
(function () {
  'use strict';

  const { h, SERVICES } = QuizSettings;
  const X = QuizExtract;
  // From the honor code box Coursera shows above Submit, on practice quizzes too.
  const RULE = 'Coursera may fail or close accounts for submitting work made with AI.';
  const PICTURES_PER_MESSAGE = 10; // the smallest limit commonly reported among the three sites

  const delay = ms => new Promise(r => setTimeout(r, ms));
  const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
  const courseSlug = () => location.pathname.match(/^\/learn\/([^/]+)/)?.[1] || '';

  async function until(test, ms) {
    for (const end = Date.now() + ms; Date.now() < end; await delay(300)) {
      const v = test();
      if (v) return v;
    }
    return test();
  }

  // The queue survives page changes: { phase: 'collect' | 'fill' | 'review', slug, urls, index }
  const getQueue = async () => (await chrome.storage.local.get('quizQueue')).quizQueue || null;
  const setQueue = quizQueue => chrome.storage.local.set({ quizQueue });
  const clearQueue = () => chrome.storage.local.remove('quizQueue');

  let run = null; // the work in progress: { cancelled, cancel }
  const filledByUs = new WeakMap(); // box -> the text we put in it

  // ─── Which page is this ────────────────────────────────────────────────────
  function pageKind() {
    const p = location.pathname;
    if (!courseSlug()) return 'none';
    if (/\/peer\/.+\/(give-feedback|review-next|review)(\/|$)/.test(p)) return 'review';
    if (/\/(quiz|exam|assignment-submission)\//.test(p)) return 'quiz';
    if (/\/peer\/[^/]+/.test(p)) return 'assignment';
    return 'course';
  }

  async function route() {
    if (run) return;
    const kind = pageKind();
    const queue = await getQueue();
    if (kind === 'none') return QuizPanel.show(null);
    if (kind === 'quiz') {
      if (queue?.phase === 'fill' && queue.urls[queue.index] === location.href) return answerQuiz(queue);
      return showQuiz(queue);
    }
    if (kind === 'assignment') return showAssignment();
    if (kind === 'review') return showReview();
    if (queue?.phase === 'collect' && /\/home\/(assignments|grades)/.test(location.pathname)) return collect(queue);
    return showCourse([{ id: 'all', label: 'Go through graded work', run: startQueue }]);
  }

  // ─── The course: what is left, and when it is due ──────────────────────────
  async function showCourse(drafting) {
    const slug = courseSlug();
    const here = location.href;
    const onGrades = /\/home\/(assignments|grades)/.test(location.pathname);
    const grades = `https://www.coursera.org/learn/${slug}/home/assignments`;
    if (onGrades && await until(CourseToday.any, 12000)) {
      await delay(1000); // the rows fill in after the links appear
      if (location.href !== here || run) return;
      await CourseToday.save(slug, CourseToday.read(isFinished));
    }
    const known = await CourseToday.load(slug);
    if (location.href !== here || run) return;
    const more = { label: 'Draft with AI', actions: drafting };
    // Away from the Grades page the panel starts small, so it does not cover the lesson.
    const small = !onGrades;
    if (!known?.items.length) {
      return QuizPanel.show({
        state: 'course', heading: 'See what is left', detail: 'Your Grades page lists every graded item. The panel turns it into a short list with due dates.', small, more,
        actions: onGrades ? [] : [{ id: 'grades', label: 'Open Grades', main: true, run: () => { location.href = grades; } }],
      });
    }
    const left = known.items.filter(i => !i.done);
    const next = left[0];
    const late = next && CourseToday.when(next.due);
    QuizPanel.show({
      state: 'course', small, more: left.length ? more : null,
      heading: left.length ? `${many(left.length, 'thing')} left` : 'All graded work is done',
      pill: next ? `${left.length} left. ${late.text.replace(/, .*/, '')}` : 'All done',
      progress: { done: known.items.length - left.length, all: known.items.length },
      items: left.map(i => ({ title: i.title, kind: i.kind, ...CourseToday.when(i.due), url: i.url })),
      lines: onGrades ? [] : [`From your Grades page, ${new Date(known.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`],
      actions: onGrades ? [] : [{ id: 'grades', label: 'Check Grades again', run: () => { location.href = grades; } }],
    });
  }

  // ─── Quizzes ───────────────────────────────────────────────────────────────
  async function showQuiz(queue, extra = {}) {
    const here = location.href;
    await until(() => X.findQuestions().length || location.href !== here, 6000);
    if (run || location.href !== here) return;
    const found = X.findQuestions();
    const questions = found.map(f => X.question(f, found.map(x => x.block)));
    const pictures = questions.reduce((n, q) => n + q.images.length, 0);
    const files = questions.filter(q => q.type === 'file').length;
    QuizPanel.show({
      state: 'ready',
      heading: questions.length ? many(questions.length, 'question') : 'Start the quiz first',
      detail: questions.length
        ? [pictures && `${many(pictures, 'picture')} will be sent too.`, files && `${many(files, 'file')} to hand in, drafted for you to download.`].filter(Boolean).join(' ') || undefined
        : 'Then the questions can be read.',
      choice: true,
      actions: [{ id: 'answer', label: 'Suggest answers', main: true, run: () => answerQuiz(queue) }, ...queueActions(queue)],
      ...extra,
    });
  }

  const queueActions = queue => !queue || queue.phase === 'collect' ? [] : [
    queue.index + 1 < queue.urls.length && { id: 'next', label: `Next item (${queue.index + 2} of ${queue.urls.length})`, run: nextItem },
    { id: 'leave', label: 'Leave the list', run: async () => { await clearQueue(); route(); } },
  ].filter(Boolean);

  async function answerQuiz(queue) {
    await work(async job => {
      progress(job, 'Reading the quiz', 0);
      if (!(await until(() => X.findQuestions().length, 3000))) {
        clickStart();
        progress(job, 'Opening the quiz', 0, 'If Coursera asks you to confirm the start, do that on the page.');
        await until(() => job.cancelled || X.findQuestions().length, 60000);
      }
      job.check();
      await delay(800); // the page may still be drawing the last questions
      const found = X.findQuestions();
      if (!found.length) throw new Error('No questions were found. If the quiz needs a new attempt, start it yourself first.');
      const questions = found.map(f => X.question(f, found.map(x => x.block)));
      const result = await suggest(job, questions, quizIntro());
      const latest = await getQueue();
      const active = queue && latest ? { ...latest, phase: 'review' } : null;
      if (active) await setQueue(active);
      await finish(questions, result, 'Check each one against what you know. ' + RULE, [
        ...queueActions(active).map((a, i) => ({ ...a, main: i === 0 && a.id === 'next' })),
        { id: 'answer', label: 'Suggest again', run: () => answerQuiz(active) },
      ]);
    });
  }

  /** Opens a quiz that has not been started. A new attempt is never started: attempts can be limited. */
  function clickStart() {
    const start = [...X.main().querySelectorAll('button, a, [role="button"]')]
      .find(b => b.getClientRects().length && /^(start|resume|continue|begin)( (the )?(quiz|exam|assignment))?$/i.test(b.innerText.trim()));
    start?.click();
  }

  const quizIntro = () => [
    'Answer the quiz questions below.',
    '[SINGLE-CHOICE]: exactly one letter.',
    '[MULTI-SELECT]: every correct letter.',
    '[TEXT]: only the value if a value is asked for, otherwise 1 to 2 sentences, unless the question sets a length.',
    'Use your knowledge of the subject. Return an empty list only when something the question needs, such as a picture or a text, is missing.',
  ];

  // ─── Assignments ───────────────────────────────────────────────────────────
  const assignmentId = () => location.pathname.match(/\/peer\/([^/]+)/)?.[1] || '';

  /** Coursera shows the instructions and the submission form on separate tabs, so the instructions are kept when seen. */
  async function rememberInstructions(text) {
    if (text.length > 80) await chrome.storage.local.set({ assignmentInfo: { id: assignmentId(), text: text.slice(0, 30000) } });
  }
  async function rememberedInstructions() {
    const info = (await chrome.storage.local.get('assignmentInfo')).assignmentInfo;
    return info?.id === assignmentId() ? info.text : '';
  }

  function describeParts(parts) {
    const count = type => parts.filter(p => p.type === type).length;
    return [count('text') && many(count('text'), 'text answer'), count('code') && many(count('code'), 'code answer'),
      count('file') && many(count('file'), 'file'), count('link') && many(count('link'), 'link')].filter(Boolean).join(', ');
  }

  async function showAssignment() {
    const here = location.href;
    await until(() => X.assignment().parts.length || location.href !== here, 5000);
    if (run || location.href !== here) return;
    const a = X.assignment();
    const queue = await getQueue();
    // On the list, the assignment opens its form and drafts once by itself, as a quiz does.
    const listed = queue?.phase === 'fill' && new URL(queue.urls[queue.index]).pathname.includes(`/peer/${assignmentId()}/`);
    if (!a.parts.length) {
      await rememberInstructions(a.intro);
      const form = /\/peer\/[^/]+\/[^/]+\/?$/.test(location.pathname) && location.pathname.replace(/\/?$/, '/submit');
      if (listed && form) { location.href = form; return; }
      return QuizPanel.show({
        state: 'instructions', heading: 'Instructions read', detail: 'Open the tab where you hand in your work to draft it.',
        lines: a.images.length ? [`${many(a.images.length, 'picture')} on this page cannot be kept. Describe what matters in your notes.`] : [],
        actions: [form && { id: 'form', label: 'Open my submission', main: true, run: () => { location.href = form; } }, ...queueActions(queue)].filter(Boolean),
      });
    }
    if (listed) {
      await setQueue({ ...queue, phase: 'review' });
      const empty = p => p.type === 'text' && !ownText(p.els[0]);
      if (a.parts.some(empty)) return draftAssignment();
    }
    const known = await rememberedInstructions();
    QuizPanel.show({
      state: 'ready', heading: 'Draft this assignment', detail: `It asks for ${describeParts(a.parts)}.`,
      lines: [
        known ? 'The instructions tab will be sent too.' : 'If the instructions are on another tab, open that tab once first.',
        a.images.length + a.parts.reduce((n, p) => n + p.images.length, 0) > 0 && 'Pictures on this page will be sent too.',
        a.links.length && `The AI cannot open the linked ${a.links.length === 1 ? 'file' : 'files'}: ${a.links.slice(0, 4).join(', ')}. Paste what matters into your notes.`,
      ].filter(Boolean),
      choice: true, notes: true,
      actions: [{ id: 'answer', label: 'Write a draft', main: true, run: draftAssignment }, ...queueActions(queue)],
    });
  }

  async function draftAssignment() {
    await work(async job => {
      progress(job, 'Reading the assignment', 0);
      const a = X.assignment();
      const known = await rememberedInstructions();
      const notes = QuizPanel.notes();
      const about = { images: a.images, media: a.media, unseen: a.unseen, text: a.intro };
      const intro = [
        'Write a first draft of the assignment below. The student will check, correct and finish it before handing it in.',
        'Never invent personal experience, results, measurements, data, quotes or sources. Where only the student can know something, write [YOUR ...] and say what belongs there.',
        '[TEXT]: the full text for that part, as one string.',
        'Follow any length limit and grading criteria you are given.',
        known && known !== a.intro ? `\nINSTRUCTIONS\n${known}` : '',
        notes ? `\nTHE STUDENT'S OWN NOTES\n${notes}` : '',
      ].filter(Boolean);
      const parts = a.parts.filter(p => p.type !== 'link');
      const links = a.parts.length - parts.length;
      const result = parts.length ? await suggest(job, parts, intro, about) : { answers: {}, name: '' };
      await finish(parts, result, 'Use it to plan, then write your own. ' + RULE, [
        { id: 'answer', label: 'Draft again', run: draftAssignment }, ...queueActions(await getQueue()),
      ], [
        'This is a draft and nothing has been submitted. Replace every [YOUR ...], put it in your own words, then submit it yourself.',
        'Coursera may show a notice that text was pasted.',
        links && `${many(links, 'link')} for you to add yourself.`,
      ], true);
    });
  }

  // ─── Reviewing classmates ──────────────────────────────────────────────────
  // Only a list of what is still open. A classmate's work is never sent anywhere, and no score or comment is suggested.
  let reviewSeen = '';

  function reviewParts() {
    const found = X.findQuestions().filter(f => ['radio', 'checkbox', 'text'].includes(f.type));
    return found.map(f => ({
      label: X.question(f, found.map(x => x.block)).text.split('\n')[0].slice(0, 90),
      done: f.type === 'text' ? !!ownText(f.els[0]) : f.els.some(e => e.checked),
      go: () => f.block.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }),
    }));
  }

  async function showReview() {
    const queue = await getQueue();
    const parts = reviewParts();
    const now = JSON.stringify([location.href, parts.map(p => [p.label, p.done]), !!queue]);
    if (run || now === reviewSeen || pageKind() !== 'review') return;
    reviewSeen = now;
    const open = parts.map((p, i) => ({ ...p, n: i + 1 })).filter(p => !p.done);
    QuizPanel.show({
      state: 'review',
      heading: parts.length ? `${parts.length - open.length} of ${parts.length} parts done` : 'Review your classmates',
      detail: parts.length ? 'Read the work, then choose the scores and write the comments yourself.' : 'Open a classmate’s work to see what it asks you to judge.',
      sheet: parts.length ? parts.map((p, i) => ({ n: i + 1, done: p.done, go: p.go })) : undefined,
      lines: open.slice(0, 3).map(p => `${p.n}. ${p.label}`),
      actions: queueActions(queue),
    });
  }

  // ─── Asking ────────────────────────────────────────────────────────────────
  /** Runs one piece of work at a time, with one way to stop it and one place where errors are shown. */
  async function work(fn) {
    if (run) return;
    const job = { cancelled: false, cancel: null, check() { if (job.cancelled) throw new Error('stopped'); } };
    run = job;
    let failure = null;
    try {
      await fn(job);
    } catch (e) {
      failure = e;
      if (!job.cancelled) console.warn('[Study Assistant]', e);
    }
    run = null;
    if (!alive()) return showStale();
    if (!failure) return;
    if (job.cancelled) return route();
    const again = pageKind() === 'assignment' ? showAssignment : async () => showQuiz(await getQueue());
    QuizPanel.show({ state: 'failed', heading: 'Nothing was filled in', detail: failure.message, choice: true, actions: [{ id: 'back', label: 'Try again', main: true, run: again }] });
  }

  function progress(job, heading, step, detail) {
    job.check();
    QuizPanel.show({ state: 'busy', heading, detail, step, actions: [{ id: 'stop', label: 'Stop', run: stop }] });
  }

  // When the extension is updated or reloaded, a page that was already open keeps the old copy, which can no longer do anything.
  const alive = () => !!chrome.runtime?.id;
  function showStale() {
    QuizPanel.show({
      state: 'stale', heading: 'Refresh this page', detail: 'The extension was updated while this page was open. Save anything you typed here first.',
      actions: [{ id: 'refresh', label: 'Refresh', main: true, run: () => location.reload() }],
    });
  }

  function stop() {
    if (!alive()) return showStale();
    if (!run) return route();
    run.cancelled = true;
    QuizPanel.show({ state: 'busy', heading: 'Stopping' });
    run.cancel?.();
  }

  // Google lists audio uploads for every Gemini plan. ChatGPT limits them to paid plans, and nothing was found for Claude.
  const HEARS_AUDIO = 'gemini';

  /** Splits the questions so that no message carries more files than the sites take. */
  function batches(questions, extra, own) {
    const out = [[]];
    let pictures = extra;
    questions.forEach((_, i) => {
      if (out.at(-1).length && pictures + own[i].length > PICTURES_PER_MESSAGE) {
        out.push([]);
        pictures = extra;
      }
      out.at(-1).push(i);
      pictures += own[i].length;
    });
    return out;
  }

  const KIND = { radio: '[SINGLE-CHOICE]', checkbox: '[MULTI-SELECT]', text: '[TEXT]', code: '[CODE]', other: '[TEXT]' };

  function buildPrompt(questions, batch, intro, about, service) {
    const recording = (item, prefix, kind, n) => {
      const heard = item.heard[n - 1];
      if (heard.words) return `[${kind} ${n}, what is said: ${heard.words}]`;
      return heard.file && service === HEARS_AUDIO ? `[${kind}: attached file ${heard.file.name}]` : `[${kind} that could not be sent]`;
    };
    const named = (t, prefix, item) =>
      t.replace(/\[(audio|video) (\d+)\]/g, (_, kind, n) => recording(item, prefix, kind, Number(n))).replace(/\[image (\d+)/g, (_, n) => (item.failed.has(Number(n)) ? '[picture that could not be sent' : `[image ${prefix}-${n}`));
    const lines = [...intro];
    const has = type => batch.some(i => questions[i].type === type);
    if (has('code')) lines.push('[CODE]: only the code, as one string.');
    if (has('file')) lines.push(
      '[FILE]: write the complete contents of the file in "content" and a fitting file name in "name". Use only the listed extensions.',
      'If the file must be something only the student can make, such as a screenshot, photo or recording, use "file": null and say in "note" what to make.');
    lines.push(
      'Pictures are attached. "[image Q2-1]" means the attached file named Q2-1. A question may refer to a picture of an earlier question.',
      'Reply with one ```json code block and nothing else, in this form:',
      `{"answers": [{"q": 1, "a": ["A"]}, {"q": 2, "a": ["text"]}${has('file') ? ', {"q": 3, "file": {"name": "report.txt", "content": "..."}}, {"q": 4, "file": null, "note": "..."}' : ''}]}`, '');
    if (about?.text) lines.push('ASSIGNMENT', named(about.text, 'P', about), '');
    for (const i of batch) {
      const q = questions[i];
      lines.push(`Q${i + 1} ${q.type === 'file' ? `[FILE: ${q.file.make.map(e => '.' + e).join(' ')}]` : KIND[q.type]}`, named(q.text, `Q${i + 1}`, q));
      for (const o of q.options) lines.push(`${o.letter}. ${named(o.text, `Q${i + 1}`, q).replace(/\n/g, '\n   ')}`);
      lines.push('');
    }
    return lines.join('\n').trim();
  }

  async function pictures(item, prefix) {
    item.failed = new Set();
    const files = [];
    for (const [n, el] of item.images.entries()) {
      const dataUrl = await X.imageData(el);
      if (dataUrl) files.push({ name: `${prefix}-${n + 1}.png`, dataUrl });
      else item.failed.add(n + 1);
    }
    item.heard = [];
    for (const [n, el] of (item.media || []).entries()) {
      const words = await X.captions(el);
      const audio = words ? null : await X.audioData(el);
      const file = audio && { name: `${prefix}-audio${n + 1}.${audio.ext}`, dataUrl: audio.dataUrl, audio: true };
      item.heard.push({ words, file });
      if (file) files.push(file);
    }
    return files;
  }

  async function suggest(job, questions, intro, about = null) {
    const shared = about ? await pictures(about, 'P') : [];
    const own = [];
    for (const [i, q] of questions.entries()) own.push(await pictures(q, `Q${i + 1}`));
    job.check();
    document.querySelectorAll('.csa-note').forEach(n => n.remove());
    document.querySelectorAll('.csa-suggested').forEach(n => n.classList.remove('csa-suggested'));

    const choice = await QuizSettings.load();
    const services = [choice.service, ...(choice.backup === 'none' ? [] : [choice.backup])];
    const groups = batches(questions, shared.length, own);
    const answers = {}, names = new Set(), problems = [];
    let unconfirmed = false;
    for (const [g, batch] of groups.entries()) {
      const files = [...shared, ...batch.flatMap(i => own[i])];
      const part = groups.length > 1 ? `Message ${g + 1} of ${groups.length}` : undefined;
      let problem = '', got = null;
      for (const service of services) {
        try {
          const prompt = buildPrompt(questions, batch, intro, about, service);
          const reply = await ask(job, service, choice.thinking, prompt, files.filter(f => !f.audio || service === HEARS_AUDIO), part);
          got = X.parseAnswers(reply.text);
          if (got) {
            names.add(SERVICES[service]);
            for (const i of batch) questions[i].unheard = questions[i].heard.filter(m => !m.words && !(m.file && service === HEARS_AUDIO));
            if (choice.thinking && reply.thinking !== 'verified') unconfirmed = true;
            break;
          }
          problem = `${SERVICES[service]} answered, but not in a form that could be read.`;
        } catch (e) {
          job.check();
          problem = e.message;
        }
      }
      if (got) for (const i of batch) answers[i] = got[i + 1];
      else {
        problems.push(problem);
        for (const i of batch) answers[i] = { a: [], file: null, note: problem };
      }
    }
    if (!names.size) throw new Error(problems[0]);
    if (!questions.some(q => q.block.isConnected)) throw new Error('The page changed while the AI was answering.');
    return { answers, name: [...names].join(' and '), unconfirmed };
  }

  const STAGES = { preparing: 1, images_attached: 1, prompt_verified: 1, sent: 2, answering: 2 };

  /** Sends one prompt to a fresh tab of the service and waits for the answer to exactly this task. */
  function ask(job, service, thinking, prompt, images, part) {
    const name = SERVICES[service];
    const taskId = crypto.randomUUID();
    const quiet = m => chrome.runtime.sendMessage(m).catch(() => undefined);
    progress(job, `Opening ${name}`, 1, part);
    return new Promise((resolve, reject) => {
      const end = (fn, value) => {
        clearTimeout(opening);
        clearTimeout(limit);
        chrome.runtime.onMessage.removeListener(listen);
        job.cancel = null;
        fn(value);
      };
      const giveUp = text => { quiet({ type: 'CANCEL_AI', taskId }); end(reject, new Error(text)); };
      const opening = setTimeout(() => giveUp(`${name} did not open. Look at its tab: you may need to sign in.`), 60000);
      const limit = setTimeout(() => giveUp(`${name} took too long to answer.`), 480000);
      const listen = m => {
        if (m.taskId !== taskId) return; // an answer to anything else is not ours
        clearTimeout(opening);
        if (m.type === 'AI_PROGRESS') progress(job, STAGES[m.stage] === 2 ? `${name} is answering` : `Giving ${name} the questions`, STAGES[m.stage] ?? 1, part);
        else if (m.type === 'AI_RESULT') m.error ? end(reject, new Error(m.error)) : end(resolve, { text: String(m.text || ''), thinking: m.thinking });
      };
      chrome.runtime.onMessage.addListener(listen);
      job.cancel = () => giveUp('stopped');
      chrome.runtime.sendMessage({ type: 'ASK_AI', taskId, service, thinking, prompt, images })
        .then(r => { if (r?.error) end(reject, new Error(r.error)); })
        .catch(e => end(reject, e));
    });
  }

  // ─── Filling in ────────────────────────────────────────────────────────────
  const plain = s => s.replace(/[\s\u200b\ufeff]+/g, '');

  async function fillChoice(q, picked) {
    const wanted = new Set(picked.map(o => o.letter));
    // Looked up again each time, because the page may redraw after a click.
    const inputs = () => (q.els.every(e => e.isConnected) ? q.els : [...q.block.querySelectorAll(`input[type="${q.type}"]`)]);
    const right = (input, i) => input.checked === wanted.has(q.options[i]?.letter);
    for (let i = 0; i < q.options.length; i++) {
      const input = inputs()[i];
      if (!input) return false;
      if (!right(input, i) && (q.type === 'checkbox' || !input.checked)) input.click();
      await delay(30);
    }
    return inputs().length === q.options.length && inputs().every(right);
  }

  /** The text in a box. Coursera's editor keeps its grey hint inside the box; that is not something the person wrote. */
  function ownText(box) {
    if (!box.isContentEditable) return (box.value || '').trim();
    const copy = box.cloneNode(true);
    copy.querySelectorAll('[data-slate-placeholder], [contenteditable="false"]').forEach(e => e.remove());
    return copy.textContent.trim();
  }

  /** 'filled', 'kept' when the box holds the person's own words, or 'failed'. */
  async function fillText(box, text) {
    const now = () => ownText(box);
    if (plain(now()) && plain(now()) !== plain(filledByUs.get(box) || '')) return 'kept';
    box.focus({ preventScroll: true });
    if (box.isContentEditable) {
      getSelection().selectAllChildren(box);
      await delay(300); // the editor follows the selection a moment later
      // Coursera's editor keeps its own copy of the text and crashes when the page is changed under it, so it gets a normal paste.
      const data = new DataTransfer();
      data.setData('text/plain', text);
      const taken = !box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
      if (!taken && !box.matches('[data-slate-editor]')) document.execCommand('insertText', false, text);
      await until(() => plain(now()) === plain(text), 2000);
    } else {
      // React notices a value only when it is set through the element's own setter.
      const proto = box instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(box, text);
      box.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
      box.dispatchEvent(new Event('change', { bubbles: true }));
    }
    box.blur();
    if (plain(now()) !== plain(text)) return 'failed';
    filledByUs.set(box, text);
    return 'filled';
  }

  function copyButton(text) {
    return h('button', { type: 'button', onclick: async e => {
      const b = e.currentTarget;
      try { await navigator.clipboard.writeText(text); b.textContent = 'Copied'; } catch { b.textContent = 'Select the text and copy it'; }
    } }, 'Copy');
  }

  function saveButton(file) {
    return h('button', { type: 'button', onclick: () => {
      const url = URL.createObjectURL(new Blob([file.content], { type: 'text/plain;charset=utf-8' }));
      h('a', { href: url, download: file.name }).click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } }, `Download ${file.name}`);
  }

  /** Fills one question and leaves a note on it. Returns whether it is filled in. */
  async function place(q, item, name) {
    const answer = X.checkAnswer(q, item);
    const from = `${name} suggests`;
    let body = [], done = false;
    if (answer.error) body = [h('div', { class: 'csa-text csa-open' }, `Needs you: ${answer.error}`)];
    else if (answer.picked) {
      done = await fillChoice(q, answer.picked);
      body = answer.picked.map(o => h('div', { class: 'csa-text' }, h('span', { class: 'csa-mark' }, `${o.letter}. ${o.text}`)));
      if (done) answer.picked.forEach(o => (o.input.closest('label') || o.input.parentElement)?.classList.add('csa-suggested'));
      else body.push(h('p', { class: 'csa-meta csa-open' }, 'This could not be selected for you. Choose it yourself if you agree.'));
    } else if (answer.file) {
      const { wanted, make } = q.file;
      const convert = wanted.length && !wanted.some(e => make.includes(e));
      body = [
        h('div', { class: 'csa-text' }, 'Draft file ready. Check it, finish it, then upload it yourself.'),
        convert && h('p', { class: 'csa-meta' }, `This part asks for ${wanted.map(e => '.' + e).join(' or ')}. The draft is plain text: finish it in an editor and save it in that format.`),
        h('details', {}, h('summary', {}, 'Read the draft'), h('pre', {}, answer.file.content)),
        saveButton(answer.file), copyButton(answer.file.content),
      ];
    } else {
      const state = q.type === 'text' ? await fillText(q.els[0], answer.text) : 'failed';
      done = state === 'filled';
      const why = q.type === 'code' ? 'Copy the code into the editor yourself.' : state === 'kept' ? 'You already wrote something here, so it was left alone.' : 'This box could not be filled in. Copy the text yourself.';
      body = [h('div', { class: 'csa-text' }, answer.text), !done && h('p', { class: 'csa-meta csa-open' }, why), !done && copyButton(answer.text)];
    }
    const gaps = ((answer.text || answer.file?.content || '').match(/\[YOUR\b/g) || []).length;
    const sent = q.images.length - q.failed.size;
    const missing = q.failed.size + q.unseen + (q.unheard || []).length;
    q.block.append(h('div', { class: 'csa-note', 'data-cqs': '1' },
      h('span', { class: 'csa-from' }, from + (sent ? `, sent with ${many(sent, 'picture')}` : '')), body,
      gaps > 0 && h('p', { class: 'csa-meta csa-open' }, `${many(gaps, 'place')} marked [YOUR ...] for you to complete.`),
      missing > 0 && h('p', { class: 'csa-meta csa-open' }, 'Something in this question, such as a picture, audio or video, could not be sent. Check this one with care.' +
        ((q.unheard || []).some(m => m.file) ? ' Gemini can listen to this recording.' : ''))));
    return done && !gaps && !missing;
  }

  async function finish(questions, { answers, name, unconfirmed }, detail, actions, lines = [], notes = false) {
    const sheet = [];
    for (const [i, q] of questions.entries()) {
      const done = await place(q, answers[i], name);
      sheet.push({ n: i + 1, done, go: () => q.block.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }) });
    }
    const open = sheet.filter(s => !s.done).length;
    QuizPanel.open();
    QuizPanel.show({
      state: 'done',
      heading: open ? `${sheet.length - open} filled in, ${open} ${open === 1 ? 'needs' : 'need'} you` : `All ${sheet.length} filled in`,
      detail, sheet, actions, notes,
      lines: [...lines, unconfirmed && 'Longer thinking could not be confirmed.'].filter(Boolean),
    });
  }

  // ─── Going through all graded work ─────────────────────────────────────────
  async function startQueue() {
    const slug = courseSlug();
    await setQueue({ phase: 'collect', slug, urls: [], index: 0 });
    if (/\/home\/(assignments|grades)/.test(location.pathname)) route();
    else location.href = `https://www.coursera.org/learn/${slug}/home/assignments`;
  }

  async function collect(queue) {
    QuizPanel.show({ state: 'busy', heading: 'Looking for unfinished graded work', actions: [{ id: 'leave', label: 'Stop', run: async () => { await clearQueue(); route(); } }] });
    // The peer assignment and the reviews of classmates are two links of their own.
    const gradedLinks = () => [...document.querySelectorAll('a[href]')].filter(a => /\/(quiz|exam|assignment-submission|peer)\//.test(new URL(a.href).pathname));
    await until(() => gradedLinks().length, 12000);
    await delay(1000);
    if (!(await getQueue())) return;
    const links = gradedLinks();
    const urls = new Set(links.filter(a => !isFinished(a, links)).map(a => a.href));
    if (!urls.size) {
      await clearQueue();
      return QuizPanel.show({ state: 'course', heading: 'No unfinished graded work found', actions: [] });
    }
    await setQueue({ ...queue, phase: 'fill', urls: [...urls], index: 0 });
    location.href = [...urls][0];
  }

  /** Reads the status next to a link: the part of the list that belongs to this link and no other. */
  function isFinished(link, links) {
    let row = link;
    while (row.parentElement && row.parentElement !== document.body && !links.some(l => l.href !== link.href && row.parentElement.contains(l))) row = row.parentElement;
    const icons = [...row.querySelectorAll('svg, img')].map(i => `${i.getAttribute('aria-label') || ''} ${i.getAttribute('alt') || ''} ${i.querySelector?.('title')?.textContent || ''}`);
    const words = [];
    for (const t = document.createTreeWalker(row, NodeFilter.SHOW_TEXT); t.nextNode();) words.push(t.currentNode.nodeValue); // kept apart: "One" + "Passed" is not one word
    const status = `${words.join(' ')} ${icons.join(' ')}`.toLowerCase();
    const reviewed = status.match(/(\d+)\s*(?:\/|of)\s*(\d+)\s*reviewed/);
    if (reviewed) return Number(reviewed[1]) >= Number(reviewed[2]);
    if (/incomplete|not (passed|submitted|completed)|didn.t pass|failed/.test(status)) return false;
    return /\b(completed?|passed|submitted)\b/.test(status);
  }

  async function nextItem() {
    const queue = await getQueue();
    if (!queue || queue.index + 1 >= queue.urls.length) return;
    await setQueue({ ...queue, phase: 'fill', index: queue.index + 1 });
    location.href = queue.urls[queue.index + 1];
  }

  // ─── Start ─────────────────────────────────────────────────────────────────
  chrome.runtime.onMessage.addListener((m, _, reply) => {
    if (m.type === 'PAGE_INFO') reply({ kind: pageKind() });
    else if (m.type === 'OPEN_PANEL') {
      QuizPanel.open();
      reviewSeen = '';
      if (!run) route();
      reply({ ok: true });
    }
  });

  // Coursera changes pages without reloading, so the address is watched.
  let seen = '';
  let updating = false;
  chrome.runtime.sendMessage({ type: 'CHECK_VERSION' }).then(r => {
    // One page reload per version, so a folder that will not load cannot make the page reload for ever.
    if (!r?.updating || sessionStorage.getItem('csaUpdate') === r.updating) return;
    updating = true;
    sessionStorage.setItem('csaUpdate', r.updating);
    setTimeout(() => location.reload(), 2500);
  }).catch(() => undefined);
  const watch = setInterval(() => {
    if (!alive()) {
      clearInterval(watch);
      if (run) run.cancelled = true;
      return pageKind() === 'none' || updating ? undefined : showStale();
    }
    if (run || updating) return;
    if (location.href === seen) return pageKind() === 'review' ? showReview() : undefined;
    seen = location.href;
    reviewSeen = '';
    route();
  }, 700);
})();
