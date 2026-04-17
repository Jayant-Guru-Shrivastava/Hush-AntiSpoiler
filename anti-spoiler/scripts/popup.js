const DEFAULT_MODEL = 'gemini-3.1-pro-preview';

document.addEventListener('DOMContentLoaded', async () => {
  const viewMain = document.getElementById('view-main');
  const viewSettings = document.getElementById('view-settings');
  const btnToSettings = document.getElementById('btn-to-settings');
  const btnToMain = document.getElementById('btn-to-main');
  const btnSummarize = document.getElementById('btn-summarize');
  const statusEl = document.getElementById('status');

  const apiKeyEl = document.getElementById('api-key');
  const modelEl = document.getElementById('model');
  const strictEl = document.getElementById('strict');
  const btnSave = document.getElementById('btn-save');
  const saveStatus = document.getElementById('save-status');

  function show(view) {
    if (view === 'settings') {
      viewMain.classList.add('hidden');
      viewSettings.classList.remove('hidden');
      apiKeyEl.focus();
    } else {
      viewSettings.classList.add('hidden');
      viewMain.classList.remove('hidden');
    }
  }

  async function loadSettings() {
    const stored = await chrome.storage.local.get(['geminiApiKey', 'geminiModel', 'strictMode']);
    apiKeyEl.value = stored.geminiApiKey || '';
    modelEl.value = stored.geminiModel || DEFAULT_MODEL;
    strictEl.checked = !!stored.strictMode;
    return stored;
  }

  async function refreshMainState() {
    const { geminiApiKey } = await chrome.storage.local.get('geminiApiKey');
    if (!geminiApiKey) {
      btnSummarize.disabled = true;
      statusEl.classList.remove('ok');
      statusEl.innerHTML = 'No API key. <a id="setup-link">Add one →</a>';
      const link = document.getElementById('setup-link');
      if (link) link.addEventListener('click', () => show('settings'));
    } else {
      btnSummarize.disabled = false;
      statusEl.textContent = '';
    }
  }

  async function loadTabPreview() {
    const previewEl = document.getElementById('preview-title');
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab) return;
      if (!tab.url || !/^https?:/.test(tab.url)) {
        previewEl.textContent = 'Not a regular web page';
        previewEl.classList.add('empty');
        return;
      }
      previewEl.textContent = tab.title || tab.url;
      previewEl.classList.remove('empty');
    } catch (_) {
      previewEl.textContent = '—';
      previewEl.classList.add('empty');
    }
  }

  // Navigation
  btnToSettings.addEventListener('click', async () => {
    await loadSettings();
    show('settings');
  });
  btnToMain.addEventListener('click', () => show('main'));

  // Save
  btnSave.addEventListener('click', async () => {
    const apiKey = apiKeyEl.value.trim();
    const model = modelEl.value.trim() || DEFAULT_MODEL;
    const strict = strictEl.checked;
    await chrome.storage.local.set({
      geminiApiKey: apiKey,
      geminiModel: model,
      strictMode: strict
    });
    saveStatus.classList.add('ok');
    saveStatus.textContent = 'Saved ✓';
    await refreshMainState();
    setTimeout(() => {
      saveStatus.textContent = '';
      show('main');
    }, 700);
  });

  // Summarize
  btnSummarize.addEventListener('click', async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) return;

    if (!tab.url || !/^https?:/.test(tab.url)) {
      statusEl.textContent = 'Only works on regular web pages.';
      return;
    }

    btnSummarize.disabled = true;
    btnSummarize.textContent = 'Opening…';

    try {
      let injected = false;
      try {
        const resp = await chrome.tabs.sendMessage(tab.id, { type: 'PING' });
        injected = !!(resp && resp.ok);
      } catch (_) { /* not injected yet */ }

      if (!injected) {
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: ['lib/extractor.js', 'scripts/overlay.js']
        });
        await chrome.scripting.insertCSS({
          target: { tabId: tab.id },
          files: ['styles/overlay.css']
        });
      }
      await chrome.tabs.sendMessage(tab.id, { type: 'ACTIVATE' });
      window.close();
    } catch (e) {
      statusEl.textContent = 'Failed to open overlay: ' + (e.message || e);
      btnSummarize.disabled = false;
      btnSummarize.textContent = 'Summarize (Spoiler-Safe)';
    }
  });

  await refreshMainState();
  await loadTabPreview();
});
