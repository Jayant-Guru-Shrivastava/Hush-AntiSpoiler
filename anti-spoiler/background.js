importScripts('lib/gemini.js', 'lib/pipeline.js', 'lib/cache.js');

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.type) return;

  if (msg.type !== 'SUMMARIZE') return;

  (async () => {
    try {
      const { url, title, content, bypassCache } = msg;
      const stored = await chrome.storage.local.get(['geminiApiKey', 'geminiModel', 'strictMode']);
      const apiKey = stored.geminiApiKey;
      const model = stored.geminiModel || 'gemini-3.1-pro-preview';
      const strict = !!stored.strictMode;

      if (!apiKey) {
        sendResponse({ ok: false, error: 'NO_API_KEY' });
        return;
      }

      if (!bypassCache) {
        const cached = await self.Hush.cacheGet(url, content);
        if (cached) {
          sendResponse({ ok: true, data: cached, cached: true });
          return;
        }
      }

      const result = await self.Hush.runPipeline({ apiKey, model, title, content, strict });
      await self.Hush.cacheSet(url, content, result);
      sendResponse({ ok: true, data: result, cached: false });
    } catch (e) {
      sendResponse({ ok: false, error: e?.message || String(e) });
    }
  })();

  return true; // keep the message channel open for the async sendResponse
});
