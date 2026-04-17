const CACHE_PREFIX = 'hushcache:';
const CACHE_TTL_MS = 7 * 24 * 3600 * 1000;

async function hashKey(url, content) {
  const input = (url || '') + '|' + String(content || '').slice(0, 1000);
  const buf = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return CACHE_PREFIX + [...new Uint8Array(digest)].slice(0, 12)
    .map(b => b.toString(16).padStart(2, '0')).join('');
}

async function cacheGet(url, content) {
  const key = await hashKey(url, content);
  const res = await chrome.storage.local.get(key);
  const entry = res[key];
  if (!entry) return null;
  if (Date.now() - entry.ts > CACHE_TTL_MS) {
    chrome.storage.local.remove(key);
    return null;
  }
  return entry.data;
}

async function cacheSet(url, content, data) {
  const key = await hashKey(url, content);
  await chrome.storage.local.set({ [key]: { ts: Date.now(), data } });
}

self.Hush = self.Hush || {};
self.Hush.cacheGet = cacheGet;
self.Hush.cacheSet = cacheSet;
