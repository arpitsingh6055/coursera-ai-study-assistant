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
  const note = (at, text, extra = '') => `<div class="grow" data-at="${at}"><div><div class="note"><small>${ai} suggests${extra}</small>${text}</div></div></div>`;
  const steps = t => ['Reading the page', 'Handing it to the AI', 'Waiting for the answer', 'Filling in'].map((s, i) => `<div class="stp" data-at="${t + i * 750}" data-done="${t + (i + 1) * 750}">${s}</div>`).join('');
  const RULE = 'Coursera may fail or close accounts for submitting work made with AI.';
  const quiz = t => `<div class="page"><h4>Practice quiz: Cells and growth</h4>
    <div class="q"><p>Which gas do plants take in for photosynthesis?</p><div class="o">Oxygen</div><div class="o" data-at="${t}">Carbon dioxide</div>${note(t + 100, '<mark>B. Carbon dioxide</mark>')}</div>
    <div class="q"><p>Which plot shows exponential growth?</p><div class="plots"><div class="o">${LINE}</div><div class="o" data-at="${t + 500}">${CURVE}</div></div>${note(t + 600, '<mark>B. The curve</mark>', ', sent with 2 pictures')}</div>
    <div class="q"><p>Which word does the speaker stress?</p><div class="clip"></div>${note(t + 1100, '<b>Needs you:</b> the video could not be sent.')}</div></div>`;
  const done = () => `<strong>2 filled in, 1 needs you</strong><p>Check each one against what you know. ${RULE}</p><div class="sheet"><span class="y">1</span><span class="y">2</span><span>3</span></div>`;

  const SCENES = {
    hero: () => win('coursera.org', quiz(4900)) + `<div class="panels">
      <div class="pan view" data-at="0" data-out="1700">${head}<div><strong>3 questions</strong><p>2 pictures will be sent too.</p></div>${sgm()}<div class="pb dk" data-at="1200">Suggest answers</div></div>
      <div class="pan view" data-at="1750" data-out="4900">${head}<strong>${ai} is answering</strong>${steps(1800)}<div class="pb">Stop</div></div>
      <div class="pan view" data-at="4950">${head}${done()}</div></div>`,
    pick: () => `<div class="big"><div class="pan up" data-at="100">${head}<div><strong>3 questions</strong><p>2 pictures will be sent too.</p></div>${sgm()}<div class="pb dk" data-at="1400">Suggest answers</div></div></div>`,
    send: () => win('New tab · ' + ai, `<div class="page full"><div class="chatbox"><div class="files"><div class="file pop" data-at="500">${LINE}Q2-1.png</div><div class="file pop" data-at="800">${CURVE}Q2-2.png</div></div>
      <pre class="prompt up" data-at="1200">Q1 [SINGLE-CHOICE]
Which gas do plants take in for photosynthesis?
A. Oxygen
B. Carbon dioxide

Q2 [SINGLE-CHOICE]
Which plot shows exponential growth?
A. <b>[image Q2-1]</b>
B. <b>[image Q2-2]</b></pre></div>
      <div class="checks"><div class="up" data-at="1900">${icon('check')}The full text is in the box</div><div class="up" data-at="2300">${icon('check')}Both pictures are attached</div><div class="up" data-at="2700">${icon('check')}Sent</div></div></div>`),
    fill: () => win('coursera.org', quiz(700).replace('class="page"', 'class="page full"')),
    sheet: () => `<div class="big"><div class="pan up" data-at="100">${head}<div><strong>7 filled in, 2 need you</strong><p>Check each one against what you know. ${RULE}</p></div><div class="sheet">${[1, 1, 0, 1, 1, 1, 0, 1, 1].map((y, i) => `<span class="pop ${y ? 'y' : ''}" data-at="${500 + i * 140}">${i + 1}</span>`).join('')}</div><div class="pb">Suggest again</div></div></div>`,
    draft: () => win('coursera.org', `<div class="page full"><h4>Field report</h4>
      <div class="lab">Describe the shop</div><div class="field"><span class="up" data-at="600" style="display:block">The shop is <mark>[YOUR shop name]</mark>. It greets people at the door.</span></div>
      ${note(1000, '1 place marked [YOUR …] for you to complete.')}
      <div class="lab">What did you learn?</div><div class="field">My own words</div>${note(1500, 'You already wrote something here, so it was left alone.')}
      <div class="lab">Upload your notes as a text file</div>${note(2000, 'Draft file ready. Check it, finish it, then upload it yourself.<br><b>Download notes.txt</b>')}</div>`),
  };
  const WALK = [
    ['pick', 'demo-ready', 'The panel on a sample quiz page.'], ['send', 'demo-busy', 'The panel while it hands the questions over.'],
    ['fill', 'demo-quiz', 'Suggestions beside each question on a sample page.'], ['sheet', 'demo-quiz', 'Question 3 has a video that could not be sent, so it is left open.'],
    ['draft', 'assignment-quiz', 'A draft on a sample assignment page, with gaps left for the student.'],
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

  const real = i => `<button type="button" class="real" data-real="${i}">${icon('eye')}See the real screen</button>`;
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
  // On small screens each scene sits under its step. It is drawn at once, so the page keeps its height, and plays when seen.
  $$('.inline .scn').forEach(s => { s.innerHTML = SCENES[s.dataset.scene](); });
  watch($$('.inline .scn'), (e, io) => { if (e.isIntersecting) { play(e.target); io.unobserve(e.target); } }, { threshold: .3 });

  const zoom = $('#zoom');
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-real]');
    if (b) {
      const [, file, text] = WALK[b.dataset.real];
      Object.assign($('img', zoom), { src: `assets/screens/${file}.webp`, alt: text });
      $('p', zoom).textContent = `${text} Recorded with version 8.1.0 and a stand-in AI answer.`;
      zoom.showModal();
    } else if (e.target === zoom) zoom.close();
  });

  // ── What it reads ─────────────────────────────────────────────────────────
  const READS = [
    ['Pictures', `<p>Which plot shows exponential growth?</p><div class="plots">${LINE}${CURVE}</div>`, 'Each picture is attached and named after its question. More than ten are split over several messages.', '<div class="note"><small>Claude suggests, sent with 2 pictures</small><mark>B. The curve</mark></div>', 'If a picture can’t be read, the question gets a warning.'],
    ['Code', '<p>Write a function that returns the area of a circle.</p><pre>def area(r):\n    # your code here</pre>', 'Line breaks and indentation are kept, because in code they matter.', '<pre>def area(r):\n    return 3.14159 * r ** 2</pre>', 'When the task is to write code, you get it with a Copy button and paste it into the editor yourself.'],
    ['Formulas', '<p>What is the value at x = 2?</p><pre>x² − 1</pre>', 'Formulas go over in their written form, as <code>$x^2-1$</code>, not as a jumble of symbols.', '<div class="note"><small>ChatGPT suggests</small>3</div>', 'A value when a value is asked for. A sentence or two otherwise.'],
    ['Audio and video', '<p>What does the speaker order?</p><div class="clip"></div>', 'If there are captions, their words are sent. Audio without captions, up to 5 MB, goes only to Gemini.', '<div class="note"><small>Gemini suggests</small><mark>A. A cup of tea</mark></div>', 'A video without captions can’t be sent, so that question gets a warning.'],
    ['Written answers', '<p>Describe the shop you visited.</p><div class="field">Your answer</div>', 'The assignment text, the instructions tab if you opened it, and the notes you add.', '<div>The shop is <mark>[YOUR shop name]</mark>. It greets people at the door.</div>', 'A draft with gaps where only you know the answer. Text you already wrote is left alone.'],
    ['File uploads', '<p>Upload the report as PDF</p><div class="pb" style="width:120px">Upload file</div>', 'What the file should contain and which types are accepted.', '<div class="note"><small>Gemini suggests</small>Draft file ready. Check it, finish it, then upload it yourself.</div>', 'A plain text draft to finish and save as PDF or Word. Photos and recordings are left to you.'],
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
    card.innerHTML = `<div><h3>What is sent</h3><div class="sample">${q}</div><p class="say">${sent}</p></div><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h15m-5-5 5 5-5 5"/></svg><div><h3>What comes back</h3><div class="sample back">${a}</div><p class="say">${back}</p></div>`;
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
