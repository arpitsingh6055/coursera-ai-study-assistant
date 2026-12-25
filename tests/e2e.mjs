// Loads the real extension in a throwaway Chrome and runs it on stand-in pages. No request leaves the computer.
// Run: node tests/e2e.mjs [scenario ...]      CHROME=<path> to use another Chrome.
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = process.env.EXTENSION || join(dirname(fileURLToPath(import.meta.url)), '..');
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const SHOTS = process.env.SHOTS;
const sleep = ms => new Promise(r => setTimeout(r, ms));

const QUIZ = `<!doctype html><meta charset=utf-8><title>Quiz</title><body style="font:16px sans-serif;max-width:720px">
<div data-testid="part-Submission_MultipleChoiceQuestion"><div data-testid="legend"><div class="rc-CML"><p>1. What does this print?</p><pre>for i in range(2):
    if i:
        print(i)</pre></div><div>1 point</div></div>
<label><input type=radio name=a>one</label><label><input type=radio name=a>two</label></div>
<div data-testid="part-Submission_MultipleChoiceQuestion"><div data-testid="legend"><div class="rc-CML">A line passes through 3 points in the plane. Which plot shows it?</div></div>
<label class="cds-checkboxAndRadio-label"><input type=radio name=b><img class=p width=80 height=80></label><label class="cds-checkboxAndRadio-label"><input type=radio name=b><img class=p width=80 height=80></label><label class="cds-checkboxAndRadio-label"><input type=radio name=b>Neither plot</label></div>
<div data-testid="part-Submission_CheckboxQuestion"><div data-testid="legend"><div class="rc-CML" id=long></div></div>
<label><input type=checkbox name=c checked>yes</label><label><input type=checkbox name=c>no</label><label><input type=checkbox name=c>maybe</label></div>
<div data-testid="part-Submission_TextInputQuestion"><div data-testid="legend"><div class="rc-CML">Value of <span class="katex"><span class="katex-mathml"><math><semantics><mrow><mi>x</mi></mrow><annotation encoding="application/x-tex">x^2-1</annotation></semantics></math></span><span class="katex-html">x2−1</span></span> at x=2?</div></div>
<div data-testid="inner-TextInput"><p>Answer</p><input type=text aria-label="Enter answer here" name=d></div></div>
<label><input type=checkbox id=honor>I understand that submitting work that isn't my own may result in failure (honor code)</label>
<button data-testid="submit-button" id=sub>Submit</button>
<script>const k=document.createElement('canvas');k.width=k.height=80;k.getContext('2d').fillRect(9,9,40,40);
document.querySelectorAll('.p').forEach(i=>i.src=k.toDataURL());
document.getElementById('long').textContent='Case study. '+'word '.repeat(400)+'THE ACTUAL QUESTION';
window.submits=0;sub.onclick=()=>window.submits++;</script>`;

const ASSIGNMENTS = `<!doctype html><meta charset=utf-8><ul><li><a href="/learn/demo/quiz/one">One</a></li>
<li><a href="/learn/demo/quiz/done">Done</a><svg aria-label="Completed"></svg></li><li><a href="/learn/demo/quiz/two">Two</a><svg aria-label="Incomplete"></svg></li></ul>`;

// The three sites, reduced to the markup the bridge relies on.
const chat = (site, mode, answer) => {
  const m = {
    chatgpt: { box: '<div id="prompt-textarea" class="ProseMirror" contenteditable="true"></div>', send: 'data-testid="send-button"', user: '<div data-user-message-bubble></div>', reply: '<div data-response-body><div data-dil-response></div></div>', out: '[data-dil-response]' },
    claude: { box: '<div data-testid="chat-input" contenteditable="true"></div>', send: 'aria-label="Send message"', user: '<div data-testid="user-message"></div>', reply: '<div data-testid="assistant-message"><div data-reply-words></div></div>', out: '[data-reply-words]' },
    gemini: { box: '<rich-textarea><div class="ql-editor" role="textbox" contenteditable="true"></div></rich-textarea>', send: 'aria-label="Send message"', user: '<user-query></user-query>', reply: '<model-response><message-content></message-content></model-response>', out: 'message-content' },
  }[site];
  return `<!doctype html><meta charset=utf-8><title>${site}</title><body style="white-space:pre-wrap"><main id=log></main><form>${m.box}<input type=file accept="image/*" multiple><span id=chips></span><button type=button ${m.send}>send</button></form>
<script>const mode=${JSON.stringify(mode)},box=document.querySelector('[contenteditable]'),file=document.querySelector('[type=file]');
const names=[];file.onchange=()=>{if(mode==='noimages')return;for(const f of file.files){names.push(f.name);const i=new Image(20,20);i.src=URL.createObjectURL(f);chips.append(i)}};
if(mode==='truncate')box.addEventListener('input',()=>{if(box.innerText.length>300)box.innerText=box.innerText.slice(0,300)});
document.querySelector('button').onclick=()=>{const t=box.innerText;box.innerText='';fetch('/__sent',{method:'POST',body:JSON.stringify({site:${JSON.stringify(site)},text:t,images:names})});
const add=h=>{const d=document.createElement('div');d.innerHTML=h;log.append(d.firstChild);return log.lastChild};add(${JSON.stringify(m.user)}).textContent=t;
setTimeout(()=>{const r=add(${JSON.stringify(m.reply)}).querySelector(${JSON.stringify(m.out)}),a=${JSON.stringify(answer)};let n=0;const id=setInterval(()=>{n+=25;r.textContent=a.slice(0,n);if(n>=a.length)clearInterval(id)},100)},800)};</script>`;
};

const GOOD = 'Here you go: {"answers":[{"q":1,"a":["A"]},{"q":2,"a":["C"]},{"q":3,"a":["B","C"]},{"q":4,"a":["3"]}]}';
const VAGUE = '{"answers":[{"q":1,"a":["not sure"]},{"q":2,"a":["A","B"]},{"q":3,"a":["B"]},{"q":4,"a":[]}]}';
const START = { a: -1, b: -1, c: [0], d: '' };
const ALL = { a: 0, b: 2, c: [1, 2], d: '3' };

const SCENARIOS = {
  good: { choice: { service: 'chatgpt' }, sites: { chatgpt: ['ok', GOOD] }, picked: ALL, sentBy: ['chatgpt'], prompt: true },
  claude: { choice: { service: 'claude' }, sites: { claude: ['ok', GOOD] }, picked: ALL, sentBy: ['claude'], prompt: true },
  gemini: { choice: { service: 'gemini' }, sites: { gemini: ['ok', GOOD] }, picked: ALL, sentBy: ['gemini'], prompt: true },
  vague: { choice: { service: 'chatgpt' }, sites: { chatgpt: ['ok', VAGUE] }, picked: { a: -1, b: -1, c: [1], d: '' }, sentBy: ['chatgpt'] },
  truncate: { choice: { service: 'chatgpt' }, sites: { chatgpt: ['truncate', GOOD] }, picked: START, sentBy: [], status: /NOT sent.*Nothing was filled in/ },
  backup: { choice: { service: 'chatgpt', backup: 'claude' }, sites: { chatgpt: ['truncate', GOOD], claude: ['ok', GOOD] }, picked: ALL, sentBy: ['claude'], status: /by Claude/ },
  queue: { queue: true, choice: { service: 'claude' }, sites: { claude: ['ok', GOOD] }, picked: ALL, sentBy: ['claude', 'claude'], status: /Quiz 2 of 2\. 4 of 4/ },
  noimages: { choice: { service: 'chatgpt' }, sites: { chatgpt: ['noimages', GOOD] }, picked: START, sentBy: [], status: /images could not be attached/ },
};

async function run(name) {
  const s = SCENARIOS[name];
  const sent = [], errors = [], sessions = new Map();
  const dir = mkdtempSync(join(tmpdir(), 'quiz-ai-e2e-'));
  const proc = spawn(CHROME, ['--headless=new', '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', '--no-first-run',
    '--host-resolver-rules=MAP * ~NOTFOUND', // even a request the test missed cannot reach a real site
    `--user-data-dir=${dir}`, '--window-size=1100,1000', 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  let id = 0, buffer = '';
  const waiting = new Map();
  const cdp = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    waiting.set(++id, { resolve, reject, method });
    proc.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
  });
  const evaluate = async (sessionId, expression) => {
    const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const find = test => [...sessions].find(([, t]) => test(t))?.[0];
  const until = async (test, ms, what) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) { const v = await test(); if (v) return v; }
    throw new Error(`timed out: ${what}`);
  };

  async function onEvent({ method, params: p, sessionId }) {
    if (method === 'Target.attachedToTarget') {
      sessions.set(p.sessionId, p.targetInfo);
      if (p.targetInfo.type === 'page') await cdp('Runtime.enable', {}, p.sessionId).catch(() => 0);
      await cdp('Runtime.runIfWaitingForDebugger', {}, p.sessionId).catch(() => 0);
    } else if (method === 'Target.targetInfoChanged') {
      for (const [k, t] of sessions) if (t.targetId === p.targetInfo.targetId) sessions.set(k, p.targetInfo);
    } else if (method === 'Target.detachedFromTarget') sessions.delete(p.sessionId);
    else if (method === 'Runtime.exceptionThrown') errors.push(p.exceptionDetails.exception?.description || p.exceptionDetails.text);
    else if (method === 'Fetch.requestPaused') {
      const u = new URL(p.request.url);
      const site = { 'chatgpt.com': 'chatgpt', 'claude.ai': 'claude', 'gemini.google.com': 'gemini' }[u.hostname];
      let body = '', code = 200;
      if (u.pathname === '/__sent') sent.push(JSON.parse(p.request.postData));
      else if (u.hostname === 'www.coursera.org' && p.resourceType === 'Document') body = u.pathname.endsWith('/assignments') ? ASSIGNMENTS : QUIZ;
      else if (site && p.resourceType === 'Document') body = chat(site, ...(s.sites[site] || ['ok', GOOD]));
      else code = 404;
      await cdp('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: code, responseHeaders: [{ name: 'content-type', value: 'text/html; charset=utf-8' }], body: Buffer.from(body).toString('base64') }, sessionId).catch(() => 0);
    }
  }
  proc.stdio[4].on('data', d => {
    buffer += d;
    for (let at; (at = buffer.indexOf('\0')) >= 0; buffer = buffer.slice(at + 1)) {
      const m = JSON.parse(buffer.slice(0, at));
      if (!m.id) { onEvent(m); continue; }
      const w = waiting.get(m.id);
      waiting.delete(m.id);
      m.error ? w.reject(new Error(`${w.method}: ${m.error.message}`)) : w.resolve(m.result);
    }
  });

  const failures = [];
  const check = (ok, what) => { if (!ok) failures.push(what); };
  let status = '';
  try {
    await cdp('Fetch.enable', { patterns: [{ urlPattern: 'http*' }] });
    await cdp('Target.setDiscoverTargets', { discover: true });
    await cdp('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
    const { id: ext } = await cdp('Extensions.loadUnpacked', { path: ROOT });
    const open = url => cdp('Target.createTarget', { url });
    const attached = targetId => until(() => find(t => t.targetId === targetId), 10000, 'page session');

    // The choice is made in the real popup, the way a person does it.
    const popup = await attached((await open(`chrome-extension://${ext}/popup.html`)).targetId);
    await until(() => evaluate(popup, `document.getElementById('ai-service')?.value && document.readyState==='complete'`), 10000, 'popup');
    await sleep(300);
    await evaluate(popup, `for(const [k,v] of Object.entries(${JSON.stringify(s.choice)})){const e=document.getElementById('ai-'+k);e.value=v;e.dispatchEvent(new Event('change'))}`);
    await sleep(300);
    const saved = await evaluate(popup, `QuizSettings.load()`);
    check(saved.service === s.choice.service && saved.backup === (s.choice.backup || 'none'), `popup saved ${JSON.stringify(saved)}`);
    const shot = async (session, file) => {
      if (!SHOTS) return;
      mkdirSync(SHOTS, { recursive: true });
      writeFileSync(join(SHOTS, `${name}-${file}.png`), Buffer.from((await cdp('Page.captureScreenshot', {}, session)).data, 'base64'));
    };
    if (name === 'good') await shot(popup, 'popup');

    // A chat the person already has open must be left alone.
    const own = (await open('https://chatgpt.com/')).targetId;
    const quiz = await attached((await open(`https://www.coursera.org/learn/demo/${s.queue ? 'home/assignments' : 'quiz/x'}`)).targetId);
    await until(() => evaluate(quiz, `!!document.getElementById('${s.queue ? 'cqs-quiz-btn' : 'cqs-start-btn'}')`), 15000, 'toolbar');
    await evaluate(quiz, `document.getElementById('${s.queue ? 'cqs-quiz-btn' : 'cqs-start-btn'}').click()`);

    // An answer that belongs to another task arrives first and must be ignored.
    await sleep(2500);
    const stale = GOOD.replace('"q":1,"a":["A"]', '"q":1,"a":["B"]');
    await evaluate(popup, `chrome.tabs.query({}).then(ts=>Promise.all(ts.map(t=>chrome.tabs.sendMessage(t.id,{type:'AI_RESULT',taskId:'older-quiz',text:${JSON.stringify(stale)}}).catch(()=>0))))`);

    if (s.queue) {
      const says = text => () => evaluate(quiz, `document.getElementById('cqs-status')?.textContent.includes(${JSON.stringify(text)})`).catch(() => false);
      await until(says('Quiz 1 of 2. 4 of 4'), 40000, 'first quiz');
      await evaluate(quiz, `document.getElementById('cqs-next-btn').click()`);
      await until(says('Quiz 2 of 2. 4 of 4'), 40000, 'second quiz');
    } else await until(() => evaluate(quiz, `!!document.getElementById('cqs-start-btn')`), 70000, 'finish');
    status = await evaluate(quiz, `document.getElementById('cqs-status').textContent`);
    const page = await evaluate(quiz, `(()=>{const q=n=>[...document.querySelectorAll('input[name='+n+']')];return {picked:{a:q('a').findIndex(x=>x.checked),b:q('b').findIndex(x=>x.checked),c:q('c').flatMap((x,i)=>x.checked?[i]:[]),d:q('d')[0].value},honor:honor.checked,submits:window.submits}})()`);
    await shot(quiz, 'quiz');

    check(JSON.stringify(page.picked) === JSON.stringify(s.picked), `picked ${JSON.stringify(page.picked)}, expected ${JSON.stringify(s.picked)}`);
    check(page.honor === false, 'honor pledge was ticked');
    check(page.submits === 0, `submit was clicked ${page.submits} times`);
    check(JSON.stringify(sent.map(x => x.site)) === JSON.stringify(s.sentBy), `sent by ${JSON.stringify(sent.map(x => x.site))}`);
    check(!!find(t => t.targetId === own), 'the person’s own chat tab was closed');
    if (s.status) check(s.status.test(status), 'unexpected status');
    if (s.prompt && sent[0]) {
      const p = sent[0].text.replace(/\u00a0/g, ' ');
      for (const part of ['    if i:\n        print(i)', 'through 3 points in the plane', 'THE ACTUAL QUESTION', 'A. [image Q2-1]', 'B. [image Q2-2]', 'C. Neither plot', '$x^2-1$ at x=2'])
        check(p.includes(part), `prompt lacks ${JSON.stringify(part)}`);
      check(!p.includes('1 point\n') && !/Q5/.test(p), 'prompt has the grade line or an extra question');
      check(sent[0].images.join() === 'Q2-1.png,Q2-2.png', `images ${sent[0].images}`);
    }
    check(!errors.length, `page errors: ${errors.join(' / ')}`);
  } catch (e) {
    failures.push(e.message);
  } finally {
    await cdp('Browser.close').catch(() => 0);
  }
  console.log(`${failures.length ? 'FAIL' : 'ok  '} ${name}  [${status}]${failures.map(f => '\n       ' + f).join('')}`);
  return !failures.length;
}

const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(SCENARIOS);
const results = [];
for (let i = 0; i < names.length; i += 4) results.push(...(await Promise.all(names.slice(i, i + 4).map(run))));
console.log(`${results.filter(Boolean).length} of ${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
