// background.js — opens one fresh AI tab per task, hands the task to that tab only, and returns its answer.

const NEW_CHAT = {
  chatgpt: 'https://chatgpt.com/',
  claude: 'https://claude.ai/new',
  gemini: 'https://gemini.google.com/app',
};
const IMAGE_HOSTS = /(^|\.)(coursera\.org|cloudfront\.net|amazonaws\.com)$/;

// Tasks live in session storage because Chrome may stop this worker while the AI is still writing.
const key = tabId => `task:${tabId}`;
const getTask = async tabId => (await chrome.storage.session.get(key(tabId)))[key(tabId)];
const putTask = (tabId, task) => chrome.storage.session.set({ [key(tabId)]: task });
const dropTask = tabId => chrome.storage.session.remove(key(tabId));

const tell = (task, message) =>
  chrome.tabs.sendMessage(task.quizTabId, { ...message, taskId: task.taskId }).catch(() => undefined);

async function openBeside(tab, url, active) {
  const base = { url, active };
  if (tab?.windowId !== undefined) base.windowId = tab.windowId;
  if (tab?.index !== undefined) base.index = tab.index + 1;
  try {
    return await chrome.tabs.create({ ...base, openerTabId: tab.id });
  } catch {
    return chrome.tabs.create({ url, active, ...(tab?.windowId !== undefined ? { windowId: tab.windowId } : {}) })
      .catch(() => chrome.tabs.create({ url, active }));
  }
}

async function askAi(message, quizTab) {
  const url = NEW_CHAT[message.service];
  if (!url) throw new Error('Unknown AI service.');
  const tab = await openBeside(quizTab, url, false);
  try {
    await putTask(tab.id, {
      taskId: message.taskId,
      quizTabId: quizTab.id,
      prompt: message.prompt,
      images: message.images,
      thinking: message.thinking === true,
    });
  } catch (e) {
    await chrome.tabs.remove(tab.id).catch(() => undefined);
    throw new Error('The question images are too large to pass on. Nothing was sent.');
  }
  return { ok: true };
}

/** Gives a tab its task once. A page that reloads after that must not send the questions a second time. */
async function claimTask(tabId) {
  const task = await getTask(tabId);
  if (!task) return { task: null };
  if (task.claimed) {
    await tell(task, { type: 'AI_RESULT', error: 'The AI page reloaded while working. Check that tab, then try again.' });
    await dropTask(tabId);
    return { task: null };
  }
  const { quizTabId, taskId } = task;
  await putTask(tabId, { quizTabId, taskId, claimed: true });
  return { task: { taskId, prompt: task.prompt, images: task.images, thinking: task.thinking } };
}

async function finish(tabId, message) {
  const task = await getTask(tabId);
  if (!task || (message.taskId && message.taskId !== task.taskId)) return;
  await dropTask(tabId);
  await tell(task, { type: 'AI_RESULT', text: message.text, error: message.error, thinking: message.thinking });
  // The chat stays in the AI's own history. After an error the tab stays open so the cause can be seen.
  if (!message.error) await chrome.tabs.remove(tabId).catch(() => undefined);
}

async function cancel(taskId, close = false) {
  const all = await chrome.storage.session.get(null);
  for (const [k, task] of Object.entries(all)) {
    if (k.startsWith('task:') && task.taskId === taskId) {
      await chrome.storage.session.remove(k);
      if (close) {
        const tabId = Number(k.slice(5));
        if (Number.isFinite(tabId)) await chrome.tabs.remove(tabId).catch(() => undefined);
      }
    }
  }
}

async function fetchFile(url, wanted) {
  const u = new URL(url);
  if (u.protocol !== 'https:' || !IMAGE_HOSTS.test(u.hostname)) return {};
  const res = await fetch(u.href, { credentials: 'omit' });
  const type = res.headers.get('content-type') || '';
  if (!res.ok || !wanted.test(type) || Number(res.headers.get('content-length')) > 20e6) return {};
  const bytes = new Uint8Array(await res.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { dataUrl: `data:${type.split(';')[0]};base64,${btoa(binary)}` };
}

/**
 * A folder loaded with "Load unpacked" keeps running its old copy after the files change. This reloads it when the
 * folder holds another version, but never while an AI is working on something.
 */
async function checkVersion() {
  const onDisk = await fetch(chrome.runtime.getURL('manifest.json'), { cache: 'no-store' }).then(r => r.json()).catch(() => null);
  if (!onDisk?.version || onDisk.version === chrome.runtime.getManifest().version) return {};
  if (Object.keys(await chrome.storage.session.get(null)).some(k => k.startsWith('task:'))) return {};
  setTimeout(() => chrome.runtime.reload(), 200);
  return { updating: onDisk.version };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const tab = sender.tab;
  if (!tab) return false;
  const work = {
    ASK_AI: () => askAi(message, tab),
    CHECK_VERSION: checkVersion,
    CANCEL_AI: () => cancel(message.taskId, message.close),
    OPEN_NEXT_TAB: async () => {
      const u = new URL(message.url);
      if (u.protocol !== 'https:' || !/(^|\.)coursera\.org$/.test(u.hostname)) throw new Error('Invalid tab URL.');
      await openBeside(tab, u.href, message.active === true);
      return { ok: true };
    },
    FETCH_IMAGE: () => fetchFile(message.url, /^image\//),
    FETCH_MEDIA: () => fetchFile(message.url, /^(audio\/|text\/(vtt|plain))/),
    BRIDGE_READY: () => claimTask(tab.id),
    BRIDGE_BLOCKED: () => finish(tab.id, { error: message.reason }),
    BRIDGE_RESULT: () => finish(tab.id, message),
    BRIDGE_PROGRESS: async () => {
      const task = await getTask(tab.id);
      if (task && task.taskId === message.taskId) await tell(task, { type: 'AI_PROGRESS', stage: message.stage });
    },
  }[message.type];
  if (!work) return false;
  work().then(r => sendResponse(r ?? {}), e => sendResponse({ error: e.message }));
  return true;
});

chrome.tabs.onRemoved.addListener(async tabId => {
  const task = await getTask(tabId);
  if (!task) return;
  await dropTask(tabId);
  await tell(task, { type: 'AI_RESULT', error: 'The AI tab was closed before it answered.' });
});
