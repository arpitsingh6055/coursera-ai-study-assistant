(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const icon = n => `<svg aria-hidden="true"><use href="#i-${n}"/></svg>`;
  let ai = 'Claude';

  // ── Scenes ────────────────────────────────────────────────────────────────
  // data-at: when a part turns on. data-out / data-done: when it leaves / is finished. Times in ms.
  const plot = d => `<svg viewBox="0 0 62 42" aria-hidden="true"><path d="M8 5v30h48" stroke="#999"/><path d="${d}"/></svg>`;
  const LINE = plot('M9 34 54 9'), CURVE = plot('M9 34c26 0 38-8 43-27');
  const head = '<header><img src="assets/icon.png" alt="">Study Assistant</header>';
  const sgm = () => `<div class="sgm">${['ChatGPT', 'Claude', 'Gemini'].map(n => `<span class="${n === ai ? 'sel' : ''}">${n}</span>`).join('')}</div>`;
  const win = (url, body) => `<div class="win"><div class="bar"><i></i><i></i><i></i><span>${url}</span></div>${body}</div>`;
  const note = (at, text, extra = '') => `<div class="grow" data-at="${at}"><div><div class="note"><small>${ai} · Auto Mode${extra}</small>${text}</div></div></div>`;
  const steps = (t, items) => items.map((s, i) => `<div class="stp" data-at="${t + i * 700}" data-done="${t + (i + 1) * 700}">${s}</div>`).join('');
  const quiz = t => `<div class="page"><h4>Module 2 Graded Quiz</h4>
    <div class="q"><p>Which gas do plants take in for photosynthesis?</p><div class="o">Oxygen</div><div class="o" data-at="${t}">Carbon dioxide</div>${note(t + 100, '<mark>B. Carbon dioxide</mark>')}</div>
    <div class="q"><p>Which plot shows exponential growth?</p><div class="plots"><div class="o">${LINE}</div><div class="o" data-at="${t + 450}">${CURVE}</div></div>${note(t + 550, '<mark>B. The curve</mark>', ' · 2 pictures sent')}</div>
    <div class="q"><p>Honor pledge &amp; Submit</p><div class="o" data-at="${t + 950}">Agree to honor code &amp; Submit</div>${note(t + 1050, '<b>Submitted automatically</b> — moving to peer review (1/3).')}</div></div>`;
  const done = () => `<strong>Submitted · Moving to next</strong><p>All 4 quizzes submitted, peer assignment drafted, 3 classmate reviews completed.</p><div class="sheet"><span class="y">Q1</span><span class="y">Q2</span><span class="y">A1</span><span class="y">P3</span></div>`;

  const SCENES = {
    hero: () => win('coursera.org/learn/.../home/assignments', quiz(4600)) + `<div class="panels">
      <div class="pan view" data-at="0" data-out="1550">${head}<div><strong>6 items remaining</strong><p>Videos, readings &amp; 3 reviews left.</p></div>${sgm()}<div class="pb dk" data-at="1050">Attempt &amp; submit all automatically</div></div>
      <div class="pan view" data-at="1600" data-out="4600">${head}<strong>Auto Mode (${ai})</strong>${steps(1650, ['Completing prior videos', 'Solving quiz questions', 'Agreeing & submitting', 'Next graded item'])}<div class="pb">Stop</div></div>
      <div class="pan view" data-at="4650">${head}${done()}</div></div>`,
    pick: () => `<div class="big"><div class="pan up" data-at="100">${head}<div><strong>See what is left</strong><p>Lists unfinished quizzes, assignments &amp; due dates.</p></div><div class="pb dk" data-at="950">Attempt &amp; submit all automatically</div><div class="pb">Open Grades</div>${sgm()}</div></div>`,
    prereq: () => `<div class="big"><div class="pan up" data-at="100">${head}<div><strong>Unlocking prior module</strong><p>Completing prerequisites before locked quiz.</p></div>${steps(450, ['Reading marked complete', 'Video bar skipped (2x fallback)', 'Coach dialogue completed', 'Practice quiz finished'])}<div class="pb">Stop</div></div></div>`,
    send: () => win('New tab · ' + ai, `<div class="page full"><div class="chatbox"><div class="files"><div class="file pop" data-at="500">${LINE}Q2-1.png</div><div class="file pop" data-at="800">${CURVE}Q2-2.png</div></div>
      <pre class="prompt up" data-at="1200">Q1 [DROPDOWN-BLANK]
Select the matching phase: [____]

Q2 [SINGLE-CHOICE]
Which plot shows exponential growth?
A. <b>[image Q2-1]</b>
B. <b>[image Q2-2]</b></pre></div>
      <div class="checks"><div class="up" data-at="1850">${icon('check')}Complete questions &amp; dropdowns attached</div><div class="up" data-at="2250">${icon('check')}Images verified in box</div><div class="up" data-at="2650">${icon('check')}Submitted to ${ai}</div></div></div>`),
    fill: () => win('coursera.org/learn/.../peer/.../give-feedback', `<div class="page full"><h4>Peer-graded assignment &amp; 3 classmate reviews</h4>
      <div class="lab">Assignment part 1</div><div class="field"><span class="up" data-at="500" style="display:block">Drafted structured analysis from course prompt and your notes.</span></div>
      ${note(850, 'All written parts &amp; downloadable text drafts ready.')}
      <div class="lab">Peer review 1 of 3 · Rubric &amp; comment</div><div class="o" data-at="1300">2 pts — Full criteria met</div>
      ${note(1650, '<b>Submitted review 1/3</b> — loading next classmate automatically.')}</div>`),
    done: () => `<div class="big"><div class="pan up" data-at="100">${head}<div><strong>All graded work is done</strong><p>Redirecting back to your course Grades page.</p></div><div class="sheet">${['R', 'V', 'Q1', 'Q2', 'A1', 'P1', 'P2', 'P3'].map((y, i) => `<span class="pop y" data-at="${450 + i * 120}">${y}</span>`).join('')}</div><div class="pb dk">View Grades</div></div></div>`,
  };
  const WALK = [
    ['pick', 'demo-ready', 'The floating Study Assistant panel with Attempt & submit all automatically always visible.'],
    ['prereq', 'demo-busy', 'Unlocking locked module prerequisites in order before retrying a locked quiz.'],
    ['send', 'demo-busy', 'Questions, inline dropdowns, and named pictures verified before sending to your AI tab.'],
    ['fill', 'assignment-quiz', 'Completing written peer assignments and scoring 3 classmate peer reviews automatically.'],
    ['done', 'demo-quiz', 'Honour-pledge agreement checked, submitted, and redirected to course Grades once complete.'],
  ];

  const timers = new WeakMap();
  const stop = el => { (timers.get(el) || []).forEach(clearTimeout); timers.set(el, []); };
  function play(el) {
    stop(el);
    el.innerHTML = SCENES[el.dataset.scene]();
    const at = (ms, fn) => (still ? fn() : timers.get(el).push(setTimeout(fn, ms)));
    for (const p of $$('[data-at]', el)) at(+p.dataset.at, () => p.classList.add('on'));
    for (const p of $$('[data-done]', el)) at(+p.dataset.done, () => p.classList.add('done'));
    for (const p of $$('[data-out]', el)) at(+p.dataset.out, () => p.classList.add('out'));
  }
  const watch = (els, fn, opts) => { const io = new IntersectionObserver(es => es.forEach(e => fn(e, io)), opts); els.forEach(e => io.observe(e)); };

  const hero = $('#hero-scene');
  play(hero);
  requestAnimationFrame(() => $('.hero').classList.add('ready'));
  $('#replay').onclick = () => play(hero);
  $$('[data-ai]').forEach(b => b.onclick = () => { ai = b.dataset.ai; $$('[data-ai]').forEach(x => x.setAttribute('aria-pressed', x === b)); play(hero); });

  const real = i => `<button type="button" class="real" data-real="${i}">${icon('eye')}See sample screen</button>`;
  const stage = $('.stage'), ws = $$('.ws');
  stage.removeAttribute('aria-hidden');
  stage.innerHTML = WALK.map(([s], i) => `<figure aria-label="${ws[i].querySelector('h3').textContent}"><div><div class="scn" data-scene="${s}"></div>${real(i)}</div></figure>`).join('');
  $$('.ws .inline').forEach((b, i) => { b.innerHTML = `<div><div class="scn" data-scene="${WALK[i][0]}"></div>${real(i)}</div>`; });
  const figs = $$('figure', stage);
  let now = -1;
  const show = i => {
    if (i === now) return;
    if (figs[now]) stop($('.scn', figs[now]));
    now = i;
    figs.forEach((f, n) => { f.classList.toggle('on', n === i); f.inert = n !== i; });
    ws.forEach((w, n) => w.classList.toggle('on', n === i));
    play($('.scn', figs[i]));
  };
  show(0);
  watch(ws, e => e.isIntersecting && show(+e.target.dataset.i), { rootMargin: '-48% 0px -48% 0px' });
  $$('.inline .scn').forEach(s => { s.innerHTML = SCENES[s.dataset.scene](); });
  watch($$('.inline .scn'), (e, io) => { if (e.isIntersecting) { play(e.target); io.unobserve(e.target); } }, { threshold: .3 });

  const zoom = $('#zoom');
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-real]');
    if (b) {
      const [, file, text] = WALK[b.dataset.real];
      Object.assign($('img', zoom), { src: `assets/screens/${file}.webp`, alt: text });
      $('p', zoom).textContent = `${text} Recorded on sample Coursera pages (layout preview from v8.1; Auto Mode features updated in v8.5.10).`;
      zoom.showModal();
    } else if (e.target === zoom) zoom.close();
  });

  // ── What it handles ─────────────────────────────────────────────────────────
  const READS = [
    ['Videos & Readings', '<p>Locked Video Lecture (7 min)</p><div class="clip"></div>', 'Clicks near the end of Coursera’s video progress bar first; plays at muted 2x speed only if forward seeking is locked.', '<div class="note"><small>Auto Mode</small><mark>Video Completed</mark> — advancing to next item</div>', 'Readings (including pages with audio narration bars) wait to settle and click Mark as completed automatically.'],
    ['Pictures & Plots', `<p>Which plot shows exponential growth?</p><div class="plots">${LINE}${CURVE}</div>`, 'Every image is attached and labeled per question; quizzes with over 10 images are batched safely across turns.', '<div class="note"><small>Claude suggests · 2 pictures</small><mark>B. The curve</mark></div>', 'Unreadable images trigger a clear warning and pause Auto Mode rather than guessing blindly.'],
    ['Dropdowns & Code', '<p>Select the output for <code>x = 3</code></p><pre>def sq(x):\n    return [____]</pre>', 'Reads inline Coursera fill-in-the-blank dropdown options and preserves exact indentation on code blocks.', '<pre>[____] -> 9</pre><div class="note"><small>Auto Mode</small>Dropdown filled accurately</div>', 'LaTeX/math expressions also travel cleanly in canonical text instead of broken glyphs.'],
    ['Coach & Audio', '<p>Dialogue: Choosing a Prompt Strategy</p><div class="clip"></div>', 'Finds Coursera Coach Start Dialogue, switches to text chat if needed, responds through the scenario, and confirms End Dialogue.', '<div class="note"><small>Gemini · Audio &amp; Coach</small><mark>Completed</mark> — ready for locked quiz</div>', 'Audio questions use captions on any AI, or send audio directly to Gemini (up to 5 MB).'],
    ['Assignments', '<p>Analyze your organization’s HR landscape</p><div class="field">Your submission</div>', 'Reads the full prompt, linked instructions tab, and your notes. Drafts written parts and creates downloadable text files when needed.', '<div>Structured response ready · <b>download.txt</b> generated</div>', 'Manual Suggest mode marks personal gaps as <code>[YOUR …]</code>; Auto Mode submits once all fields are complete.'],
    ['3 Peer Reviews', '<p>Evaluate Anonymous Learner · Rubric (0–2 pts)</p><div class="o on">2 points — Thorough explanation</div>', 'Reads the classmate’s submitted work, scores every rubric section objectively, and writes concise constructive feedback.', '<div class="note"><small>Auto Mode · Review 1 of 3</small><mark>Review submitted</mark> — loading next classmate</div>', 'Repeats automatically for all 3 required peer reviews so your final grade unlocks cleanly.'],
  ];
  const tabs = $('.tabs'), card = $('.read-card');
  tabs.innerHTML = READS.map(([n], i) => `<button type="button" role="tab" id="tab-${i}" aria-controls="read-panel">${n}</button>`).join('');
  const tb = $$('button', tabs);
  let open = 0;
  const thumb = () => { const b = tb[open]; for (const [k, v] of [['w', b.offsetWidth], ['h', b.offsetHeight], ['x', b.offsetLeft], ['y', b.offsetTop]]) tabs.style.setProperty('--' + k, v + 'px'); tabs.classList.add('thumb'); };
  const pick = i => {
    open = i;
    tb.forEach((b, n) => { b.setAttribute('aria-selected', n === i); b.tabIndex = n === i ? 0 : -1; });
    card.setAttribute('aria-labelledby', 'tab-' + i);
    const [, q, sent, a, back] = READS[i];
    card.innerHTML = `<div><h3>On Coursera</h3><div class="sample">${q}</div><p class="say">${sent}</p></div><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h15m-5-5 5 5-5 5"/></svg><div><h3>Extension action</h3><div class="sample back">${a}</div><p class="say">${back}</p></div>`;
    thumb();
  };
  tb.forEach((b, i) => { b.onclick = () => pick(i); });
  tabs.onkeydown = e => { const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (d) { pick((open + d + tb.length) % tb.length); tb[open].focus(); } };
  pick(0);
  addEventListener('resize', thumb);
  document.fonts?.ready.then(thumb);

  // ── Page ──────────────────────────────────────────────────────────────────
  $$('.flow, .cards, .nots, .steps4').forEach(g => $$('.reveal', g).forEach((e, i) => e.style.setProperty('--d', i * 70 + 'ms')));
  watch($$('.reveal'), (e, io) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }, { rootMargin: '0px 0px -8% 0px' });
  const nav = $('.nav'), bar = $('.progress');
  const scroll = () => { nav.classList.toggle('scrolled', scrollY > 8); bar.style.transform = `scaleX(${scrollY / Math.max(1, document.documentElement.scrollHeight - innerHeight)})`; };
  addEventListener('scroll', scroll, { passive: true });
  scroll();
  const links = $$('.links a:not(.btn)');
  watch($$('main > section, main > header'), e => { if (e.isIntersecting) links.forEach(l => { const on = l.hash === '#' + e.target.id; l.classList.toggle('on', on); on ? l.setAttribute('aria-current', 'true') : l.removeAttribute('aria-current'); }); }, { rootMargin: '-45% 0px -50% 0px' });
  const menu = $('.menu');
  document.addEventListener('click', e => { if (menu.open && (!menu.contains(e.target) || e.target.closest('.menu a'))) menu.open = false; });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && menu.open) { menu.open = false; $('summary', menu).focus(); } });
  const useBrowser = name => {
    $$('[data-browser]').forEach(b => b.setAttribute('aria-pressed', b.dataset.browser === name));
    $$('.ext-url').forEach(u => { u.textContent = name + '://extensions'; });
    $('[data-copy]').dataset.copy = name + '://extensions';
  };
  $$('[data-browser]').forEach(b => { b.onclick = () => useBrowser(b.dataset.browser); });
  if (navigator.userAgent.includes('Edg/')) useBrowser('edge');
  $$('[data-copy]').forEach(b => b.onclick = async () => {
    const t = $('em', b);
    try { await navigator.clipboard.writeText(b.dataset.copy); t.textContent = 'Copied'; } catch { t.textContent = 'Select and copy it'; }
    setTimeout(() => { t.textContent = 'Copy'; }, 1800);
  });
})();
