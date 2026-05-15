(function () {
  if (window.__hushOverlayInstalled) return;
  window.__hushOverlayInstalled = true;

  const NS = 'hush-root';

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || !msg.type) return;
    if (msg.type === 'PING') {
      sendResponse({ ok: true, active: !!document.getElementById(NS) });
      return;
    }
    if (msg.type === 'ACTIVATE') {
      try { activate(); } catch (e) { console.error('[Hush] activate error', e); }
      sendResponse({ ok: true });
      return;
    }
    if (msg.type === 'DEACTIVATE') {
      deactivate();
      sendResponse({ ok: true });
      return;
    }
  });

  function deactivate() {
    const root = document.getElementById(NS);
    if (root) root.remove();
  }

  function activate() {
    const existing = document.getElementById(NS);
    if (existing) existing.remove();

    const page = (window.InkView && window.InkView.extract) ? window.InkView.extract(document) : null;
    const root = buildOverlay(page);
    document.documentElement.appendChild(root);

    if (!page) {
      setError(root, 'Could not extract article content from this page.');
      return;
    }
    if ((page.wordCount || 0) < 300) {
      setError(root, 'Page too short to summarize (< 300 words).');
      return;
    }

    const tmp = document.createElement('div');
    tmp.innerHTML = page.content;
    const plainText = (tmp.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60000);

    const payload = {
      type: 'SUMMARIZE',
      url: location.href,
      title: page.title || document.title,
      content: plainText
    };

    trySummarize(payload).then((resp) => {
      if (!document.getElementById(NS)) return; // user dismissed
      if (!resp || !resp.ok) {
        if (resp && resp.error === 'NO_API_KEY') {
          setError(root, 'No Gemini API key configured. Click the Hush icon in your toolbar, then the gear icon, to add one.');
        } else {
          setError(root, (resp && resp.error) || 'Something went wrong.', activate);
        }
        return;
      }
      renderResult(root, resp.data, !!resp.cached, page);
    });
  }

  function sendOnce(payload) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(payload, (r) => {
          if (chrome.runtime.lastError) {
            resolve({ __transport: chrome.runtime.lastError.message || 'transport error' });
          } else {
            resolve(r || { __transport: 'empty response' });
          }
        });
      } catch (e) {
        resolve({ __transport: e.message || String(e) });
      }
    });
  }

  async function trySummarize(payload, attempts = 3) {
    let lastErr = 'Unknown error';
    for (let i = 0; i < attempts; i++) {
      const resp = await sendOnce(payload);
      if (resp && !resp.__transport) return resp;
      lastErr = resp.__transport;
      // Background SW may have been evicted — wait, let it wake, retry.
      await new Promise(r => setTimeout(r, 350 + i * 250));
    }
    return { ok: false, error: 'Background connection failed after 3 tries (' + lastErr + ').' };
  }

  function buildOverlay(page) {
    const root = document.createElement('div');
    root.id = NS;
    root.className = 'hush-overlay';
    root.innerHTML = `
      <div class="hush-backdrop"></div>
      <div class="hush-card" role="dialog" aria-label="Hush anti-spoiler summary">
        <div class="hush-header">
          <div class="hush-brand">
            <span class="hush-dot"></span>
            <span class="hush-brand-name">Hush</span>
            <span class="hush-tag">Anti-Spoiler TLDR</span>
          </div>
          <button class="hush-close" aria-label="Close">&times;</button>
        </div>
        <div class="hush-title"></div>
        <div class="hush-meta"></div>
        <div class="hush-body">
          <div class="hush-loader">
            <span class="hush-spinner"></span>
            <span>Analyzing article…</span>
          </div>
        </div>
        <div class="hush-footer"></div>
      </div>
    `;

    root.querySelector('.hush-title').textContent = (page && page.title) || document.title || '';
    const meta = [];
    if (page) {
      if (page.wordCount) meta.push(page.wordCount + ' words');
      if (page.readTime) meta.push(page.readTime + ' min read');
      if (page.siteName) meta.push(page.siteName);
    }
    root.querySelector('.hush-meta').textContent = meta.join(' · ');

    root.querySelector('.hush-backdrop').addEventListener('click', () => root.remove());
    root.querySelector('.hush-close').addEventListener('click', () => root.remove());

    const onKey = (e) => {
      if (e.key === 'Escape') {
        root.remove();
        document.removeEventListener('keydown', onKey, true);
      }
    };
    document.addEventListener('keydown', onKey, true);

    return root;
  }

  function setError(root, msg, retryFn) {
    const body = root.querySelector('.hush-body');
    body.innerHTML = `
      <div class="hush-error">
        <div class="hush-error-title"></div>
        ${retryFn ? `<button class="hush-retry" id="hush-retry">Try again</button>` : ''}
      </div>
    `;
    body.querySelector('.hush-error-title').textContent = msg;
    if (retryFn) {
      body.querySelector('#hush-retry').addEventListener('click', () => retryFn());
    }
  }

  function renderResult(root, data, cached, page) {
    const body = root.querySelector('.hush-body');
    const footer = root.querySelector('.hush-footer');

    const typeLabel = (data.content_type || 'other').replace(/^./, c => c.toUpperCase());
    const structLabel = data.structure === 'distributed' ? 'Distributed thesis'
      : data.structure === 'reference' ? 'Reference'
      : 'Linear';

    const pillClass = data.worth_continuing === 'yes' ? 'hush-pill-yes'
      : data.worth_continuing === 'no' ? 'hush-pill-no'
      : 'hush-pill-maybe';
    const pillLabel = data.worth_continuing === 'yes' ? 'Worth continuing'
      : data.worth_continuing === 'no' ? 'Skip it'
      : 'It depends';

    const hideBlock = (data.has_payoff && data.payoff_snippet)
      ? `
        <div class="hush-verdict-wrap">
          <div class="hush-verdict-label">${data.structure === 'distributed' ? 'Thesis (hidden)' : 'Verdict (hidden)'}</div>
          <div class="hush-verdict" data-revealed="false">
            <div class="hush-blur"></div>
            <button class="hush-reveal">Reveal ${data.structure === 'distributed' ? 'thesis' : 'verdict'}</button>
          </div>
        </div>`
      : `
        <div class="hush-nothing">
          <span class="hush-nothing-dot">✓</span>
          <span>Nothing to hide here.</span>
        </div>`;

    body.innerHTML = `
      <div class="hush-badges">
        <span class="hush-badge"></span>
        <span class="hush-badge hush-badge-sub"></span>
        <span class="hush-pill ${pillClass}"></span>
      </div>
      <div class="hush-summary"></div>
      <div class="hush-copy-row">
        <button class="hush-copy" type="button" aria-label="Copy summary to clipboard">
          <span class="hush-copy-icon">⧉</span>
          <span class="hush-copy-text">Copy summary</span>
        </button>
      </div>
      <div class="hush-reason"></div>
      ${hideBlock}
    `;

    body.querySelector('.hush-badge').textContent = typeLabel;
    body.querySelector('.hush-badge-sub').textContent = structLabel;
    body.querySelector('.hush-pill').textContent = pillLabel;
    body.querySelector('.hush-summary').textContent = data.summary || '';
    body.querySelector('.hush-reason').textContent = data.reason_worth || '';
    const blur = body.querySelector('.hush-blur');
    if (blur) blur.textContent = data.payoff_snippet || '';

    const revealBtn = body.querySelector('.hush-reveal');
    if (revealBtn) {
      revealBtn.addEventListener('click', () => {
        const wrap = body.querySelector('.hush-verdict');
        wrap.setAttribute('data-revealed', 'true');
        revealBtn.remove();
      });
    }

    const copyBtn = body.querySelector('.hush-copy');
    if (copyBtn) {
      const copyTextEl = copyBtn.querySelector('.hush-copy-text');
      let revertTimer = null;
      copyBtn.addEventListener('click', async () => {
        const payload = data.summary || '';
        if (!payload) return;
        try {
          await navigator.clipboard.writeText(payload);
          copyBtn.classList.add('hush-copy--ok');
          copyTextEl.textContent = 'Copied!';
        } catch (e) {
          copyBtn.classList.add('hush-copy--err');
          copyTextEl.textContent = 'Copy failed';
        }
        clearTimeout(revertTimer);
        revertTimer = setTimeout(() => {
          copyBtn.classList.remove('hush-copy--ok', 'hush-copy--err');
          copyTextEl.textContent = 'Copy summary';
        }, 1400);
      });
    }

    const tokens = sumTokens(data.usage);
    const cost = estimateCost(tokens);
    const parts = [];
    parts.push(cached ? '⚡ cached' : '⟳ fresh');
    if (tokens) parts.push(tokens + ' tokens');
    if (cost) parts.push('~$' + cost);
    if (data.guardrailTriggered) parts.push('🛡 guardrail');
    if (data.strictVerdict) parts.push('strict: ' + data.strictVerdict);
    footer.innerHTML = parts.map(p => `<span>${p}</span>`).join('<span class="hush-dot-sep">·</span>');
  }

  function sumTokens(usage) {
    if (!usage) return 0;
    let total = 0;
    for (const stage of Object.values(usage)) {
      if (!stage) continue;
      if (typeof stage.totalTokenCount === 'number') total += stage.totalTokenCount;
      else if (typeof stage.promptTokenCount === 'number' && typeof stage.candidatesTokenCount === 'number') {
        total += stage.promptTokenCount + stage.candidatesTokenCount;
      }
    }
    return total;
  }

  function estimateCost(tokens) {
    // Rough ballpark: Gemini Pro blended ~$7.5 / 1M tokens. Approximate only.
    if (!tokens) return null;
    return ((tokens / 1_000_000) * 7.5).toFixed(4);
  }
})();
