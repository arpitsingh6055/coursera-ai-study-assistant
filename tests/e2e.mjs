// Loads the real extension in a throwaway Chrome and runs it on stand-in pages. No request leaves the computer.
// Run: node tests/e2e.mjs [scenario ...]      CHROME=<path> to use another Chrome.
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, cpSync } from 'node:fs';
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

const GRADED = `<!doctype html><meta charset=utf-8><div><div><a href="/learn/demo/assignment-submission/a/one">One</a><span>Passed</span></div>
<div><p>Report. Submit your assignment and review 3 peers' assignments to get your grade.</p><div><a href="/learn/demo/peer/abc/report">Submit your assignment</a><span>--</span></div><div><a href="/learn/demo/peer/abc/report/give-feedback">Review 3 peers' assignments.</a><span>1/3 reviewed</span></div></div>
<div><div><a href="/learn/demo/peer/old/essay">Submit your assignment</a><span>Submitted</span></div><div><a href="/learn/demo/peer/old/essay/give-feedback">Review 3 peers' assignments.</a><span>3/3 reviewed</span></div></div></div>`;
const REVIEW = `<!doctype html><meta charset=utf-8><body><div data-testid="course-frame-content"><section><h3>Is the shop named?</h3><p>Classmate: It is called Bell and Co.</p><label><input type=radio name=r1>0 points</label><label><input type=radio name=r1 id=yes>1 point</label></section>
<section><h3>Is there a concrete detail?</h3><p>Classmate: The door has a bell.</p><label><input type=radio name=r2>0 points</label><label><input type=radio name=r2>1 point</label></section>
<section><h3>What could be better?</h3><textarea id=comment></textarea></section><button id=sub>Submit review</button></div><script>window.submits=0;sub.onclick=()=>window.submits++</script>`;
const REVIEW_NEXT_HTML = `<p id=left>3 left to complete</p><div class=rc-SubmittedSubmissionView>
<div class=rc-PeerSubmissionHeader><h2 id=ptitle>COORDINATION</h2><p>by Anonymous Learner</p></div>
<div class=rc-SubmissionBody>
<div class=rc-SubmissionViewTable><div class=rc-SubmissionViewCell><div class=rc-SubmissionPartView><h3>PROMPT 1</h3><div class=prompt>Name the unit and scope.</div><div class="body-1-text scrollable">Bell and Co. with 10 full-time staff.</div></div></div><div class=rc-SubmissionViewCell><h3>RUBRIC</h3><p>Is the scope complete?</p><label><input type=radio name=r1>0 points</label><label><input type=radio name=r1 id=r1b>3 points</label></div></div>
<div class=rc-SubmissionViewTable><div class=rc-SubmissionViewCell><div class=rc-SubmissionPartView><h3>PROMPT 2</h3><div class=prompt>Describe key priorities.</div><div class="body-1-text scrollable">Retention and onboarding.</div></div></div><div class=rc-SubmissionViewCell><h3>RUBRIC</h3><p>Are priorities clear?</p><label><input type=radio name=r2>0 points</label><label><input type=radio name=r2 id=r2b>3 points</label></div></div>
<div class=rc-SubmissionViewTable><div class=rc-SubmissionViewCell><h3>OVERALL ASSIGNMENT RUBRIC</h3><p>Please provide additional feedback.</p><div data-testid="peer-review-multi-line-input-field"><textarea id=overall></textarea><textarea aria-hidden=true readonly>x</textarea></div></div></div>
</div><div class=rc-FormSubmit><button id=sub>Submit Review</button></div>
<div data-testid="peer-comments-section"><textarea id="extra-comment" placeholder="Share your thoughts..."></textarea></div></div>`;
const REVIEW_NEXT_SCRIPT = `<script>window.submits=0;let n=3;sub.onclick=()=>{window.submits++;fetch('/__done',{method:'POST',body:JSON.stringify({kind:'review',peer:4-n,r1:r1b.checked,r2:r2b.checked,overall:overall.value})});n--;left.textContent=n+' left to complete';if(n<=0){document.querySelector('.rc-SubmittedSubmissionView').innerHTML='<p>All reviews complete</p>';return}ptitle.textContent='PEER_'+n;document.querySelectorAll('.scrollable')[0].textContent='Next learner response '+n;document.querySelectorAll('input[type=radio]').forEach(r=>r.checked=false);overall.value=''}</script>`;
const REVIEW_START = `<!doctype html><meta charset=utf-8><body><div data-testid="course-frame-content"><h1>Graded Assignment</h1><p>Reviews</p><p id=left>3 left to complete</p><button id=go>Start Reviewing</button></div>
<script>go.onclick=()=>{history.pushState({},'',location.pathname.replace('/give-feedback','/review-next'));const cf=document.querySelector('[data-testid="course-frame-content"]');cf.innerHTML=${JSON.stringify(REVIEW_NEXT_HTML)};let n=3;window.submits=0;sub.onclick=()=>{window.submits++;fetch('/__done',{method:'POST',body:JSON.stringify({kind:'review',peer:4-n,r1:r1b.checked,r2:r2b.checked,overall:overall.value})});n--;left.textContent=n+' left to complete';if(n<=0){document.querySelector('.rc-SubmittedSubmissionView').innerHTML='<p>All reviews complete</p>';return}ptitle.textContent='PEER_'+n;document.querySelectorAll('.scrollable')[0].textContent='Next learner response '+n;document.querySelectorAll('input[type=radio]').forEach(r=>r.checked=false);overall.value=''}}</script>`;
const REVIEW_NEXT = `<!doctype html><meta charset=utf-8><body><div data-testid="course-frame-content">${REVIEW_NEXT_HTML}</div>${REVIEW_NEXT_SCRIPT}`;
const REVIEW_REPLY = '```json\n' + JSON.stringify({ answers: [{ q: 1, a: ['B'] }, { q: 2, a: ['B'] }, { q: 3, a: ['Clear scope and specific priorities; adding measurable outcomes would make it even stronger.'] }] }) + '\n```';

// Auto mode stand-in pages: peer review is listed FIRST in DOM, quiz SECOND, assignment THIRD, to test ordering too.
const AUTO_GRADED = `<!doctype html><meta charset=utf-8><div>
<div><a href="/learn/demo/peer/auto/work/give-feedback">Review 3 peers' assignments.</a><span>0/3 reviewed</span></div>
<div><a href="/learn/demo/quiz/autoq">Quiz One</a><span>Incomplete</span></div>
<div><a href="/learn/demo/peer/auto/work">Submit your assignment</a><span>--</span></div></div>`;
const AUTO_QUIZ_COVER = `<!doctype html><meta charset=utf-8><body style="font:16px sans-serif"><aside><nav><button>Start</button></nav></aside><main id=cover><h1>Graded Quiz</h1><button id=start>Start assignment</button><button>Help me practice</button></main>
<script>start.onclick=()=>{const bd=document.createElement('div');bd.style='position:fixed;inset:0;background:rgba(0,0,0,.5);display:grid;place-items:center';const d=document.createElement('div');d.innerHTML='<h2>Start new attempt?</h2><button id=go>Continue</button><button>Cancel</button>';bd.append(d);document.body.append(bd);go.onclick=()=>{location.href='/learn/demo/quiz/autoq/attempt'}}</script>`;
const AUTO_QUIZ = `<!doctype html><meta charset=utf-8><title>Quiz</title><body><div data-testid="course-frame-content"><button>Resume assignment</button></div>
<div role="dialog" class="cds-FullscreenDialog-dialog">
<div data-testid="part-Submission_MultipleChoiceQuestion"><div data-testid="legend"><div class="rc-CML"><p>1. What does this print?</p><div class="monaco-editor"><textarea class="inputarea" readonly></textarea><div class="view-lines"><div class="view-line" style="top:0px">print(12/(1+2)+2**2)</div></div></div></div></div>
<label><input type=radio name=a>8.0</label><label><input type=radio name=a>6.0</label></div>
<div data-testid="part-Submission_CodeExpressionQuestion"><div data-testid="legend"><p>2. Fill in the blank to calculate computers per year.</p></div>
<div data-testid="acknowledgment-checkpoint" aria-hidden="true"><p>Do you understand?.</p><button>I understand</button></div>
<div class="monaco-editor" id="code1"><textarea class="inputarea"></textarea><div class="view-lines"><div class="view-line" style="top:0px">ans = ___</div></div><div class="monaco-editor rename-box"><input type=text class="rename-input"></div></div></div>
<input type=checkbox id=agreement-checkbox-base><button data-testid="submit-button" id=sub disabled>Submit</button></div>
<script>const ta=code1.querySelector('textarea.inputarea');let sel=false;ta.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='a')sel=true});
ta.addEventListener('paste',e=>{e.preventDefault();const t=e.clipboardData.getData('text/plain');const vl=code1.querySelector('.view-lines');if(!sel)vl.textContent+=t;else{vl.innerHTML='';t.split('\\n').forEach((l,i)=>{const d=document.createElement('div');d.className='view-line';d.style.top=(i*18)+'px';d.textContent=l;vl.append(d)})}});
document.getElementById('agreement-checkbox-base').onchange=e=>{sub.disabled=!e.target.checked};
sub.onclick=()=>{const bd=document.createElement('div');bd.style='position:fixed;inset:0;background:rgba(0,0,0,.5);display:grid;place-items:center';bd.innerHTML='<div><button id=csub>Submit</button></div>';document.body.append(bd);
csub.onclick=()=>{window.submits++;bd.remove();fetch('/__done',{method:'POST',body:JSON.stringify({kind:'quiz',honor:document.getElementById('agreement-checkbox-base').checked,a:document.querySelectorAll('input[name=a]')[0].checked,code:code1.querySelector('.view-lines').innerText.trim()})})}}</script>`;
const AUTO_QUIZ_REPLY = '```json\n' + JSON.stringify({ answers: [{ q: 1, a: ['A'] }, { q: 2, a: ['```python\nans = 120\n```'] }] }) + '\n```';
const AUTO_PEER = `<!doctype html><meta charset=utf-8><body><div data-testid="course-frame-content"><div role=tabpanel><h1>Field report</h1>
<div><h3>Project title</h3><input type=text id=title></div><div><h3>Report</h3><textarea id=body></textarea></div>
<button id=sub>Submit</button></div></div><div><input type=checkbox id=agreement-checkbox-base></div>
<script>window.submits=0;sub.onclick=()=>{setTimeout(()=>{const bd=document.createElement('div');bd.style='position:fixed;inset:0;background:rgba(0,0,0,.5);display:grid;place-items:center';bd.innerHTML='<div><button id=csub>Submit</button></div>';document.body.append(bd);csub.onclick=()=>{window.submits++;bd.remove();fetch('/__done',{method:'POST',body:JSON.stringify({kind:'assignment',honor:document.getElementById('agreement-checkbox-base').checked,title:title.value,body:body.value})})}},800)}</script>`;
const AUTO_DONE_GRADES = `<!doctype html><meta charset=utf-8><div>
<div><a href="/learn/demo/quiz/autoq">Quiz One</a><span>Passed</span></div>
<div><a href="/learn/demo/peer/auto/work">Submit your assignment</a><span>Submitted</span></div>
<div><a href="/learn/demo/peer/auto/work/give-feedback">Review 3 peers' assignments.</a><span>3/3 reviewed</span></div></div>`;
const LOCKED_GRADES = `<!doctype html><meta charset=utf-8><div>
<div><a href="/learn/demo/assignment-submission/lockq/final">Final</a><span>Locked</span></div></div>`;
const LOCKED_SIDEBAR = `<aside><div role="region" aria-label="Module 1">
<a href="/learn/demo/supplement/r1/welcome" aria-label="Reading, Welcome, Not submitted, 5 min">Welcome</a>
<a href="/learn/demo/lecture/v1/intro" aria-label="Video, Intro, Not submitted, 1 min">Intro</a>
<a href="/learn/demo/coach/c1/dialogue" aria-label="Dialogue, Talk with Coach, Not submitted, 5 min">Talk with Coach</a>
<a href="/learn/demo/assignment-submission/p1/practice" aria-label="Practice Assignment, Self check, Not submitted, 5 min">Self check</a>
<a href="/learn/demo/assignment-submission/lockq/final" aria-label="Graded Assignment, Final, Locked, This item is locked until you complete all prior content in this module., 10 min">Final</a>
</div></aside>`;
const LOCKED_PAGE = `<!doctype html><meta charset=utf-8><body>${LOCKED_SIDEBAR}<div data-testid="course-frame-content"><h2>You still have some learning to complete</h2><p>This item is locked until you complete all prior content in this module.</p><button>go back to where you left off</button></div>`;
const PRIOR_READING = `<!doctype html><meta charset=utf-8><body>${LOCKED_SIDEBAR}<div data-testid="course-frame-content"><h1>Welcome</h1><button data-testid="mark-complete" id=mc>Mark as completed</button></div><script>mc.onclick=()=>{document.querySelector('a[href*="/supplement/r1/"]').setAttribute('aria-label','Reading, Welcome, Completed, 5 min');mc.textContent='Completed';mc.disabled=true;fetch('/__done',{method:'POST',body:JSON.stringify({kind:'reading'})})}</script>`;
const PRIOR_VIDEO = `<!doctype html><meta charset=utf-8><body>${LOCKED_SIDEBAR}<div data-testid="course-frame-content"><video id=vid></video><span class="video-player-progress-bar" id=vbar style="display:block;width:200px;height:14px"></span></div><script>Object.defineProperty(vid,'duration',{value:120});vbar.onclick=e=>{const r=vbar.getBoundingClientRect();if((e.clientX-r.left)/r.width>0.9){document.querySelector('a[href*="/lecture/v1/"]').setAttribute('aria-label','Video, Intro, Completed, 1 min');fetch('/__done',{method:'POST',body:JSON.stringify({kind:'video',via:'seekbar'})})}}</script>`;
const PRIOR_COACH = `<!doctype html><meta charset=utf-8><body>${LOCKED_SIDEBAR}<div data-testid="course-frame-content"><h1>Talk with Coach</h1><button id=sd>Start Dialogue</button></div><script>sd.onclick=()=>{sd.remove();const end=document.createElement('button');end.textContent='End Dialogue';document.querySelector('[data-testid="course-frame-content"]').append(end);end.onclick=()=>{const dlg=document.createElement('div');dlg.setAttribute('role','dialog');dlg.innerHTML='<p>End this session?</p><button id=yes>Yes, end the Dialogue</button>';document.body.append(dlg);yes.onclick=()=>{dlg.remove();document.querySelector('a[href*="/coach/c1/"]').setAttribute('aria-label','Dialogue, Talk with Coach, Completed, 5 min');const ta=document.createElement('button');ta.textContent='Try again';document.querySelector('[data-testid="course-frame-content"]').append(ta);fetch('/__done',{method:'POST',body:JSON.stringify({kind:'coach'})})}}}</script>`;
const PRIOR_PRACTICE = QUIZ.replace('fetch', '') + `<script>sub.onclick=()=>{window.submits++;fetch('/__done',{method:'POST',body:JSON.stringify({kind:'practice',honor:honor.checked})})}</script>`;
const UNLOCKED_FINAL = QUIZ + `<script>sub.onclick=()=>{window.submits++;fetch('/__done',{method:'POST',body:JSON.stringify({kind:'final',honor:honor.checked})})}</script>`;
const AUTO_DRAFT = '```json\n' + JSON.stringify({ answers: [{ q: 1, a: ['Bell and Co.'] }, { q: 2, a: ['Bell and Co. greets visitors promptly at the entrance.'] }] }) + '\n```';
const DROPDOWN_QUIZ = `<!doctype html><meta charset=utf-8><body>
<div role="presentation"><div aria-hidden="true" style="width:1px;height:1px"></div></div>
<div data-testid="course-frame-content">
  <div data-testid="part-Submission_MultipleFillableBlanksQuestion">
    <div data-testid="legend"><h3>1.</h3><p>Stage 1: <span class="rc-FillableBlank"><div class="cds-select-field-root"><div role="button" aria-haspopup="listbox" aria-expanded="false" id="dd1">Presynaptic neuron</div><input aria-hidden="true" tabindex="-1" value=""><svg data-testid="chevron-down-icon" width="24" height="24"><rect width="24" height="24"/></svg></div></span></p></div>
  </div>
  <div data-testid="part-Submission_MultipleFillableBlanksQuestion">
    <div data-testid="legend"><h3>2.</h3><p>Signal crosses <span class="rc-FillableBlank"><div class="cds-select-field-root"><div role="button" aria-haspopup="listbox" aria-expanded="false" id="dd2">Select answer</div><input aria-hidden="true" tabindex="-1" value=""><svg data-testid="chevron-down-icon" width="24" height="24"><rect width="24" height="24"/></svg></div></span> to <span class="rc-FillableBlank"><div class="cds-select-field-root"><div role="button" aria-haspopup="listbox" aria-expanded="false" id="dd3">Select answer</div><input aria-hidden="true" tabindex="-1" value=""><svg data-testid="chevron-down-icon" width="24" height="24"><rect width="24" height="24"/></svg></div></span>.</p></div>
  </div>
</div>
<script>
const OPTS = { dd1: ['Chemical message', 'Presynaptic neuron', 'Synaptic cleft'], dd2: ['Synaptic cleft', 'Axon'], dd3: ['Dendrite', 'Soma'] };
document.querySelectorAll('[aria-haspopup="listbox"]').forEach(btn => {
  btn.addEventListener('click', () => {
    btn.setAttribute('aria-expanded', 'true');
    const pop = document.createElement('div');
    pop.setAttribute('role', 'presentation');
    pop.className = 'dd-pop';
    const bd = document.createElement('div');
    bd.setAttribute('aria-hidden', 'true');
    bd.style = 'position:fixed;inset:0';
    bd.onclick = () => { btn.setAttribute('aria-expanded', 'false'); pop.remove(); };
    const lb = document.createElement('div');
    lb.setAttribute('role', 'listbox');
    OPTS[btn.id].forEach((label, idx) => {
      const o = document.createElement('div');
      o.setAttribute('role', 'option');
      o.setAttribute('data-value', 'v' + idx);
      const isSel = btn.textContent.trim() === label;
      o.setAttribute('aria-selected', String(isSel));
      o.innerHTML = '<div>' + label + '</div>' + (isSel ? '<div class="cds-selectOption-icon"><svg><title>selected</title></svg></div>' : '');
      o.onclick = () => { btn.textContent = label; btn.setAttribute('aria-expanded', 'false'); pop.remove(); };
      lb.append(o);
    });
    pop.append(bd, lb);
    document.body.append(pop);
  });
});
</script>`;
const DROPDOWN_REPLY = '{"answers":[{"q":1,"a":["B"]},{"q":2,"a":["A"]},{"q":3,"a":["A"]}]}';

// The Grades page as Coursera lays it out: rows of cells, and the assignment's two parts under one title.
const row = (link, name, status, date) => `<div role=row><div role=cell><a href="/learn/demo/${link}">${name}</a></div><div role=cell>${status}</div><div role=cell><p>${date}</p><p>11:59 PM PST</p></div></div>`;
const LANDING = `<!doctype html><meta charset=utf-8><body style="height:900px"><h1>Grades</h1><div role=rowgroup>${row('assignment-submission/a/one', 'Pay basics', 'Passed', 'Jan 4, 2099')}${row('assignment-submission/b/two', 'Hiring basics', '--', 'Jan 13, 2099')}
<div role=presentation><div role=row><div>Your HR Landscape</div><p>Submit your assignment and review 3 peers' assignments to get your grade.</p></div>${row('peer/abc/report', 'Submit your assignment', '--', 'Jan 8, 2099')}${row('peer/abc/report/give-feedback', "Review 3 peers' assignments.", '--', 'Jan 11, 2099')}</div></div>`;

// Ten pictures fit in one message, so twelve need two. All but the first are lazy and far down the page.
const PICTURES = `<!doctype html><meta charset=utf-8><body><main>${Array.from({ length: 12 }, (_, i) => `<section style="margin-bottom:1500px"><p>Which shape is in picture ${i + 1}?</p><img loading=lazy src="https://d3njjcbhbojbot.cloudfront.net/p${i}.svg">
${i === 4 ? '<video width=200 height=100></video>' : ''}<label><input type=radio name=q${i}>square</label><label><input type=radio name=q${i}>circle</label></section>`).join('')}</main>`;
const AUDIO = `<!doctype html><meta charset=utf-8><body><main><section><p>What does the speaker order?</p><audio controls src="https://d3njjcbhbojbot.cloudfront.net/a.mp3"><track kind=captions srclang=en src="/subs.vtt"></audio><label><input type=radio name=q0>tea</label><label><input type=radio name=q0>coffee</label></section>
<section><p>Which word do you hear?</p><audio src="https://d3njjcbhbojbot.cloudfront.net/b.mp3"></audio><label><input type=radio name=q1>ship</label><label><input type=radio name=q1>sheep</label></section></main>`;
const VTT = 'WEBVTT\n\n1\n00:00.000 --> 00:02.000\nI would like\n\n2\n00:02.000 --> 00:04.000\n<v Ann>a cup of tea';
const TWO = '{"answers":[{"q":1,"a":["A"]},{"q":2,"a":["B"]}]}';
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="60" height="60"><rect width="40" height="40"/></svg>';

const INSTRUCTIONS = `<!doctype html><meta charset=utf-8><body><main><h1>Field report</h1><p>Visit a shop and describe how it greets people. Your report needs an INTRODUCTION OF 100 WORDS and must name the shop. Graders look for one concrete detail.</p></main>`;
const PEER = `<!doctype html><meta charset=utf-8><body style="font:16px sans-serif;max-width:720px"><nav><input type=text aria-label="Search"></nav><div>Course menu</div><div data-testid="course-frame-content"><div role=tabpanel hidden>Old tab</div><div role=tabpanel><h1>Field report</h1><p>Use the data file. <a href="/files/visits.csv">visits.csv</a></p>
<div><h3>Project title</h3><input type=text id=title aria-label="Project Title"></div>
<div><h3>Describe the shop</h3><div contenteditable=true data-slate-editor=true id=rich style="min-height:40px;border:1px solid"><span data-slate-placeholder="true" contenteditable="false">Enter text here</span></div></div>
<div><h3>What did you learn?</h3><textarea id=own>My own words</textarea></div>
<div><h3>Upload your notes as a text file</h3><div class="rc-UppyFileUploader"><button type=button>Upload File</button><input type=file id=f1 accept=".txt"></div></div>
<div><h3>Upload the report as PDF</h3><div class="rc-UppyFileUploader"><button type=button>Upload File</button></div></div>
<div><h3>Upload a photo of the shop front</h3><div class="rc-UppyFileUploader"><button type=button>Upload File</button></div></div>
<div><h3>Share your work</h3><input type=text id=link aria-label="URL"></div>
<label><input type=checkbox id=honor>I understand the honor code</label><button id=sub>Submit</button></div></div><div id="chat-container"><textarea aria-label="Ask your question here"></textarea></div>
<script>window.submits=0;window.uploads=0;sub.onclick=()=>window.submits++;f1.onchange=()=>window.uploads++;
// Like Coursera's editor: it takes a paste, and breaks the page when its content is changed any other way.
rich.addEventListener('paste',e=>{e.preventDefault();const t=e.clipboardData.getData('text/plain');setTimeout(()=>{rich.innerHTML='';for(const l of t.split('\\n')){const p=document.createElement('p');p.textContent=l||'\\ufeff';rich.append(p)}},50)});
rich.addEventListener('input',()=>{document.body.innerHTML='Oops! Something went wrong.'});</script>`;
const DRAFT = '```json\n' + JSON.stringify({ answers: [{ q: 1, a: ['A warm welcome'] }, { q: 2, a: ['The shop is [YOUR shop name].\nIt greets people at the door.'] }, { q: 3, a: ['Should not be used'] },
  { q: 4, file: { name: '../../notes.exe', content: 'Line one\nLine two' } }, { q: 5, file: { name: 'report.pdf', content: 'Report text' } }, { q: 6, file: null, note: 'Take a photo of the shop front' }] }) + '\n```';

// The three sites, reduced to the markup the bridge relies on.
const chat = (site, mode, answer) => {
  const m = {
    chatgpt: { box: '<div id="prompt-textarea" class="ProseMirror" contenteditable="true"></div>', send: 'data-testid="send-button"', user: '<div data-user-message-bubble></div>', reply: '<div data-response-body><div data-dil-response></div></div>', out: '[data-dil-response]' },
    claude: { box: '<div data-testid="chat-input" contenteditable="true"></div>', send: 'aria-label="Send message"', user: '<div data-testid="user-message"></div>', reply: '<div data-testid="assistant-message"><div data-reply-words></div></div>', out: '[data-reply-words]' },
    gemini: { box: '<rich-textarea><div class="ql-editor" role="textbox" contenteditable="true"></div></rich-textarea>', send: 'aria-label="Send message"', user: '<user-query></user-query>', reply: '<model-response><message-content></message-content></model-response>', out: 'message-content' },
  }[site];
  return `<!doctype html><meta charset=utf-8><title>${site}</title><body style="white-space:pre-wrap"><main id=log></main><form>${m.box}<input type=file accept="${site === 'gemini' ? '' : 'image/*'}" multiple><span id=chips></span><button type=button ${m.send}>send</button></form>
<script>const mode=${JSON.stringify(mode)},box=document.querySelector('[contenteditable]'),file=document.querySelector('[type=file]');
const names=[];file.onchange=()=>{if(mode==='noimages')return;for(const f of file.files){names.push(f.name);const i=new Image(20,20);i.src=URL.createObjectURL(f);chips.append(i)}
if(mode==='notice'){const d=document.createElement('div');d.setAttribute('role','dialog');d.innerHTML='File added to chat only<button aria-label="Close dialog">x</button>';box.contentEditable='false';d.lastChild.onclick=e=>{e.stopPropagation();d.remove();box.contentEditable='true'};document.body.append(d)}};
if(mode==='truncate')box.addEventListener('input',()=>{if(box.innerText.length>300)box.innerText=box.innerText.slice(0,300)});
document.querySelector('button').onclick=()=>{const t=box.innerText;box.innerText='';fetch('/__sent',{method:'POST',body:JSON.stringify({site:${JSON.stringify(site)},text:t,images:names})});
const add=h=>{const d=document.createElement('div');d.innerHTML=h;log.append(d.firstChild);return log.lastChild};add(${JSON.stringify(m.user)}).textContent=t;
setTimeout(()=>{const r=add(${JSON.stringify(m.reply)}).querySelector(${JSON.stringify(m.out)}),a=${JSON.stringify(answer)};let n=0;const id=setInterval(()=>{n+=25;r.textContent=a.slice(0,n);if(mode==='busy')r.setAttribute('aria-busy','true');if(n>=a.length)clearInterval(id)},100)},800)};</script>`;
};

const GOOD = 'Here you go: {"answers":[{"q":1,"a":["A"]},{"q":2,"a":["C"]},{"q":3,"a":["B","C"]},{"q":4,"a":["3"]}]}';
const VAGUE = '{"answers":[{"q":1,"a":["not sure"]},{"q":2,"a":["A","B"]},{"q":3,"a":["B"]},{"q":4,"a":[]}]}';
const TWELVE = JSON.stringify({ answers: Array.from({ length: 12 }, (_, i) => ({ q: i + 1, a: ['A'] })) });
const START = { a: -1, b: -1, c: [0], d: '' };
const ALL = { a: 0, b: 2, c: [1, 2], d: '3' };

const SCENARIOS = {
  good: { choice: { service: 'chatgpt' }, sites: { chatgpt: ['ok', GOOD] }, picked: ALL, sentBy: ['chatgpt'], prompt: true },
  claude: { choice: { service: 'claude' }, sites: { claude: ['ok', GOOD] }, picked: ALL, sentBy: ['claude'], prompt: true },
  gemini: { choice: { service: 'gemini' }, sites: { gemini: ['ok', GOOD] }, picked: ALL, sentBy: ['gemini'], prompt: true },
  busy: { choice: { service: 'gemini' }, sites: { gemini: ['busy', GOOD] }, picked: ALL, sentBy: ['gemini'], prompt: true },
  vague: { choice: { service: 'chatgpt' }, sites: { chatgpt: ['ok', VAGUE] }, picked: { a: -1, b: -1, c: [1], d: '' }, sentBy: ['chatgpt'] },
  truncate: { choice: { service: 'chatgpt' }, sites: { chatgpt: ['truncate', GOOD] }, picked: START, sentBy: [], status: /Nothing was filled in.*NOT sent/ },
  backup: { choice: { service: 'chatgpt', backup: 'claude' }, sites: { chatgpt: ['truncate', GOOD], claude: ['ok', GOOD] }, picked: ALL, sentBy: ['claude'], status: /All 4 filled in/, notes: /Claude suggests/ },
  queue: { queue: true, choice: { service: 'claude' }, sites: { claude: ['ok', GOOD] }, picked: ALL, sentBy: ['claude', 'claude'], status: /All 4 filled in/ },
  newtabs: { newtabs: true, choice: { service: 'claude' }, sites: { claude: ['ok', GOOD] }, picked: ALL, sentBy: ['claude', 'claude'], status: /All 4 filled in/ },
  noimages: { choice: { service: 'chatgpt' }, sites: { chatgpt: ['noimages', GOOD] }, picked: START, sentBy: [], status: /images could not be attached/ },
  notice: { choice: { service: 'chatgpt' }, sites: { chatgpt: ['notice', GOOD] }, picked: ALL, sentBy: ['chatgpt'], prompt: true },
  pictures: { path: 'quiz/x', page: PICTURES, choice: { service: 'claude' }, sites: { claude: ['ok', TWELVE] }, sentBy: ['claude', 'claude'], status: /11 filled in, 1 needs you/ },
  audio: { path: 'quiz/x', page: AUDIO, choice: { service: 'gemini' }, sites: { gemini: ['ok', TWO] }, sentBy: ['gemini'], status: /All 2 filled in/ },
  audioclaude: { path: 'quiz/x', page: AUDIO, choice: { service: 'claude' }, sites: { claude: ['ok', TWO] }, sentBy: ['claude'], status: /1 filled in, 1 needs you/, notes: /Gemini can listen/ },
  landing: { landing: true, choice: { service: 'gemini' }, sites: {}, sentBy: [], status: /3 things left/ },
  graded: { graded: true, page: PEER, choice: { service: 'gemini' }, sites: { gemini: ['ok', [DRAFT, REVIEW_REPLY]] }, sentBy: ['gemini', 'gemini'], status: /All 3 filled in/ },
  auto: { auto: true, choice: { service: 'gemini' }, sites: { gemini: ['ok', [AUTO_QUIZ_REPLY, AUTO_DRAFT, REVIEW_REPLY]] }, sentBy: ['gemini', 'gemini', 'gemini', 'gemini', 'gemini'], status: /All graded work is done/ },
  autostop: { auto: true, autostop: true, choice: { service: 'gemini' }, sites: { gemini: ['busy', GOOD] }, sentBy: ['gemini'], status: /2 questions/ },
  dropdown: { path: 'quiz/drop', page: DROPDOWN_QUIZ, choice: { service: 'gemini' }, sites: { gemini: ['ok', DROPDOWN_REPLY] }, sentBy: ['gemini'], status: /All 3 filled in/ },
  locked: { auto: true, locked: true, choice: { service: 'gemini' }, sites: { gemini: ['ok', GOOD] }, sentBy: ['gemini', 'gemini'], status: /All graded work is done/ },
  review: { review: true, path: 'peer/abc/report/give-feedback', page: REVIEW_START, choice: { service: 'gemini' }, sites: { gemini: ['ok', REVIEW_REPLY] }, sentBy: ['gemini'], status: /Peer review \(2 left to complete\)/ },
  stale: { path: 'peer/abc/report/submit', page: PEER, choice: { service: 'gemini' }, sites: {}, sentBy: [], status: /Draft this assignment/ },
  update: { choice: { service: 'gemini' }, sites: {}, picked: START, sentBy: [], status: /4 questions/ },
  assignment: { path: 'peer/abc/report/submit', page: PEER, choice: { service: 'gemini' }, sites: { gemini: ['ok', DRAFT] }, sentBy: ['gemini'], status: /1 filled in, 5 need you/ },
};

async function run(name) {
  const s = SCENARIOS[name];
  const sent = [], done = [], errors = [], sessions = new Map();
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
      let body = '', code = 200, type = 'text/html; charset=utf-8';
      if (u.pathname === '/__sent') sent.push(JSON.parse(p.request.postData));
      else if (u.pathname === '/__done') done.push(JSON.parse(p.request.postData));
      else if (u.hostname === 'www.coursera.org' && p.resourceType === 'Document') body = u.pathname.endsWith('/assignments') ? (done.length >= 5 && s.auto ? AUTO_DONE_GRADES : s.locked ? LOCKED_GRADES : s.auto ? AUTO_GRADED : s.landing ? LANDING : s.graded ? GRADED : ASSIGNMENTS) : u.pathname.endsWith('/supplement/r1/welcome') ? PRIOR_READING : u.pathname.endsWith('/lecture/v1/intro') ? PRIOR_VIDEO : u.pathname.endsWith('/coach/c1/dialogue') ? PRIOR_COACH : u.pathname.endsWith('/assignment-submission/p1/practice') ? PRIOR_PRACTICE : u.pathname.endsWith('/assignment-submission/lockq/final') ? (done.length >= 4 ? UNLOCKED_FINAL : LOCKED_PAGE) : u.pathname.endsWith('/quiz/autoq') ? AUTO_QUIZ_COVER : u.pathname.endsWith('/quiz/autoq/attempt') ? AUTO_QUIZ : u.pathname.endsWith('/peer/auto/work/submit') ? AUTO_PEER : u.pathname.endsWith('/review-next') ? REVIEW_NEXT : u.pathname.endsWith('/give-feedback') ? (s.review || s.auto ? REVIEW_START : REVIEW) : /\/(instructions|abc\/report|auto\/work)$/.test(u.pathname) ? INSTRUCTIONS : s.page || QUIZ;
      else if (u.hostname.endsWith('.cloudfront.net')) { body = u.pathname.endsWith('.mp3') ? 'ID3 stand-in' : SVG; type = u.pathname.endsWith('.mp3') ? 'audio/mpeg' : 'image/svg+xml'; }
      else if (u.pathname === '/subs.vtt') { body = VTT; type = 'text/vtt'; }
      else if (site && p.resourceType === 'Document') {
        const [mode, ans] = s.sites[site] || ['ok', GOOD];
        body = chat(site, mode, Array.isArray(ans) ? ans[Math.min(sent.length, ans.length - 1)] : ans);
      }
      else code = 404;
      await cdp('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: code, responseHeaders: [{ name: 'content-type', value: type }, { name: 'access-control-allow-origin', value: '*' }], body: Buffer.from(body).toString('base64') }, sessionId).catch(() => 0);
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
  let status = '', quiz = null;
  try {
    await cdp('Fetch.enable', { patterns: [{ urlPattern: 'http*' }] });
    await cdp('Target.setDiscoverTargets', { discover: true });
    await cdp('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
    if (['update', 'stale'].includes(name)) { // without developer mode the browser switches an unpacked extension off when it reloads
      const page = await until(async () => { const t = (await cdp('Target.createTarget', { url: 'chrome://extensions/' })).targetId; await sleep(1500); return find(x => x.targetId === t); }, 10000, 'extensions page');
      await evaluate(page, 'chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true })');
    }
    // The update test changes files, so it works on a copy.
    const folder = name === 'update' ? join(dir, 'copy') : ROOT;
    if (name === 'update') for (const f of ['manifest.json', 'icons', ...'background settings extract panel today content ai_bridge popup options'.split(' ').map(n => n + '.js'), 'popup.html', 'options.html', 'ui.css', 'page.css']) cpSync(join(ROOT, f), join(folder, f), { recursive: true });
    const { id: ext } = await cdp('Extensions.loadUnpacked', { path: folder });
    const open = url => cdp('Target.createTarget', { url });
    const attached = targetId => until(() => find(t => t.targetId === targetId), 10000, 'page session');

    // The choice is made in the real popup, the way a person does it.
    const popup = await attached((await open(`chrome-extension://${ext}/popup.html`)).targetId);
    await until(() => evaluate(popup, `document.querySelector('#choice input[value=claude]') && document.readyState==='complete'`), 10000, 'popup');
    await sleep(300);
    await evaluate(popup, `document.querySelector('#choice input[value=${s.choice.service}]').click()`);
    await sleep(300);
    if (s.choice.backup) await evaluate(popup, `(()=>{const e=document.getElementById('ai-backup');e.value='${s.choice.backup}';e.dispatchEvent(new Event('change'))})()`);
    await sleep(300);
    const saved = await evaluate(popup, `QuizSettings.load()`);
    check(saved.service === s.choice.service && saved.backup === (s.choice.backup || 'none'), `popup saved ${JSON.stringify(saved)}`);
    const shot = async (session, file, dark = false) => {
      if (!SHOTS) return;
      mkdirSync(SHOTS, { recursive: true });
      await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] }, session);
      await sleep(300);
      writeFileSync(join(SHOTS, `${name}-${file}.png`), Buffer.from((await cdp('Page.captureScreenshot', {}, session)).data, 'base64'));
    };
    if (name === 'good') { await shot(popup, 'popup'); await shot(popup, 'popup-dark', true); }

    // A chat the person already has open must be left alone.
    const own = (await open('https://chatgpt.com/')).targetId;
    const inPanel = "document.getElementById('csa-panel')?.shadowRoot";
    const press = (session, button) => evaluate(session, `${inPanel}.getElementById('${button}').click()`);
    const has = (session, button) => () => evaluate(session, `!!${inPanel}?.getElementById('${button}')`).catch(() => false);
    const state = (session, wanted) => () => evaluate(session, `${JSON.stringify(wanted)}.includes(document.getElementById('csa-panel')?.dataset.state)`).catch(() => false);
    if (name === 'assignment') {
      const tab = await attached((await open('https://www.coursera.org/learn/demo/peer/abc/report/instructions')).targetId);
      await until(state(tab, ['instructions']), 15000, 'instructions');
    }
    if (name === 'update') {
      const edit = (f, a, b) => writeFileSync(join(folder, f), readFileSync(join(folder, f), 'utf8').replace(a, b));
      edit('manifest.json', /"version": "[^"]+"/, '"version": "99.0.0"');
      edit('content.js', "label: 'Suggest answers'", "label: 'From the new copy'");
    }
    quiz = await attached((await open(`https://www.coursera.org/learn/demo/${s.path || (s.landing || s.queue || s.graded || s.newtabs || s.auto ? 'home/assignments' : 'quiz/x')}`)).targetId);
    const button = s.auto ? 'all-auto' : s.newtabs ? 'all-tabs' : s.landing || s.queue || s.graded ? 'all' : 'answer'; // s.landing presses nothing, it only looks
    if (!['all', 'all-tabs', 'all-auto'].includes(button)) await until(state(quiz, ['ready']), 15000, 'panel');
    await until(has(quiz, button), 15000, 'panel button');
    if (name === 'update') await until(() => evaluate(quiz, `${inPanel}.getElementById('answer').textContent==='From the new copy'`).catch(() => false), 20000, 'the new copy to run');
    if (['good', 'assignment'].includes(name)) await shot(quiz, 'ready');
    if (name === 'assignment') await evaluate(quiz, `(()=>{const n=${inPanel}.getElementById('notes');n.value='The door has a bell';n.dispatchEvent(new Event('input'))})()`);
    if (name === 'stale') { // the extension is reloaded while this page stays open
      await evaluate(popup, 'chrome.runtime.reload()').catch(() => 0);
      await sleep(400);
      await evaluate(quiz, `${inPanel}.getElementById('answer')?.click()`);
      await sleep(2000);
      await evaluate(quiz, `${inPanel}.getElementById('stop')?.click()`);
      await until(has(quiz, 'refresh'), 6000, 'the refresh button').catch(async e => { throw new Error(`${e.message}. Panel: ${await evaluate(quiz, `${inPanel}.querySelector('.panel').innerText.replace(/\\n+/g,' / ')`)}`); });
      await shot(quiz, 'refresh');
      await press(quiz, 'refresh');
      await sleep(1500);
      await until(state(quiz, ['ready']), 15000, 'the panel after the refresh');
    }
    if (!['update', 'stale'].includes(name) && !s.landing) await press(quiz, button);

    // An answer that belongs to another task arrives first and must be ignored.
    await sleep(2500);
    const stale = GOOD.replace('"q":1,"a":["A"]', '"q":1,"a":["B"]');
    if (!['update', 'stale'].includes(name)) await evaluate(popup, `chrome.tabs.query({}).then(ts=>Promise.all(ts.map(t=>chrome.tabs.sendMessage(t.id,{type:'AI_RESULT',taskId:'older-quiz',text:${JSON.stringify(stale)}}).catch(()=>0))))`);

    if (s.landing) {
      const local = d => new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      const look = session => evaluate(session, `(r=>({items:[...r.querySelectorAll('.items a')].map(a=>[a.querySelector('strong').textContent,a.querySelector('.what span').textContent,a.querySelector('.what span:last-child').textContent.split(',')[0],new URL(a.href).pathname]),bar:r.querySelectorAll('.bar .done').length+' of '+r.querySelectorAll('.bar span').length,draft:r.querySelector('details')?.open}))(${inPanel})`);
      const first = await look(quiz);
      const due = d => `Due ${local(`${d}, 2099 11:59 PM PST`)}`;
      check(JSON.stringify(first.items) === JSON.stringify([
        ['Your HR Landscape', 'Assignment', due('Jan 8'), '/learn/demo/peer/abc/report'],
        ['Your HR Landscape', "Review 3 peers' assignments", due('Jan 11'), '/learn/demo/peer/abc/report/give-feedback'],
        ['Hiring basics', 'Quiz', due('Jan 13'), '/learn/demo/assignment-submission/b/two']]), `list ${JSON.stringify(first.items)}`);
      check(first.bar === '1 of 4' && first.draft === false, `progress ${first.bar}, drafting open ${first.draft}`);
      await shot(quiz, 'grades');
      const lesson = await attached((await open('https://www.coursera.org/learn/demo/lecture/x/a-lesson')).targetId);
      await until(async () => (await look(lesson).catch(() => ({}))).items?.length === 3, 15000, 'the open panel on a lesson');
      await shot(lesson, 'lesson-open');
      await evaluate(lesson, `${inPanel}.querySelector('button.icon').click()`);
      await until(() => evaluate(lesson, `${inPanel}.querySelector('.panel.closed')?.innerText.trim()==='3 left. ${due('Jan 8')}'`).catch(() => false), 5000, 'the minimized panel on a lesson');
      await shot(lesson, 'lesson-small');
    } else if (s.graded) {
      const at = path => () => evaluate(quiz, `location.pathname===${JSON.stringify(path)}`).catch(() => false);
      await until(async () => (await at('/learn/demo/peer/abc/report/submit')()) && (await state(quiz, ['done'])()) && (await has(quiz, 'next')()), 45000, 'draft on the submission form');
      const draft = await evaluate(quiz, `({title:title.value,rich:rich.innerText,own:own.value,honor:honor.checked,submits:window.submits,panel:${inPanel}.querySelector('.panel').innerText})`);
      check(draft.title === 'A warm welcome' && /greets people at the door/.test(draft.rich) && draft.own === 'My own words', `draft ${JSON.stringify(draft)}`);
      check(!draft.honor && draft.submits === 0 && /nothing has been submitted/.test(draft.panel), 'the draft was ticked, submitted or not explained');
      check(/INTRODUCTION OF 100 WORDS/.test(sent[0]?.text), 'the instructions page was not read on the way');
      await shot(quiz, 'submission');
      await press(quiz, 'next');
      await until(async () => (await at('/learn/demo/peer/abc/report/give-feedback')()) && (await state(quiz, ['done'])()) && (await evaluate(quiz, `comment.value!==''`).catch(() => false)), 40000, 'drafted peer review');
      const rev = await evaluate(quiz, `({yes:yes.checked,r2:[...document.querySelectorAll('input[name=r2]')].findIndex(x=>x.checked),comment:comment.value,submits:window.submits,panel:${inPanel}.querySelector('.panel').innerText})`);
      check(rev.yes && rev.r2 === 1 && /Clear scope/.test(rev.comment) && rev.submits === 0, `peer review ${JSON.stringify(rev)}`);
      check(/Nothing has been submitted/.test(rev.panel), 'review missing manual submit notice');
      check(!(await has(quiz, 'next')()) && await has(quiz, 'leave')(), 'finished work is still on the list');
    } else if (s.autostop) {
      await until(() => sent.length >= 1 && find(t => t.type === 'page' && t.url.startsWith('https://gemini.google.com/')) && has(quiz, 'stop')(), 40000, 'auto mode to reach active quiz');
      await press(quiz, 'stop');
      await until(state(quiz, ['ready']), 15000, 'stop to return cleanly to ready');
      await sleep(1500);
      check(await state(quiz, ['ready'])(), 'auto mode restarted after Stop');
      check(!find(t => t.type === 'page' && t.url.startsWith('https://gemini.google.com/')), 'Gemini tab was not closed on Stop');
      check(done.length === 0, `unexpected submit after Stop: ${JSON.stringify(done)}`);
    } else if (s.locked) {
      await until(async () => done.length === 5 && (await evaluate(quiz, `location.pathname==="/learn/demo/home/assignments"`).catch(() => false)) && (await state(quiz, ['course'])()), 120000, 'locked prior work, unlocked final, and redirect to grades');
      check(done.map(x => x.kind).join() === 'reading,video,coach,practice,final', `locked order ${JSON.stringify(done)}`);
      check(done[1].via === 'seekbar', `expected seekbar video skip ${JSON.stringify(done[1])}`);
      check(done[3].honor && done[4].honor, `locked honor ${JSON.stringify(done)}`);
    } else if (s.auto) {
      await until(async () => done.length === 5 && (await evaluate(quiz, `location.pathname==="/learn/demo/home/assignments"`).catch(() => false)) && (await state(quiz, ['course'])()), 150000, 'auto mode to finish all 5 submissions and redirect to grades');
      check(done.map(x => `${x.kind}${x.peer || ''}`).join() === 'quiz,assignment,review1,review2,review3', `auto order ${JSON.stringify(done)}`);
      check(done[0].honor && done[0].a && done[0].code === 'ans = 120', `auto quiz ${JSON.stringify(done[0])}`);
      check(sent[0]?.text.includes('print(12/(1+2)+2**2)') && sent[0]?.text.includes('ans = ___') && !sent[0]?.text.includes('Do you understand?.'), `auto quiz prompt ${sent[0]?.text}`);
      check(done[1].honor && done[1].title === 'Bell and Co.' && /greets visitors/.test(done[1].body), `auto assignment ${JSON.stringify(done[1])}`);
      check(done.slice(2).every(r => r.r1 && r.r2 && /Clear scope/.test(r.overall)), `auto reviews ${JSON.stringify(done.slice(2))}`);
    } else if (s.review) {
      await until(state(quiz, ['done']), 40000, 'first peer review drafted');
      const p = sent[0]?.text.replace(/\u00a0/g, ' ') || '';
      check(p.includes('Submission title: COORDINATION') && p.includes('Bell and Co.') && !p.includes('Share your thoughts'), `review prompt ${p.slice(0, 200)}`);
      const filled = await evaluate(quiz, `({r1:r1b.checked,r2:r2b.checked,overall:overall.value,extra:document.getElementById('extra-comment').value,submits:window.submits})`);
      check(filled.r1 && filled.r2 && /Clear scope/.test(filled.overall) && filled.extra === '' && filled.submits === 0, `review filled ${JSON.stringify(filled)}`);
      await evaluate(quiz, `sub.click();window.submits=0`);
      await until(async () => (await state(quiz, ['ready'])()) && /2 left to complete/.test(await evaluate(quiz, `${inPanel}.querySelector('[role=status]').innerText`)), 10000, 'next peer to become ready');
    } else if (s.newtabs) {
      const tabOne = await until(() => find(t => t.type === 'page' && t.url.includes('/learn/demo/quiz/one')), 20000, 'first quiz tab');
      const tabTwo = await until(() => find(t => t.type === 'page' && t.url.includes('/learn/demo/quiz/two')), 60000, 'second quiz tab');
      await until(state(tabOne, ['done']), 20000, 'first tab drafted');
      await until(state(tabTwo, ['done']), 40000, 'second tab drafted');
      quiz = tabTwo;
    } else if (s.queue) {
      await until(async () => (await state(quiz, ['done'])()) && (await has(quiz, 'next')()), 40000, 'first quiz');
      await press(quiz, 'next');
      await sleep(1500);
      await until(state(quiz, ['done']), 40000, 'second quiz');
    } else {
      if (name === 'good') await shot(quiz, 'busy');
      await until(state(quiz, ['update', 'stale'].includes(name) ? ['ready'] : ['done', 'failed']), 90000, 'finish');
    }
    status = await evaluate(quiz, `${inPanel}.querySelector('[role=status]').innerText.replace(/\\n/g,' ')`);
    await shot(quiz, 'quiz');
    if (name === 'assignment') { await evaluate(quiz, `scrollTo(0,99999)`); await shot(quiz, 'files'); }
    const notes = await evaluate(quiz, `[...document.querySelectorAll('.csa-note')].map(n=>n.innerText).join('\\n---\\n')`);
    if (s.notes) check(s.notes.test(notes), 'unexpected notes');
    const page = s.landing || s.auto ? { honor: false, submits: 0 } : await evaluate(quiz, `(()=>{const q=n=>[...document.querySelectorAll('input[name='+n+']')];return {picked:${!s.page}?{a:q('a').findIndex(x=>x.checked),b:q('b').findIndex(x=>x.checked),c:q('c').flatMap((x,i)=>x.checked?[i]:[]),d:q('d')[0].value}:undefined,honor:!!document.getElementById('honor')?.checked,submits:window.submits||0}})()`);
    if (name.startsWith('audio')) {
      const p = sent[0]?.text.replace(/\u00a0/g, ' ') || '';
      check(p.includes('what is said: I would like a cup of tea]'), 'captions are missing');
      check(sent[0]?.images.join() === (name === 'audio' ? 'Q2-audio1.mp3' : ''), `files ${sent[0]?.images}`);
      check(p.includes(name === 'audio' ? '[audio: attached file Q2-audio1.mp3]' : '[audio that could not be sent]'), 'recording is not described');
    }
    if (name === 'pictures') {
      check(sent.map(x => x.images.length).join() === '10,2', `pictures per message ${sent.map(x => x.images.length)}`);
      check(/^Q11 /m.test(sent[1]?.text) && !/^Q10 /m.test(sent[1]?.text), 'second message has the wrong questions');
      check(/\[video that could not be sent\]/.test(sent[0]?.text) && /audio or video, could not be sent/.test(notes), 'the video was not flagged');
    }
    if (name === 'dropdown') {
      const dd = await evaluate(quiz, `({vals:[dd1.textContent.trim(),dd2.textContent.trim(),dd3.textContent.trim()],openPop:document.querySelectorAll('.dd-pop').length})`);
      check(dd.vals.join() === 'Presynaptic neuron,Synaptic cleft,Dendrite' && dd.openPop === 0, `dropdown state ${JSON.stringify(dd)}`);
      const p = sent[0]?.text.replace(/\u00a0/g, ' ') || '';
      const normP = p.replace(/\s+/g, ' ');
      check(normP.includes('Stage 1: [____]') && normP.includes('Signal crosses [____] to [blank]') && normP.includes('Signal crosses [blank] to [____]'), `dropdown blanks ${p}`);
      const qBody = p.slice(p.indexOf('Q1 '));
      check(!qBody.includes('selected') && !/\[image/i.test(qBody) && sent[0]?.images.length === 0, `dropdown prompt leaked icon/selected: ${p}`);
    }
    if (name === 'assignment') {
      const a = await evaluate(quiz, `({title:title.value,rich:rich.innerText,own:own.value,link:link.value,uploads:window.uploads,files:f1.files.length,buttons:[...document.querySelectorAll('.csa-note button')].map(b=>b.textContent)})`);
      check(a.title === 'A warm welcome' && /greets people at the door/.test(a.rich), `text parts ${JSON.stringify(a)}`);
      check(a.own === 'My own words' && a.link === '' && a.uploads === 0 && a.files === 0, `touched something it must not: ${JSON.stringify(a)}`);
      check(a.buttons.includes('Download notes.txt') && a.buttons.includes('Download report.txt'), `buttons ${a.buttons}`);
      check(/asks for \.pdf/.test(notes) && /Take a photo/.test(notes) && /1 place marked/.test(notes), 'notes miss the PDF, photo or [YOUR ...] advice');
      const p = sent[0]?.text.replace(/\u00a0/g, ' ') || '';
      for (const part of ['INTRODUCTION OF 100 WORDS', 'The door has a bell', 'Q4 [FILE: .txt]', 'Upload your notes as a text file']) check(p.includes(part), `prompt lacks ${part}`);
      check(!/^Q7/m.test(p) && !/Search|Course menu|Ask your question/.test(p), 'prompt has the link, menu, chat or search box');
    }

    if (!s.page && !s.landing && !s.auto) check(JSON.stringify(page.picked) === JSON.stringify(s.picked), `picked ${JSON.stringify(page.picked)}, expected ${JSON.stringify(s.picked)}`);
    if (!s.auto) {
      check(page.honor === false, 'honor pledge was ticked');
      check(page.submits === 0, `submit was clicked ${page.submits} times`);
    }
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
    if (!status) status = (quiz ? await evaluate(quiz, `document.getElementById('csa-panel')?.shadowRoot?.querySelector('.panel')?.innerText.replace(/\\n+/g,' | ')`).catch(() => '') : '') + ` (sent=${sent.length}, done=${done.map(x => x.kind + (x.peer || '')).join(',')}, errs=${errors.join(';')})`;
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
