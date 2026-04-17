const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

async function callGemini({ apiKey, model, prompt, responseSchema, temperature = 0.2, maxOutputTokens = 1024, signal }) {
  if (!apiKey) throw new Error('Missing Gemini API key');
  if (!model) throw new Error('Missing Gemini model');

  const url = `${GEMINI_BASE}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const body = {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: { temperature, maxOutputTokens }
  };
  if (responseSchema) {
    body.generationConfig.responseMimeType = 'application/json';
    body.generationConfig.responseSchema = responseSchema;
  }

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal
  });

  if (!res.ok) {
    let detail = '';
    try {
      const err = await res.json();
      detail = err?.error?.message || JSON.stringify(err);
    } catch { detail = await res.text().catch(() => ''); }
    throw new Error(`Gemini ${res.status}: ${String(detail).slice(0, 300)}`);
  }

  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  const usage = data?.usageMetadata || null;
  const finishReason = data?.candidates?.[0]?.finishReason || null;
  return { text, usage, finishReason, raw: data };
}

self.Hush = self.Hush || {};
self.Hush.callGemini = callGemini;
