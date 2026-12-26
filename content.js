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

  // The queue survives page changes: { phase: 'collect' | 'fill' | 'review', slug, urls, index, newTabs }
  const queueKey = (slug = courseSlug()) => `quizQueue:${slug || ''}`;
  const getQueue = async (slug = courseSlug()) => {
    const key = queueKey(slug);
    return (await chrome.storage.local.get(key))[key] || null;
  };
  const setQueue = quizQueue => chrome.storage.local.set({ [queueKey(quizQueue?.slug || courseSlug())]: quizQueue });
  const clearQueue = (slug = courseSlug()) => chrome.storage.local.remove(queueKey(slug));

  function itemKey(url) {
    const p = new URL(url, location.origin).pathname.replace(/\/+$/, '');
    if (/\/peer\/.+\/(give-feedback|review-next|review)(\/|$)/.test(p)) return p.replace(/\/(give-feedback|review-next|review).*$/, '/$1');
    const peer = p.match(/(\/peer\/[^/]+(?:\/[^/]+)?)/);
    if (peer) return peer[1];
    const quiz = p.match(/(\/(?:quiz|exam|assignment-submission)\/[^/]+)/);
    return quiz ? quiz[1] : p;
  }

  const matchesQueue = queue => {
    const target = queue?.urls?.[queue.index];
    return !!target && (target === location.href || itemKey(target) === itemKey(location.href));
  };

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

  let strayTarget = '';
  let strayHops = 0;

  async function route() {
    if (run) return;
    const kind = pageKind();
    const queue = await getQueue();
    if (kind === 'none') return QuizPanel.show(null);
    if (queue?.phase === 'fill' && matchesQueue(queue)) {
      strayHops = 0;
      if (/\/supplement\//.test(location.pathname)) return completeReading(queue);
      if (/\/lecture\//.test(location.pathname)) return completeVideo(queue);
      if (/\/coach\//.test(location.pathname)) return completeCoach(queue);
    }
    if (queue?.auto && queue.phase === 'fill' && queue.slug === courseSlug() && queue.urls?.[queue.index] && !matchesQueue(queue)) {
      const target = queue.urls[queue.index];
      strayHops = strayTarget === target ? strayHops + 1 : 1;
      strayTarget = target;
      if (strayHops <= 3) {
        location.href = target;
        return;
      }
    }
    if (kind === 'quiz') {
      if (queue?.phase === 'fill' && matchesQueue(queue)) return answerQuiz(queue);
      return showQuiz(queue);
    }
    if (kind === 'assignment') return showAssignment();
    if (kind === 'review') {
      if (queue?.phase === 'fill' && matchesQueue(queue)) return reviewPeer(queue);
      return showReview(queue);
    }
    if (queue?.phase === 'collect' && /\/home\/(assignments|grades)/.test(location.pathname)) return collect(queue);
    return showCourse([
      { id: 'all-tabs', label: 'Draft all in new tabs', run: () => startQueue({ newTabs: true }) },
      { id: 'all', label: 'Go through graded work', run: () => startQueue() },
    ]);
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
    const autoBtn = { id: 'all-auto', label: 'Attempt & submit all automatically', main: true, run: () => startQueue({ auto: true }) };
    const more = { label: 'Draft with AI', actions: drafting };
    const small = false;
    if (!known?.items.length) {
      return QuizPanel.show({
        state: 'course', heading: 'See what is left', detail: 'Your Grades page lists every graded item. The panel turns it into a short list with due dates.', small, more,
        actions: [autoBtn, !onGrades && { id: 'grades', label: 'Open Grades', run: () => { location.href = grades; } }].filter(Boolean),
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
      actions: [left.length && autoBtn, !onGrades && { id: 'grades', label: 'Check Grades again', run: () => { location.href = grades; } }].filter(Boolean),
    });
  }

  // ─── Quizzes ───────────────────────────────────────────────────────────────
  let quizSeenCount = -1;

  async function showQuiz(queue, extra = {}) {
    const here = location.href;
    await until(() => X.findQuestions().length || isLockedPage() || location.href !== here, 6000);
    if (run || location.href !== here) return;
    if (isLockedPage()) return showLocked(queue);
    const found = X.findQuestions();
    quizSeenCount = found.length;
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
      actions: [
        { id: 'answer', label: 'Suggest answers', main: true, run: () => answerQuiz(queue) },
        !queue && { id: 'all-auto', label: 'Attempt & submit all automatically', run: () => startQueue({ auto: true }) },
        ...queueActions(queue),
      ].filter(Boolean),
      ...extra,
    });
  }

  const queueActions = queue => !queue || queue.phase === 'collect' ? [] : [
    queue.index + 1 < queue.urls.length && { id: 'next', label: `Next item (${queue.index + 2} of ${queue.urls.length})`, run: nextItem },
    { id: 'leave', label: 'Leave the list', run: async () => { await clearQueue(); route(); } },
  ].filter(Boolean);

  async function completeQueueItem(queue) {
    const latest = await getQueue();
    const isListed = queue?.phase === 'fill' && latest?.phase === 'fill' && latest.index === queue.index;
    const active = isListed ? { ...latest, phase: 'review' } : await getQueue();
    if (isListed) await setQueue(active);
    const hasNext = !!(isListed && active.index + 1 < active.urls.length);
    const openingNext = !!(isListed && active.newTabs && hasNext);
    if (isListed && active.newTabs && !hasNext) await clearQueue();
    const actions = openingNext
      ? [{ id: 'leave', label: 'Stop opening tabs', run: async () => { await clearQueue(); route(); } }]
      : queueActions(isListed ? active : null).map((a, i) => ({ ...a, main: i === 0 && a.id === 'next' }));
    const note = openingNext ? `Opened item ${active.index + 2} of ${active.urls.length} in a new tab.` : '';
    return { active, openingNext, actions, note };
  }

  async function answerQuiz(queue) {
    await work(async job => {
      const isAuto = !!(queue?.auto && queue?.phase === 'fill' && matchesQueue(queue));
      quizSeenCount = 0;
      progress(job, 'Reading the quiz', 0);
      await until(() => X.findQuestions().length || isLockedPage() || (isAuto && findStartButton()), 4000);
      if (isLockedPage()) return handleLocked(queue, job, isAuto);
      if (!X.findQuestions().length) {
        if (!isAuto) findStartButton()?.click();
        progress(job, 'Opening the quiz', 0, isAuto ? 'Starting the quiz automatically.' : 'If Coursera asks you to confirm the start, do that on the page.');
        let lastClick = 0;
        await until(() => {
          if (job.cancelled || X.findQuestions().length || isLockedPage()) return true;
          if (isAuto && Date.now() - lastClick > 1500) {
            const dialog = [...document.querySelectorAll('[role="dialog"], [role="alertdialog"], [aria-modal="true"]')].find(d => d.getClientRects().length > 0);
            if (dialog) {
              for (const cb of dialog.querySelectorAll('input[type="checkbox"]')) if (!cb.checked && !cb.disabled) cb.click();
              const btn = [...dialog.querySelectorAll('button, [role="button"]')]
                .find(b => isEnabled(b) && /^(yes, )?(start|continue|resume|begin|confirm|attempt|proceed|open)\b/i.test(b.innerText.replace(/\s+/g, ' ').trim()));
              if (btn) { btn.click(); lastClick = Date.now(); return false; }
            }
            const boxes = [...document.querySelectorAll('input[type="checkbox"]')].filter(cb => !cb.closest('nav, aside, [role="navigation"], [data-cqs]') && cb.getClientRects().length > 0 && !cb.checked && !cb.disabled && isTopmost(cb));
            for (const cb of boxes) cb.click();
            const start = findStartButton();
            if (start) { start.click(); lastClick = Date.now(); }
          }
          return false;
        }, 60000);
      }
      job.check();
      if (isLockedPage()) return handleLocked(queue, job, isAuto);
      await delay(800); // the page may still be drawing the last questions
      seen = location.href;
      const found = X.findQuestions();
      if (!found.length) throw new Error('No questions were found. If the quiz needs a new attempt, start it yourself first.');
      quizSeenCount = found.length;
      const questions = found.map(f => X.question(f, found.map(x => x.block)));
      const result = await suggest(job, questions, quizIntro());
      if (isAuto) {
        const open = await finish(questions, result, 'Submitting this quiz automatically.', queueActions(queue));
        if (open === 0) {
          progress(job, 'Submitting the quiz', 3);
          if (await submitCurrent(job, 'quiz')) {
            await delay(1200);
            job.check();
            return advanceAutoQueue(queue);
          }
        }
        autoDoneUrl = location.href;
        seen = location.href;
        await setQueue({ ...queue, phase: 'review' });
        return QuizPanel.show({
          state: 'done',
          heading: open ? `${questions.length - open} filled in, ${open} ${open === 1 ? 'needs' : 'need'} you` : 'Could not submit automatically',
          detail: 'Finish and submit this quiz yourself, or skip to the next item.',
          actions: [...queueActions(queue), { id: 'answer', label: 'Suggest again', run: () => answerQuiz(null) }],
        });
      }
      const { active, openingNext, actions, note } = await completeQueueItem(queue);
      await finish(questions, result, 'Check each one against what you know. ' + RULE, [
        ...actions,
        { id: 'answer', label: 'Suggest again', run: () => answerQuiz(null) },
      ], [note].filter(Boolean));
      if (openingNext) await advanceNewTab(active);
    });
  }

  const isTopmost = el => {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    if (r.top < 0 || r.bottom > innerHeight || r.left < 0 || r.right > innerWidth) return true;
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !hit || el.contains(hit) || hit.contains(el);
  };

  /** Finds the button that starts or resumes an unstarted quiz/assignment cover page or modal. */
  function findStartButton() {
    for (const root of [document.body, scopeRoot()]) {
      const btn = [...root.querySelectorAll('button, a, [role="button"]')]
        .filter(b => !b.closest('nav, aside, [role="navigation"], [data-cqs]') && isEnabled(b) && isTopmost(b))
        .find(b => /^(yes, )?(start|continue|resume|begin|confirm|attempt|proceed)( (the |this |your |new )?(quiz|exam|assignment|assessment|attempt|test))?$/i.test(b.innerText.replace(/\s+/g, ' ').trim()));
      if (btn) return btn;
    }
    return null;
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

  let assignmentSeenCount = -1;

  async function showAssignment(auto = true) {
    const here = location.href;
    await until(() => X.assignment().parts.length || location.href !== here, 5000);
    if (run || location.href !== here) return;
    const a = X.assignment();
    assignmentSeenCount = a.parts.length;
    const queue = await getQueue();
    // On the list, the assignment opens its form and drafts once by itself, as a quiz does.
    const listed = auto && queue?.phase === 'fill' && matchesQueue(queue);
    if (!a.parts.length) {
      if (isLockedPage()) {
        if (listed && queue?.auto) return work(job => handleLocked(queue, job, true));
        return showLocked(queue);
      }
      await rememberInstructions(a.intro);
      const form = /\/peer\/[^/]+\/[^/]+\/?$/.test(location.pathname) && location.pathname.replace(/\/?$/, '/submit');
      const subTab = !form && [...document.querySelectorAll('[role="tab"]')].find(t => /my submission/i.test(t.innerText) && t.getAttribute('aria-selected') !== 'true');
      if (listed && form) { location.href = form; return; }
      if (listed && subTab) { subTab.click(); return; }
      return QuizPanel.show({
        state: 'instructions', heading: 'Instructions read', detail: 'Open the tab where you hand in your work to draft it.',
        lines: a.images.length ? [`${many(a.images.length, 'picture')} on this page cannot be kept. Describe what matters in your notes.`] : [],
        actions: [
          form && { id: 'form', label: 'Open my submission', main: true, run: () => { location.href = form; } },
          !queue && { id: 'all-auto', label: 'Attempt & submit all automatically', run: () => startQueue({ auto: true }) },
          ...queueActions(queue),
        ].filter(Boolean),
      });
    }
    if (listed) {
      const blankSelect = el => el.tagName === 'SELECT' ? !el.value : (!!el.querySelector('.cds-input-placeholder') || /^(select|choose)\b/i.test(el.textContent.trim()));
      const fillable = p => (p.type === 'text' && (!ownText(p.els[0]) || hasPlaceholders(ownText(p.els[0])))) || (p.type === 'select' && blankSelect(p.els[0])) || p.type === 'file' || p.type === 'code';
      if (a.parts.some(fillable)) return draftAssignment(queue);
      if (queue.auto) return advanceAutoQueue(queue);
      await setQueue({ ...queue, phase: 'review' });
      if (queue.newTabs && queue.index + 1 < queue.urls.length) await advanceNewTab(queue);
      else if (queue.newTabs) await clearQueue();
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
      actions: [
        { id: 'answer', label: 'Write a draft', main: true, run: () => draftAssignment(null) },
        !queue && { id: 'all-auto', label: 'Attempt & submit all automatically', run: () => startQueue({ auto: true }) },
        ...queueActions(queue),
      ].filter(Boolean),
    });
  }

  async function draftAssignment(queue = null) {
    await work(async job => {
      progress(job, 'Reading the assignment', 0);
      const a = X.assignment();
      assignmentSeenCount = a.parts.length;
      const known = await rememberedInstructions();
      const notes = QuizPanel.notes();
      const about = { images: a.images, media: a.media, unseen: a.unseen, text: a.intro };
      const intro = [
        'Write a complete, submission-ready response for every part of the assignment below, in clean prose ready to hand in after review.',
        'NEVER use bracket placeholders, blanks, or fill-in-the-blank templates such as [YOUR ...], [INSERT ...], [CHOOSE ...], [NAME], or [...].',
        'If a prompt asks about your own organization, unit, role, numbers, or experience and the student notes do not specify one, choose one realistic, concrete example (specific organization, unit, headcount, roles, and details) and keep that same example consistent across every question.',
        '[TEXT]: the full, final-style text for that part, as one string with no brackets or placeholders.',
        'Follow any length limit and grading criteria you are given.',
        known && known !== a.intro ? `\nINSTRUCTIONS\n${known}` : '',
        notes ? `\nTHE STUDENT'S OWN NOTES\n${notes}` : '',
      ].filter(Boolean);
      const parts = a.parts.filter(p => p.type !== 'link');
      const links = a.parts.length - parts.length;
      const result = parts.length ? await suggest(job, parts, intro, about) : { answers: {}, name: '' };
      const isAuto = !!(queue?.auto && queue?.phase === 'fill' && matchesQueue(queue));
      if (isAuto) {
        const open = await finish(parts, result, 'Submitting this assignment automatically.', queueActions(queue), [], true);
        if (open === 0 && links === 0) {
          progress(job, 'Submitting the assignment', 3);
          if (await submitCurrent(job, 'assignment')) {
            await delay(1200);
            job.check();
            return advanceAutoQueue(queue);
          }
        }
        autoDoneUrl = location.href;
        seen = location.href;
        await setQueue({ ...queue, phase: 'review' });
        return QuizPanel.show({
          state: 'done',
          heading: open + links ? `${parts.length - open} filled in, ${open + links} ${open + links === 1 ? 'needs' : 'need'} you` : 'Could not submit automatically',
          detail: 'Finish and submit this assignment yourself, or skip to the next item.',
          actions: [...queueActions(queue), { id: 'answer', label: 'Draft again', run: () => draftAssignment(null) }],
          notes: true,
        });
      }
      const { active, openingNext, actions, note } = await completeQueueItem(queue);
      await finish(parts, result, 'Use it to plan, then write your own. ' + RULE, [
        ...actions,
        { id: 'answer', label: 'Draft again', run: () => draftAssignment(null) },
      ], [
        'This is a draft and nothing has been submitted. Review and edit it to reflect your own work, then submit it yourself.',
        'Coursera may show a notice that text was pasted.',
        links && `${many(links, 'link')} for you to add yourself.`,
        note,
      ], true);
      if (openingNext) await advanceNewTab(active);
    });
  }

  // ─── Reviewing classmates ──────────────────────────────────────────────────
  let reviewSeen = '';
  let reviewDrafted = '';

  const reviewFields = () => X.findQuestions().filter(f => ['radio', 'checkbox', 'text'].includes(f.type));
  const reviewsLeftCount = () => {
    const m = scopeRoot().innerText.match(/\b(\d+)\s+left\s+to\s+complete\b/i);
    return m ? Number(m[1]) : null;
  };
  const reviewsLeft = () => scopeRoot().innerText.match(/\b\d+\s+left\s+to\s+complete\b/i)?.[0] || '';
  const startReviewButton = () => [...X.main().querySelectorAll('button, a, [role="button"]')]
    .find(b => b.getClientRects().length && /^(start reviewing|continue reviewing|review next)$/i.test(b.innerText.trim()));

  function reviewSignature() {
    const fields = reviewFields();
    const header = document.querySelector('.rc-PeerSubmissionHeader h2')?.innerText?.trim() || '';
    const body = [...document.querySelectorAll('.rc-SubmissionBody h3, .rc-SubmissionPartView .scrollable')]
      .map(el => el.innerText.trim().slice(0, 60)).join('|');
    return JSON.stringify([location.href, fields.length, header, body, reviewsLeft()]);
  }

  async function showReview(queue = null) {
    const sig = reviewSignature();
    if (run || sig === reviewSeen || pageKind() !== 'review') return;
    const here = location.href;
    if (!reviewFields().length && !startReviewButton()) {
      await until(() => reviewFields().length || startReviewButton() || location.href !== here, 5000);
      if (run || location.href !== here || pageKind() !== 'review') return;
    }
    const activeQueue = queue ?? await getQueue();
    if (run || location.href !== here || pageKind() !== 'review') return;
    const nextSig = reviewSignature();
    if (nextSig === reviewDrafted) { reviewSeen = nextSig; return; }
    reviewSeen = nextSig;
    document.querySelectorAll('.csa-note').forEach(n => n.remove());
    document.querySelectorAll('.csa-suggested').forEach(n => n.classList.remove('csa-suggested'));
    const fields = reviewFields();
    if (fields.length && sessionStorage.getItem('csaReviewAuto')) {
      sessionStorage.removeItem('csaReviewAuto');
      return reviewPeer(activeQueue);
    }
    const left = reviewsLeft();
    if (!fields.length) {
      const start = startReviewButton();
      return QuizPanel.show({
        state: 'ready',
        heading: left ? `Peer review (${left})` : 'Review classmates',
        detail: start ? 'Open a classmate’s work and draft scores and feedback.' : 'No classmate submission is open to review.',
        choice: !!start,
        notes: !!start,
        actions: [
          start && { id: 'answer', label: 'Start & suggest review', main: true, run: () => reviewPeer(activeQueue) },
          !activeQueue && { id: 'all-auto', label: 'Attempt & submit all automatically', run: () => startQueue({ auto: true }) },
          ...queueActions(activeQueue),
        ].filter(Boolean),
      });
    }
    const choices = fields.filter(f => f.type === 'radio' || f.type === 'checkbox').length;
    const comments = fields.length - choices;
    const summary = [choices && many(choices, 'rubric'), comments && many(comments, 'comment box')].filter(Boolean).join(', ');
    QuizPanel.show({
      state: 'ready',
      heading: left ? `Peer review (${left})` : 'Draft this peer review',
      detail: summary ? `It asks for ${summary}.` : undefined,
      choice: true,
      notes: true,
      actions: [
        { id: 'answer', label: 'Suggest review', main: true, run: () => reviewPeer(activeQueue) },
        !activeQueue && { id: 'all-auto', label: 'Attempt & submit all automatically', run: () => startQueue({ auto: true }) },
        ...queueActions(activeQueue),
      ].filter(Boolean),
    });
  }

  async function reviewPeer(queue = null) {
    await work(async job => {
      const isAuto = !!(queue?.auto && queue?.phase === 'fill' && matchesQueue(queue));
      const maxReviews = 3;
      let reviewDone = isAuto ? (queue.reviewDone || 0) : 0;
      while (true) {
        if (isAuto && (reviewDone >= maxReviews || reviewsLeftCount() === 0)) return advanceAutoQueue(queue);
        progress(job, isAuto ? `Reading peer ${reviewDone + 1} of ${maxReviews}` : 'Reading the submission', 0);
        if (!(await until(() => reviewFields().length, 3000))) {
          const btn = startReviewButton();
          if (btn) {
            sessionStorage.setItem('csaReviewAuto', '1');
            btn.click();
            progress(job, 'Opening a classmate’s work', 0);
            await until(() => job.cancelled || reviewFields().length, 15000);
          }
        }
        sessionStorage.removeItem('csaReviewAuto');
        job.check();
        await delay(800);
        const found = reviewFields();
        if (!found.length) {
          if (isAuto && (reviewsLeftCount() === 0 || reviewDone > 0)) return advanceAutoQueue(queue);
          throw new Error('No peer submission or rubric was found to review.');
        }
        const questions = found.map(f => X.question(f, found.map(x => x.block)));
        const header = document.querySelector('.rc-PeerSubmissionHeader h2')?.innerText?.trim() || '';
        const body = document.querySelector('.rc-SubmissionBody');
        const links = body ? [...body.querySelectorAll('a[href]')]
          .filter(a => a.hasAttribute('download') || /\.(csv|tsv|xlsx?|docx?|pdf|pptx?|zip|ipynb|txt|json|py|r)(\?|$)/i.test(a.href))
          .map(a => a.innerText.trim() || a.href.split('/').pop().split('?')[0]) : [];
        const notes = QuizPanel.notes();
        const about = header ? { images: [], media: [], unseen: 0, text: `Submission title: ${header}` } : null;
        const intro = [
          'You are reviewing a classmate\'s Coursera peer-graded assignment using the prompts and rubric criteria below.',
          'Read the classmate\'s response for each prompt carefully, choose the rubric score that best matches the criteria, and write specific, constructive feedback.',
          '[SINGLE-CHOICE]: exactly one letter matching the best rubric score.',
          '[MULTI-SELECT]: every matching letter.',
          '[TEXT]: 3 to 5 sentences of specific, constructive feedback referencing what the classmate wrote, strengths, and any gaps or suggestions. Never use bracket placeholders such as [YOUR ...].',
          links.length ? `The submission links to files that could not be opened: ${[...new Set(links)].slice(0, 4).join(', ')}.` : '',
          notes ? `\nTHE REVIEWER'S OWN NOTES\n${notes}` : '',
        ].filter(Boolean);
        const result = await suggest(job, questions, intro, about);
        if (!isAuto) {
          const { active, openingNext, actions, note } = await completeQueueItem(queue);
          const left = reviewsLeft();
          seen = location.href;
          reviewDrafted = reviewSeen = reviewSignature();
          await finish(questions, result, 'Check every score and comment, then click Submit Review yourself.', [
            ...actions,
            { id: 'answer', label: 'Suggest again', run: () => reviewPeer(null) },
          ], [
            'Nothing has been submitted. Review the scores and feedback, then click Submit Review yourself.',
            left && `${left}. After submitting, the next classmate will load here.`,
            links.length && `The AI could not open ${many(links.length, 'linked file')}.`,
            note,
          ].filter(Boolean), true);
          if (openingNext) await advanceNewTab(active);
          return;
        }
        const open = await finish(questions, result, `Submitting review ${reviewDone + 1} of ${maxReviews} automatically.`, queueActions(queue));
        if (open > 0) {
          autoDoneUrl = location.href;
          seen = location.href;
          reviewDrafted = reviewSeen = reviewSignature();
          await setQueue({ ...queue, phase: 'review' });
          return QuizPanel.show({
            state: 'done',
            heading: `${questions.length - open} filled in, ${open} ${open === 1 ? 'needs' : 'need'} you`,
            detail: 'Finish and submit this peer review yourself, or skip to the next item.',
            actions: [...queueActions(queue), { id: 'answer', label: 'Suggest again', run: () => reviewPeer(null) }],
            notes: true,
          });
        }
        const prevSig = reviewSignature();
        const nextDone = reviewDone + 1;
        const latest = await getQueue();
        if (latest) await setQueue({ ...latest, phase: 'fill', reviewDone: nextDone });
        progress(job, `Submitting review ${nextDone} of ${maxReviews}`, 3);
        if (!(await submitCurrent(job, 'review'))) {
          autoDoneUrl = location.href;
          seen = location.href;
          reviewDrafted = reviewSeen = reviewSignature();
          await setQueue({ ...queue, phase: 'review' });
          return QuizPanel.show({
            state: 'done',
            heading: 'Could not submit review automatically',
            detail: 'Click Submit Review yourself, then continue.',
            actions: [...queueActions(queue), { id: 'answer', label: 'Suggest again', run: () => reviewPeer(null) }],
          });
        }
        await until(() => job.cancelled || reviewsLeftCount() === 0 || reviewSignature() !== prevSig, 15000);
        job.check();
        await delay(600);
        document.querySelectorAll('.csa-note').forEach(n => n.remove());
        document.querySelectorAll('.csa-suggested').forEach(n => n.classList.remove('csa-suggested'));
        reviewDone = nextDone;
        if (reviewDone >= maxReviews || reviewsLeftCount() === 0 || (!reviewFields().length && !startReviewButton())) {
          return advanceAutoQueue({ ...queue, reviewDone });
        }
      }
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
    if (job.cancelled) {
      await clearQueue();
      return route();
    }
    const queue = await getQueue();
    if (pageKind() === 'review') { seen = location.href; reviewSeen = reviewSignature(); }
    const again = pageKind() === 'assignment' ? () => showAssignment(false)
      : pageKind() === 'review' ? () => { reviewSeen = ''; reviewDrafted = ''; showReview(queue); }
        : async () => showQuiz(await getQueue());
    const skip = queue?.newTabs && queue.phase === 'fill' && queue.index + 1 < queue.urls.length;
    QuizPanel.show({
      state: 'failed', heading: 'Nothing was filled in', detail: failure.message, choice: true,
      actions: [
        { id: 'back', label: 'Try again', main: true, run: again },
        skip && { id: 'next', label: `Open next (${queue.index + 2} of ${queue.urls.length})`, run: async () => { await advanceNewTab(queue); route(); } },
        queue && { id: 'leave', label: 'Stop list', run: async () => { await clearQueue(); route(); } },
      ].filter(Boolean),
    });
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
    if (!run) return clearQueue().then(route);
    run.cancelled = true;
    QuizPanel.show({ state: 'busy', heading: 'Stopping' });
    clearQueue().catch(() => undefined);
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

  const KIND = { radio: '[SINGLE-CHOICE]', checkbox: '[MULTI-SELECT]', select: '[SINGLE-CHOICE]', text: '[TEXT]', code: '[CODE]', other: '[TEXT]' };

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
    if (has('code')) lines.push('[CODE]: return the complete runnable code (filling any ___ blanks and keeping required output) as one string, with no markdown code fences.');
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
    await loadDropdownOptions(job, questions);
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
      const giveUp = (text, close = false) => { quiet({ type: 'CANCEL_AI', taskId, close }); end(reject, new Error(text)); };
      const opening = setTimeout(() => giveUp(`${name} did not open. Look at its tab: you may need to sign in.`), 60000);
      const limit = setTimeout(() => giveUp(`${name} took too long to answer.`), 480000);
      const listen = m => {
        if (m.taskId !== taskId) return; // an answer to anything else is not ours
        clearTimeout(opening);
        if (m.type === 'AI_PROGRESS') progress(job, STAGES[m.stage] === 2 ? `${name} is answering` : `Giving ${name} the questions`, STAGES[m.stage] ?? 1, part);
        else if (m.type === 'AI_RESULT') m.error ? end(reject, new Error(m.error)) : end(resolve, { text: String(m.text || ''), thinking: m.thinking });
      };
      chrome.runtime.onMessage.addListener(listen);
      job.cancel = () => giveUp('stopped', true);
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

  const hasPlaceholders = text => /\[(?:YOUR|CHOOSE|INSERT)\b[^\]]*\]/.test(text);

  /** 'filled', 'kept' when the box holds the person's own words, or 'failed'. */
  async function fillText(box, text) {
    const now = () => ownText(box);
    const existing = now();
    if (plain(existing) && plain(existing) !== plain(filledByUs.get(box) || '') && !hasPlaceholders(existing)) return 'kept';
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

  async function fillCode(editor, text, starter = '') {
    const readCode = () => X.editorText(editor).trim();
    const existing = readCode();
    if (plain(existing) && plain(existing) !== plain(starter) && plain(existing) !== plain(filledByUs.get(editor) || '') && !/___|TODO|your code/i.test(existing)) return 'kept';
    const cmContent = editor.querySelector('.cm-content[contenteditable="true"]');
    if (cmContent) {
      const state = await fillText(cmContent, text);
      if (state === 'filled') filledByUs.set(editor, text);
      return state;
    }
    const ta = editor.querySelector('textarea.inputarea, textarea');
    if (!ta) return 'failed';
    ta.focus({ preventScroll: true });
    const mac = /Mac|iPhone|iPad/i.test(navigator.platform);
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', code: 'KeyA', keyCode: 65, ctrlKey: !mac, metaKey: mac, bubbles: true, cancelable: true }));
    await delay(80);
    const data = new DataTransfer();
    data.setData('text/plain', text);
    ta.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    await until(() => plain(readCode()) === plain(text), 1500);
    if (plain(readCode()) !== plain(text)) return 'failed';
    filledByUs.set(editor, text);
    return 'filled';
  }

  function optionLabel(o) {
    const clone = o.cloneNode(true);
    clone.querySelectorAll('svg, title, .cds-selectOption-icon, .screenreader-only, .rc-A11yScreenReaderOnly, [data-testid="visually-hidden"]').forEach(n => n.remove());
    return clone.textContent.replace(/\s+/g, ' ').trim();
  }

  async function closeDropdown() {
    const roots = [...document.querySelectorAll('[role="listbox"]')].map(l => l.closest('.MuiPopover-root, [role="presentation"]') || l);
    for (const r of roots.reverse()) {
      const bd = r.querySelector?.(':scope > div[aria-hidden="true"], .MuiModal-backdrop, .cds-180');
      if (bd) {
        bd.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }));
        bd.click();
      }
      r.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    }
    if (roots.length) await until(() => !document.querySelector('[role="listbox"]'), 600, 50);
  }

  async function openDropdown(btn) {
    await closeDropdown();
    btn.scrollIntoView({ block: 'center' });
    btn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }));
    btn.click();
    return until(() => [...document.querySelectorAll('[role="listbox"]')].find(l => l.getClientRects().length > 0 && l.querySelector('[role="option"], li')), 1500, 50);
  }

  async function loadDropdownOptions(job, questions) {
    for (const q of questions) {
      if (q.type !== 'select' || q.options.length || !q.els[0] || q.els[0].tagName === 'SELECT') continue;
      job.check();
      const listbox = await openDropdown(q.els[0]);
      if (listbox) {
        const opts = [...listbox.querySelectorAll('[role="option"], li')].filter(o =>
          o.getAttribute('aria-disabled') !== 'true' &&
          !((o.getAttribute('data-value') ?? '') === '' && /^\s*(select|choose)\b/i.test(optionLabel(o)))
        );
        q.options = opts.map((o, i) => ({
          letter: String.fromCharCode(65 + i),
          value: o.getAttribute('data-value') ?? '',
          text: optionLabel(o) || '[empty option]',
          index: i,
        }));
      }
      await closeDropdown();
    }
  }

  async function fillSelect(q, opt) {
    const el = q.els[0];
    if (!el?.isConnected) return false;
    if (el.tagName === 'SELECT') {
      const target = [...el.options].find(o => o === opt.input || (opt.value && o.value === opt.value) || plain(o.textContent) === plain(opt.text));
      if (!target) return false;
      el.value = target.value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return el.value === target.value;
    }
    const listbox = await openDropdown(el);
    if (!listbox) return false;
    const opts = [...listbox.querySelectorAll('[role="option"], li')].filter(o =>
      o.getAttribute('aria-disabled') !== 'true' &&
      !((o.getAttribute('data-value') ?? '') === '' && /^\s*(select|choose)\b/i.test(optionLabel(o)))
    );
    const target = (opt.index !== undefined && opts[opt.index] && plain(optionLabel(opts[opt.index])) === plain(opt.text) ? opts[opt.index] : null)
      || opts.find(o => (opt.value && o.getAttribute('data-value') === opt.value) || plain(optionLabel(o)) === plain(opt.text));
    if (!target) { await closeDropdown(); return false; }
    target.click();
    await until(() => el.getAttribute('aria-expanded') !== 'true' && !document.querySelector('[role="listbox"]'), 1200, 50);
    return plain(el.textContent).includes(plain(opt.text));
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
      done = q.type === 'select' ? await fillSelect(q, answer.picked[0]) : await fillChoice(q, answer.picked);
      body = answer.picked.map(o => h('div', { class: 'csa-text' }, h('span', { class: 'csa-mark' }, `${o.letter}. ${o.text}`)));
      if (done) {
        if (q.type === 'select') (q.els[0].closest('.rc-FillableBlank, .cds-select-field-root') || q.els[0]).classList.add('csa-suggested');
        else answer.picked.forEach(o => (o.input.closest('label') || o.input.parentElement)?.classList.add('csa-suggested'));
      }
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
      const state = q.type === 'code' ? await fillCode(q.els[0], answer.text, q.starter)
        : q.type === 'text' ? await fillText(q.els[0], answer.text) : 'failed';
      done = state === 'filled';
      const why = state === 'kept' ? 'You already wrote something here, so it was left alone.' : q.type === 'code' ? 'This code editor could not be filled in. Copy the code yourself.' : 'This box could not be filled in. Copy the text yourself.';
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
    return open;
  }

  // ─── Locked modules & prior items ──────────────────────────────────────────
  function isLockedPage() {
    if (X.findQuestions().length) return false;
    const root = document.querySelector('[data-testid="course-frame-content"]') || X.main();
    const txt = (root?.innerText || '').toLowerCase();
    return /this item is locked until you complete|you still have some learning to complete/.test(txt);
  }

  function priorModuleItems() {
    const itemRe = /\/(lecture|supplement|coach|assignment-submission|quiz|exam|peer)\//;
    const currentKey = itemKey(location.href);
    const allLinks = [...document.querySelectorAll('a[href*="/learn/"]')].filter(a => itemRe.test(new URL(a.href).pathname));
    const idx = allLinks.findIndex(a => itemKey(a.href) === currentKey);
    if (idx <= 0) return [];
    const prior = [];
    const seenKeys = new Set([currentKey]);
    for (const a of allLinks.slice(0, idx)) {
      const url = a.href;
      const k = itemKey(url);
      if (seenKeys.has(k)) continue;
      seenKeys.add(k);
      const label = (a.getAttribute('aria-label') || a.innerText || '').toLowerCase();
      const done = !/\bnot (passed|submitted|completed)\b/.test(label) && /\b(completed?|passed|submitted)\b/.test(label);
      if (done || /\blocked\b/.test(label)) continue;
      const path = new URL(url).pathname;
      const kind = /\/supplement\//.test(path) ? 'reading'
        : /\/lecture\//.test(path) ? 'video'
        : /\/coach\//.test(path) ? 'coach'
        : /\/(quiz|exam|assignment-submission)\//.test(path) ? 'quiz'
        : 'other';
      const title = a.getAttribute('aria-label')?.split(',')[1]?.trim() || a.innerText.split('\n')[0].trim();
      prior.push({ url, kind, title });
    }
    return prior;
  }

  async function loadPriorItems(job = null) {
    await until(() => job?.cancelled || priorModuleItems().length > 0 || document.querySelectorAll('a[href*="/learn/"]').length > 4, 5000);
    if (job?.cancelled) return [];
    let prior = priorModuleItems();
    if (!prior.length) {
      const outlineBtn = [...document.querySelectorAll('button')].find(b => isEnabled(b) && /expand course outline|open course outline/i.test(b.getAttribute('aria-label') || b.innerText));
      if (outlineBtn) { outlineBtn.click(); await delay(400); }
      const collapsed = [...document.querySelectorAll('button[aria-expanded="false"]')].filter(b => isEnabled(b) && /module|week|topic/i.test(b.getAttribute('aria-label') || b.innerText));
      for (const b of collapsed.slice(0, 4)) b.click();
      if (collapsed.length) await until(() => job?.cancelled || priorModuleItems().length > 0, 2000);
      prior = priorModuleItems();
    }
    return prior;
  }

  async function handleLocked(queue, job, isAuto) {
    progress(job, 'Checking prior items to unlock', 0);
    const prior = await loadPriorItems(job);
    job.check();
    if (isAuto && prior.length) return runPriorQueue(queue, prior);
    run = null;
    return showLocked(queue, prior);
  }

  async function runPriorQueue(queue, prior) {
    const priorUrls = prior.map(p => p.url);
    if (queue?.urls?.length) {
      const urls = [...queue.urls];
      const curKey = itemKey(location.href);
      const fresh = priorUrls.filter(u => itemKey(u) !== curKey);
      urls.splice(queue.index, 0, ...fresh);
      await setQueue({ ...queue, phase: 'fill', urls, auto: true, reviewDone: 0 });
      location.href = fresh[0] || priorUrls[0];
      return;
    }
    await setQueue({ phase: 'fill', slug: courseSlug(), urls: [...priorUrls, location.href], index: 0, newTabs: false, auto: true, reviewDone: 0 });
    location.href = priorUrls[0];
  }

  async function showLocked(queue, loadedPrior = null) {
    quizSeenCount = 0;
    assignmentSeenCount = 0;
    const prior = loadedPrior ?? await loadPriorItems();
    const count = k => prior.filter(p => p.kind === k).length;
    const parts = [
      count('reading') && many(count('reading'), 'reading'),
      count('video') && many(count('video'), 'video'),
      count('quiz') && many(count('quiz'), 'practice quiz', 'practice quizzes'),
      count('coach') && many(count('coach'), 'Coach item'),
      count('other') && many(count('other'), 'other item'),
    ].filter(Boolean);
    const lines = [
      parts.length ? `Unfinished before this item: ${parts.join(', ')}.` : 'Open the module outline on the left to complete earlier items.',
      count('video') > 0 && 'Videos skip ahead when permitted, or play muted at 2x speed.',
    ].filter(Boolean);
    const backBtn = [...document.querySelectorAll('button')].find(b => isEnabled(b) && /go back to where you left off/i.test(b.innerText));
    QuizPanel.open();
    QuizPanel.show({
      state: 'ready',
      heading: 'Locked — complete prior work first',
      detail: 'Coursera locked this item until earlier items in the course are finished.',
      lines,
      actions: [
        prior.length && { id: 'prior', label: `Complete prior work (${prior.length})`, main: true, run: () => runPriorQueue(queue, prior) },
        !prior.length && backBtn && { id: 'back', label: 'Go back to where you left off', main: true, run: () => backBtn.click() },
        ...queueActions(queue),
      ].filter(Boolean),
    });
  }

  async function completeReading(queue) {
    await work(async job => {
      progress(job, 'Completing reading', 0);
      const markBtn = () => [...document.querySelectorAll('button[data-testid="mark-complete"], button')]
        .find(b => b.getClientRects().length && !b.closest('[data-cqs], nav, aside') && /^mark as completed?$/i.test(b.innerText.replace(/\s+/g, ' ').trim()));
      const alreadyDone = () => {
        const link = [...document.querySelectorAll('a[href*="/supplement/"]')].find(a => itemKey(a.href) === itemKey(location.href));
        if (link && /\bcompleted\b/i.test(link.getAttribute('aria-label') || '')) return true;
        if ([...document.querySelectorAll('button')].some(b => b.getClientRects().length && !b.closest('[data-cqs], nav, aside') && /^completed$/i.test(b.innerText.trim()))) return true;
        return !markBtn() && [...(scopeRoot()?.querySelectorAll('h1,h2,h3,h4,[role="status"]') || [])].some(el => /reading completed/i.test(el.innerText));
      };
      await until(() => job.cancelled || alreadyDone() || isEnabled(markBtn()), 10000);
      job.check();
      if (!alreadyDone()) {
        await until(() => job.cancelled || alreadyDone() || !/loading audio/i.test(scopeRoot()?.innerText || ''), 3000);
        await delay(500);
        for (let attempt = 0; attempt < 3 && !job.cancelled && !alreadyDone(); attempt++) {
          const btn = markBtn();
          if (btn && isEnabled(btn)) {
            btn.scrollIntoView({ block: 'center' });
            await delay(150);
            btn.click();
          }
          await until(() => job.cancelled || alreadyDone(), 7000);
          job.check();
        }
      }
      if (alreadyDone()) {
        await delay(400);
        return advanceAutoQueue(queue);
      }
      autoDoneUrl = location.href;
      seen = location.href;
      QuizPanel.show({
        state: 'done',
        heading: 'Reading could not be marked automatically',
        detail: 'Scroll through this reading and click Mark as completed, then continue.',
        actions: queueActions(queue),
      });
    });
  }

  async function completeVideo(queue) {
    await work(async job => {
      progress(job, 'Completing video', 1, 'Skipping to end of player, or falling back to 2x speed.');
      const videoLink = () => [...document.querySelectorAll('a[href*="/lecture/"]')].find(a => itemKey(a.href) === itemKey(location.href));
      const isSidebarDone = () => /\bcompleted\b/i.test(videoLink()?.getAttribute('aria-label') || '');
      const isDone = () => {
        const v = document.querySelector('video');
        return isSidebarDone() || !!v?.ended;
      };
      const v = await until(() => job.cancelled || document.querySelector('video'), 10000);
      job.check();
      if (!v || v === true) return QuizPanel.show({ state: 'done', heading: 'Video not found', actions: queueActions(queue) });

      v.muted = true;
      Promise.resolve(v.play()).catch(() => {
        const playBtn = [...document.querySelectorAll('[data-testid="playToggle"], [data-testid="centerPlayButton"], button')].find(b => isEnabled(b) && /^(play|play video)/i.test(b.getAttribute('aria-label') || b.innerText));
        playBtn?.click();
      });

      await until(() => job.cancelled || (Number.isFinite(v.duration) && v.duration > 0) || isSidebarDone(), 5000);
      job.check();

      // Try clicking the very end (~99%) of Coursera's MUI video progress bar first; fall back to 2x playback if not marked completed.
      const bar = document.querySelector('.video-player-progress-bar') || document.querySelector('[role="slider"][aria-label="Video Progress"]')?.parentElement;
      if (!isSidebarDone() && bar && bar.getClientRects().length) {
        const r = bar.getBoundingClientRect();
        const x = r.left + r.width * 0.99;
        const y = r.top + r.height / 2;
        const pe = (type, buttons) => new PointerEvent(type, { bubbles: true, cancelable: true, view: window, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons, clientX: x, clientY: y });
        const me = (type, buttons) => new MouseEvent(type, { bubbles: true, cancelable: true, view: window, button: 0, buttons, clientX: x, clientY: y });
        bar.dispatchEvent(pe('pointerdown', 1));
        bar.dispatchEvent(me('mousedown', 1));
        document.dispatchEvent(pe('pointerup', 0));
        bar.dispatchEvent(me('mouseup', 0));
        bar.dispatchEvent(me('click', 0));
        await until(() => job.cancelled || isSidebarDone() || v.ended || (Number.isFinite(v.duration) && v.duration > 5 && v.currentTime >= v.duration * 0.85), 1500);
        job.check();
        if (!isSidebarDone() && (v.ended || (Number.isFinite(v.duration) && v.duration > 5 && v.currentTime >= v.duration * 0.85))) {
          v.playbackRate = 2;
          await until(() => {
            if (!v.ended && v.paused) v.play().catch(() => undefined);
            return job.cancelled || isSidebarDone() || v.ended;
          }, 8000);
          job.check();
          if (!isSidebarDone()) await until(() => job.cancelled || isSidebarDone(), 5000);
          job.check();
        }
      }

      if (!isSidebarDone()) {
        if (v.ended || (Number.isFinite(v.duration) && v.duration > 2 && v.currentTime >= v.duration - 2)) v.currentTime = 0;
        v.playbackRate = 2;
        const fmt = sec => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
        while (!job.cancelled && !isDone()) {
          v.muted = true;
          if (v.playbackRate !== 2) v.playbackRate = 2;
          if (v.paused && !v.ended) v.play().catch(() => undefined);
          const rem = Number.isFinite(v.duration) && v.duration > v.currentTime ? Math.ceil((v.duration - v.currentTime) / 2) : null;
          QuizPanel.show({
            state: 'busy',
            heading: 'Playing video at 2x speed',
            detail: rem !== null ? `About ${fmt(rem)} left at 2x.` : 'Advancing automatically when finished.',
            step: 2,
            actions: [{ id: 'stop', label: 'Stop', run: stop }],
          });
          await delay(1000);
        }
        job.check();
        await until(() => job.cancelled || isSidebarDone(), 4000);
        job.check();
      }

      await delay(600);
      return advanceAutoQueue(queue);
    });
  }

  async function completeCoach(queue) {
    await work(async job => {
      progress(job, 'Completing Coursera Coach activity', 1);
      const coachLink = () => [...document.querySelectorAll('a[href*="/coach/"]')].find(a => itemKey(a.href) === itemKey(location.href));
      const alreadyDone = () => {
        if (/\bcompleted\b/i.test(coachLink()?.getAttribute('aria-label') || '')) return true;
        const txt = (scopeRoot()?.innerText || '').toLowerCase();
        return /the role play activity has ended|feedback session/.test(txt) ||
          !![...document.querySelectorAll('button')].find(b => isEnabled(b) && /^(try again|practice again)$/i.test(b.innerText.trim()));
      };
      const startBtn = () => [...document.querySelectorAll('[data-testid="coach-item-start-button"], button')]
        .find(b => isEnabled(b) && !b.closest('[data-cqs], nav, aside') && /^(start dialogue|start activity|begin)$/i.test(b.innerText.replace(/\s+/g, ' ').trim()));
      const textChatBtn = () => [...document.querySelectorAll('[data-testid="use-text-chat-button"], button')]
        .find(b => isEnabled(b) && !b.closest('[data-cqs], nav, aside') && /^use text chat$/i.test(b.innerText.replace(/\s+/g, ' ').trim()));
      const endBtn = () => [...document.querySelectorAll('[data-testid="end-role-play-button"], button')]
        .find(b => isEnabled(b) && !b.closest('[data-cqs], nav, aside') && /^end (dialogue|role play|activity)$/i.test(b.innerText.replace(/\s+/g, ' ').trim()));
      const confirmEndBtn = () => {
        for (const d of document.querySelectorAll('[role="dialog"], [role="alertdialog"], [aria-modal="true"]')) {
          if (!d.getClientRects().length || !d.innerText.trim()) continue;
          const b = [...d.querySelectorAll('button')].find(x => isEnabled(x) && /^(yes, )?(end|confirm)\b/i.test(x.innerText.replace(/\s+/g, ' ').trim()));
          if (b) return b;
        }
        return null;
      };

      await until(() => job.cancelled || alreadyDone() || startBtn() || textChatBtn() || endBtn(), 10000);
      job.check();
      if (alreadyDone()) return advanceAutoQueue(queue);
      const sb = startBtn();
      if (sb) {
        sb.click();
        await until(() => job.cancelled || alreadyDone() || textChatBtn() || endBtn(), 10000);
        job.check();
      }
      const tb = textChatBtn();
      if (tb) {
        tb.click();
        await until(() => job.cancelled || alreadyDone() || endBtn(), 10000);
        job.check();
      }
      const eb = endBtn();
      if (eb) {
        eb.click();
        const cb = await until(() => job.cancelled || confirmEndBtn() || alreadyDone(), 4000);
        job.check();
        if (cb && cb !== true) cb.click();
        await until(() => job.cancelled || alreadyDone(), 10000);
        job.check();
      }
      if (alreadyDone()) {
        await delay(600);
        return advanceAutoQueue(queue);
      }
      autoDoneUrl = location.href;
      seen = location.href;
      QuizPanel.open();
      QuizPanel.show({
        state: 'done',
        heading: 'Interactive Coach item',
        detail: 'Complete this Dialogue or Role Play with Coursera Coach, then click Next item to continue.',
        actions: queueActions(queue),
      });
    });
  }

  // ─── Submitting & auto-advancing ───────────────────────────────────────────
  const isEnabled = el => !!el && el.getClientRects().length > 0 && !el.disabled && el.getAttribute('aria-disabled') !== 'true';
  const scopeRoot = () => X.main() || document.querySelector('[data-testid="course-frame-content"]');

  async function tickHonorPledge() {
    const boxes = new Set();
    const agree = document.getElementById('agreement-checkbox-base');
    if (agree) boxes.add(agree);
    for (const root of [scopeRoot(), document.body]) {
      for (const b of root.querySelectorAll('input[type="checkbox"]')) {
        if (!b.closest('nav, aside, [role="navigation"], [data-cqs], [data-testid^="part-Submission_"]')) boxes.add(b);
      }
    }
    for (const box of boxes) {
      if (box.checked || box.disabled || !box.getClientRects().length) continue;
      const text = `${box.id} ${box.name} ${box.closest('[data-testid="HonorCodeAgreement"]') ? 'honor ' : ''}${box.closest('label')?.innerText || box.getAttribute('aria-label') || box.parentElement?.innerText || ''}`;
      const isAgreement = box.id === 'agreement-checkbox-base' || !!box.closest('[data-testid="HonorCodeAgreement"]') || /\b(honor|pledge|integrity|own work|understand|agree)\b/i.test(text);
      if (isAgreement) {
        box.click();
        await delay(150);
      }
    }
  }

  const submitButtonList = kind => {
    const out = [];
    const seenBtns = new Set();
    const pattern = kind === 'review' ? /^submit review$/i : /^submit( (quiz|assignment|assessment|draft|work))?$/i;
    for (const root of [scopeRoot(), document.body]) {
      const candidates = kind === 'review'
        ? root.querySelectorAll('.rc-FormSubmit button, button')
        : root.querySelectorAll('[data-testid="submit-button"], [data-testid="submit-assignment-button"], button, [role="button"]');
      for (const b of candidates) {
        if (seenBtns.has(b) || b.closest('nav, aside, [role="navigation"], [data-cqs]')) continue;
        seenBtns.add(b);
        if (!isEnabled(b)) continue;
        const text = b.textContent.replace(/\s+/g, ' ').trim();
        if (b.matches('[data-testid="submit-button"], [data-testid="submit-assignment-button"]') || pattern.test(text)) out.push(b);
      }
    }
    return out;
  };

  function findSubmitButton(kind) {
    return submitButtonList(kind).find(b => isTopmost(b)) || submitButtonList(kind)[0] || null;
  }

  async function confirmSubmitDialog(job, kind, firstSubmit, beforeButtons) {
    const confirmPattern = /^(yes, )?(submit( (quiz|assignment|review|now|anyway))?|confirm)$/i;
    const modalBtn = await until(() => {
      if (job.cancelled) return 'stopped';
      const dialogs = [...document.querySelectorAll('[role="dialog"], [role="alertdialog"], [aria-modal="true"]')].filter(d => d.getClientRects().length > 0);
      for (const d of dialogs) {
        for (const cb of d.querySelectorAll('input[type="checkbox"]')) if (!cb.checked && !cb.disabled && isTopmost(cb)) cb.click();
        const btn = [...d.querySelectorAll('button, [role="button"]')].find(b => b !== firstSubmit && isEnabled(b) && isTopmost(b) && confirmPattern.test(b.textContent.replace(/\s+/g, ' ').trim()));
        if (btn) return btn;
      }
      const submits = [...document.querySelectorAll('button, [role="button"]')]
        .filter(b => !b.closest('nav, aside, [role="navigation"], [data-cqs]') && isEnabled(b) && isTopmost(b) && confirmPattern.test(b.textContent.replace(/\s+/g, ' ').trim()));
      const added = submits.filter(b => b !== firstSubmit && !beforeButtons.has(b));
      if (added.length) return added[added.length - 1];
      if (!isTopmost(firstSubmit) && submits.length) {
        const last = submits[submits.length - 1];
        if (last !== firstSubmit) return last;
      }
      return null;
    }, 1800);
    if (modalBtn && modalBtn !== 'stopped') {
      modalBtn.click();
      await delay(500);
    }
  }

  async function submitCurrent(job, kind) {
    if (kind !== 'review') await tickHonorPledge();
    const btn = await until(() => (job.cancelled ? 'stopped' : findSubmitButton(kind)), 3000);
    job.check();
    if (!btn || btn === 'stopped') return false;
    const beforeButtons = new Set(submitButtonList(kind));
    btn.click();
    await delay(300);
    await confirmSubmitDialog(job, kind, btn, beforeButtons);
    return true;
  }

  async function advanceAutoQueue(queue) {
    const latest = await getQueue();
    if (!latest?.auto || latest.slug !== queue.slug || latest.index !== queue.index) return;
    if (latest.index + 1 < latest.urls.length) {
      const nextIndex = latest.index + 1;
      await setQueue({ ...latest, phase: 'fill', index: nextIndex, reviewDone: 0 });
      location.href = latest.urls[nextIndex];
      return;
    }
    await clearQueue();
    autoDoneUrl = location.href;
    seen = location.href;
    const grades = `https://www.coursera.org/learn/${latest.slug || courseSlug()}/home/assignments`;
    QuizPanel.open();
    QuizPanel.show({
      state: 'done',
      heading: 'All graded work attempted',
      detail: 'Every quiz, assignment, and peer review in the queue has been submitted. Opening Grades…',
      actions: [{ id: 'grades', label: 'Open Grades', main: true, run: () => { location.href = grades; } }],
    });
    setTimeout(() => { if (!/\/home\/(assignments|grades)/.test(location.pathname)) location.href = grades; }, 1200);
  }

  // ─── Going through all graded work ─────────────────────────────────────────
  async function startQueue({ newTabs = false, auto = false } = {}) {
    const slug = courseSlug();
    await setQueue({ phase: 'collect', slug, urls: [], index: 0, newTabs, auto, reviewDone: 0 });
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
    const rank = url => {
      const p = new URL(url).pathname;
      if (/\/peer\/.+\/(give-feedback|review-next|review)(\/|$)/.test(p)) return 2;
      if (/\/peer\/[^/]+/.test(p)) return 1;
      return 0;
    };
    const list = [...urls].sort((a, b) => rank(a) - rank(b));
    if (queue.newTabs) {
      await setQueue({ ...queue, phase: 'fill', urls: list, index: 0 });
      await chrome.runtime.sendMessage({ type: 'OPEN_NEXT_TAB', url: list[0], active: true }).catch(() => undefined);
      return QuizPanel.show({
        state: 'course', heading: `Drafting ${many(list.length, 'graded item')} in new tabs`,
        detail: 'Each unfinished item opens in its own tab after the previous one is drafted. Check and submit each tab yourself.',
        actions: [{ id: 'leave', label: 'Stop opening tabs', run: async () => { await clearQueue(); route(); } }],
      });
    }
    await setQueue({ ...queue, phase: 'fill', urls: list, index: 0 });
    location.href = list[0];
  }

  async function advanceNewTab(queue) {
    const latest = await getQueue();
    if (!latest || latest.index !== queue.index || latest.index + 1 >= latest.urls.length) return;
    const nextIndex = latest.index + 1;
    await setQueue({ ...latest, phase: 'fill', index: nextIndex });
    await chrome.runtime.sendMessage({ type: 'OPEN_NEXT_TAB', url: latest.urls[nextIndex], active: false }).catch(() => undefined);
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
    await setQueue({ ...queue, phase: 'fill', index: queue.index + 1, reviewDone: 0 });
    location.href = queue.urls[queue.index + 1];
  }

  // ─── Start ─────────────────────────────────────────────────────────────────
  chrome.runtime.onMessage.addListener((m, _, reply) => {
    if (m.type === 'PAGE_INFO') reply({ kind: pageKind() });
    else if (m.type === 'OPEN_PANEL') {
      QuizPanel.open();
      reviewSeen = '';
      reviewDrafted = '';
      if (!run) route();
      reply({ ok: true });
    }
  });

  // Coursera changes pages without reloading, so the address is watched.
  let seen = '';
  let autoDoneUrl = '';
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
    if (location.href === seen) {
      if (autoDoneUrl === location.href) return;
      const k = pageKind();
      if (k === 'review') return showReview();
      if (k === 'quiz' && X.findQuestions().length !== quizSeenCount) return getQueue().then(q => !run && showQuiz(q));
      if (k === 'assignment' && X.assignment().parts.length !== assignmentSeenCount) return showAssignment(false);
      return;
    }
    seen = location.href;
    autoDoneUrl = '';
    quizSeenCount = -1;
    assignmentSeenCount = -1;
    reviewSeen = '';
    reviewDrafted = '';
    route();
  }, 700);
})();
