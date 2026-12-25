// today.js — what is left in this course, for the panel's first view. It only reads the Grades page and links to it.
(function () {
  'use strict';
  const GRADED = /\/(quiz|exam|assignment-submission|peer)\//;
  const DAY = 86400000;

  const linksOn = page => [...page.querySelectorAll('a[href]')].filter(a => GRADED.test(new URL(a.href).pathname));
  const lines = el => el.innerText.split('\n').map(s => s.trim()).filter(Boolean);

  // The largest element around this link that holds no other graded item.
  function around(link, links, same) {
    let el = link;
    while (el.parentElement && el.parentElement !== document.body && !links.some(l => !same(l) && el.parentElement.contains(l))) el = el.parentElement;
    return el;
  }

  // "Jan 8, 2027" and "11:59 PM PST" as one moment. Coursera leaves the year out for this year's dates.
  function due(text, now = Date.now()) {
    const day = text.match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* (\d{1,2})(?:, (\d{4}))?/);
    if (!day) return null;
    const time = text.match(/\b\d{1,2}:\d{2} [AP]M(?: [A-Z]{3,4})?\b/)?.[0] || '11:59 PM';
    const at = year => {
      const t = Date.parse(`${day[1]} ${day[2]}, ${year} ${time}`);
      return Number.isNaN(t) ? Date.parse(`${day[1]} ${day[2]}, ${year} ${time.replace(/ [A-Z]{3,4}$/, '')}`) : t;
    };
    if (day[3]) return at(day[3]);
    return at(new Date(now).getFullYear());
  }

  function read(isFinished) {
    const links = linksOn(document);
    const seen = new Set();
    const items = [];
    for (const a of links) {
      const path = new URL(a.href).pathname;
      if (seen.has(path)) continue;
      seen.add(path);
      const peer = path.match(/\/peer\/[^/]+\//)?.[0];
      const review = /\/(give-feedback|review-next|review)(\/|$)/.test(path);
      const label = a.innerText.trim();
      const title = peer ? lines(around(a, links, l => new URL(l.href).pathname.includes(peer)))[0] || label : label;
      items.push({
        url: a.href, title, kind: review ? label.replace(/\.$/, '') : peer ? 'Assignment' : 'Quiz',
        due: due(around(a, links, l => l.href === a.href).innerText), done: isFinished(a, links),
      });
    }
    return items.sort((a, b) => (a.due ?? Infinity) - (b.due ?? Infinity));
  }

  function when(t, now = Date.now()) {
    if (!t) return { text: 'No due date shown', late: false };
    const midnight = d => new Date(d).setHours(0, 0, 0, 0);
    const days = Math.round((midnight(t) - midnight(now)) / DAY);
    const clock = new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const date = new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' });
    if (t < now) return { text: `Was due ${date}, ${clock}`, late: true };
    if (days === 0) return { text: `Due today, ${clock}`, late: true };
    if (days === 1) return { text: `Due tomorrow, ${clock}`, late: true };
    return { text: `Due ${date}, ${clock}`, late: false, left: `${days} days` };
  }

  const key = slug => `left:${slug}`;
  const save = (slug, items) => chrome.storage.local.set({ [key(slug)]: { items, at: Date.now() } });
  const load = async slug => (await chrome.storage.local.get(key(slug)))[key(slug)] || null;

  globalThis.CourseToday = { read, due, when, save, load, any: () => linksOn(document).length > 0 };
})();
