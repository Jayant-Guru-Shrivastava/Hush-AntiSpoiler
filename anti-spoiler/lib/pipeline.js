const STAGE1_SCHEMA = {
  type: 'object',
  properties: {
    content_type: { type: 'string', enum: ['review', 'essay', 'news', 'story', 'tutorial', 'recipe', 'reference', 'other'] },
    structure: { type: 'string', enum: ['linear', 'distributed', 'reference'] },
    has_payoff: { type: 'boolean' },
    setup: { type: 'string' },
    stakes: { type: 'string' },
    payoff_snippet: { type: 'string' },
    worth_continuing: { type: 'string', enum: ['yes', 'maybe', 'no'] },
    reason_worth: { type: 'string' }
  },
  required: ['content_type', 'structure', 'has_payoff', 'setup', 'stakes', 'payoff_snippet', 'worth_continuing', 'reason_worth']
};

function stage1Prompt(title, content) {
  return `You are analyzing an article for a spoiler-safe summarizer. Return JSON matching the provided schema.

Field definitions:
- content_type: What kind of piece this is.
- structure:
  - "linear" = the conclusion/verdict/payoff is concentrated near the end (news, movie/book/game reviews).
  - "distributed" = the thesis is woven throughout the piece (essays, op-eds — Paul Graham style).
  - "reference" = no payoff to hide (recipes, API docs, how-tos, tutorials).
- has_payoff: true if there IS a conclusion/verdict/twist that a first-time reader might want to discover on their own. false for reference/tutorial/recipe content.
- setup: 1–2 sentences describing what the piece is about, WITHOUT revealing the answer/verdict/conclusion.
- stakes: 1 sentence — what question does this piece answer, or what's at play?
- payoff_snippet: The VERBATIM span from the article (copy word-for-word, do NOT paraphrase) that most concentrates the conclusion/verdict/twist/thesis. Must appear exactly in the source text. If has_payoff is false, return an empty string.
- worth_continuing: "yes" if most readers should keep going, "no" if weak, "maybe" if it depends.
- reason_worth: 1 short sentence on why, without spoiling.

CRITICAL RULES:
1. payoff_snippet MUST be verbatim from the article — a copy-pasted span. Not paraphrased. Not summarized.
2. If you cannot identify a clean verbatim spoiler span, set has_payoff=false and return "" for payoff_snippet.
3. Keep setup and stakes strictly spoiler-free.

TITLE: ${title}

ARTICLE:
${content}`;
}

function stage2Prompt({ setup, stakes, contentType, structure }) {
  const typeNote = ({
    review: 'This is a review. Describe what is being reviewed and why a reader might care — never reveal the verdict, score, or recommendation.',
    essay: 'This is an essay. Describe the question or tension it raises — never reveal the thesis or final claim.',
    news: 'This is a news/analysis piece. Describe the situation and stakes — never reveal the key finding or outcome.',
    story: 'This is a story. Describe the setup, characters, and tone — never reveal plot resolution.',
    tutorial: 'This is a tutorial. Describe what the reader will learn, without the final payoff.',
    recipe: 'This is a recipe. Describe the dish in broad strokes.',
    reference: 'This is reference material. Give a neutral overview.',
    other: 'Give a neutral overview.'
  })[contentType] || 'Give a neutral overview.';

  const structureNote = structure === 'distributed'
    ? 'The thesis is woven throughout this piece — frame it as a question under investigation, not a claim being defended.'
    : '';

  return `Write a spoiler-free teaser for an article.

Rules:
1. Use ONLY the setup and stakes below. Do not invent any detail not grounded in them.
2. 3–4 sentences total. End with a teaser — a question or hook, not an answer.
3. ${typeNote}
4. ${structureNote}
5. Do NOT use phrases like "the article concludes", "the author argues that", "the verdict is", "ultimately", "in the end", "the twist", or anything else that hints at a resolution.
6. Output only the teaser text. No preamble, headers, or bullet points.

SETUP: ${setup}
STAKES: ${stakes}`;
}

function stage2RegenPrompt(basePrompt, avoidPhrases) {
  const list = avoidPhrases.map(p => `- "${p}"`).join('\n');
  return `${basePrompt}

IMPORTANT — your previous attempt included phrases that leak the conclusion. You MUST avoid all of these exact phrases and anything close to them:
${list}

Rewrite now, using none of the above.`;
}

function stage3Prompt(summary, payoffSnippet) {
  return `You are a spoiler-leak detector.

SUMMARY: ${summary}

CONCLUSION FROM ARTICLE: ${payoffSnippet}

Does the SUMMARY give away the CONCLUSION (verdict, twist, final claim, or answer)? Consider paraphrases and strong hints — not only exact quotes.

Respond with exactly one word: YES or NO.`;
}

function normalizeWords(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
}

function findLeakingPhrases(summary, payoff, { minNgram = 4 } = {}) {
  if (!payoff || !summary) return { phrases: [], leaks: false };

  const sumWords = normalizeWords(summary);
  const payWords = normalizeWords(payoff);
  if (payWords.length < minNgram || sumWords.length < minNgram) {
    return { phrases: [], leaks: false };
  }

  const payNgrams = new Set();
  for (let i = 0; i <= payWords.length - minNgram; i++) {
    payNgrams.add(payWords.slice(i, i + minNgram).join(' '));
  }

  const payJoined = payWords.join(' ');
  const phrases = [];
  let i = 0;
  while (i <= sumWords.length - minNgram) {
    const ng = sumWords.slice(i, i + minNgram).join(' ');
    if (payNgrams.has(ng)) {
      let end = i + minNgram;
      while (end < sumWords.length) {
        const wider = sumWords.slice(i, end + 1).join(' ');
        if (payJoined.includes(wider)) end++;
        else break;
      }
      phrases.push(sumWords.slice(i, end).join(' '));
      i = end;
    } else {
      i++;
    }
  }

  return { phrases: [...new Set(phrases)], leaks: phrases.length > 0 };
}

async function runPipeline({ apiKey, model, title, content, strict = false, signal }) {
  const { callGemini } = self.Hush;
  const usage = { stage1: null, stage2: null, stage3: null, stage2b: null };

  // --- Stage 1: structured extract ---
  const s1 = await callGemini({
    apiKey, model, signal,
    prompt: stage1Prompt(title, content),
    responseSchema: STAGE1_SCHEMA,
    maxOutputTokens: 2048
  });
  usage.stage1 = s1.usage;

  let stage1;
  try { stage1 = JSON.parse(s1.text); }
  catch (e) { throw new Error('Stage 1 did not return valid JSON: ' + (s1.text || '').slice(0, 200)); }

  // Post-validate: if payoff_snippet isn't (roughly) in content, treat as has_payoff=false
  if (stage1.has_payoff && stage1.payoff_snippet) {
    const norm = (s) => String(s).toLowerCase().replace(/\s+/g, ' ').trim();
    if (!norm(content).includes(norm(stage1.payoff_snippet).slice(0, 40))) {
      stage1.has_payoff = false;
      stage1.payoff_snippet = '';
    }
  }

  // --- Stage 2: spoiler-safe summary (payoff_snippet NEVER passed in) ---
  let summary = '';
  let avoidPhrases = [];
  let leakInfo = null;
  const MAX_REGENS = 2;

  for (let attempt = 0; attempt <= MAX_REGENS; attempt++) {
    const basePrompt = stage2Prompt({
      setup: stage1.setup,
      stakes: stage1.stakes,
      contentType: stage1.content_type,
      structure: stage1.structure
    });
    const prompt = attempt === 0 ? basePrompt : stage2RegenPrompt(basePrompt, avoidPhrases);

    const s2 = await callGemini({ apiKey, model, signal, prompt, maxOutputTokens: 512, temperature: 0.3 });
    summary = (s2.text || '').trim();
    usage.stage2 = s2.usage;

    if (!stage1.has_payoff || !stage1.payoff_snippet) break;

    leakInfo = findLeakingPhrases(summary, stage1.payoff_snippet);
    if (!leakInfo.leaks) break;
    avoidPhrases = leakInfo.phrases.slice(0, 6);
  }

  // --- Stage 3 (opt-in): LLM leak verifier ---
  let strictVerdict = null;
  if (strict && stage1.has_payoff && stage1.payoff_snippet) {
    const s3 = await callGemini({
      apiKey, model, signal,
      prompt: stage3Prompt(summary, stage1.payoff_snippet),
      maxOutputTokens: 8, temperature: 0
    });
    usage.stage3 = s3.usage;
    strictVerdict = (s3.text || '').trim().toUpperCase().startsWith('YES') ? 'leak' : 'clean';

    if (strictVerdict === 'leak') {
      const basePrompt = stage2Prompt({
        setup: stage1.setup,
        stakes: stage1.stakes,
        contentType: stage1.content_type,
        structure: stage1.structure
      });
      const retryAvoid = (leakInfo?.phrases || []).slice(0, 6).concat([stage1.payoff_snippet.split(/\s+/).slice(0, 8).join(' ')]);
      const retry = await callGemini({
        apiKey, model, signal,
        prompt: stage2RegenPrompt(basePrompt, retryAvoid),
        maxOutputTokens: 512, temperature: 0.4
      });
      summary = (retry.text || '').trim();
      usage.stage2b = retry.usage;
    }
  }

  return {
    content_type: stage1.content_type,
    structure: stage1.structure,
    has_payoff: stage1.has_payoff,
    payoff_snippet: stage1.payoff_snippet,
    worth_continuing: stage1.worth_continuing,
    reason_worth: stage1.reason_worth,
    summary,
    usage,
    guardrailTriggered: !!(leakInfo && leakInfo.leaks),
    strictVerdict
  };
}

self.Hush = self.Hush || {};
self.Hush.runPipeline = runPipeline;
self.Hush.findLeakingPhrases = findLeakingPhrases;
