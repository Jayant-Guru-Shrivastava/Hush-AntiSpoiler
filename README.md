# Hush — Anti-Spoiler TLDR

A Chrome extension that summarizes any article, review, essay, or story **without giving away the conclusion, verdict, or twist**. The hidden verdict is extracted verbatim and shown as a blurred block the user can un-blur on demand.

Built as EAG V3 — Assignment 2. Powered by Google Gemini.

## Why this is technically interesting

The obvious approach ("summarize this, but don't reveal the ending") leaks the ending more often than you'd expect. Transformer attention conditions over every token in the context window — including tokens inside "do not use" blocks. The fix is not prompt engineering; it's **never showing the model the ending in the first place**.

Hush does this with a two-stage pipeline:

1. **Stage 1 — Structured extract (JSON mode).** The model reads the full article and returns a JSON object: `{content_type, structure, has_payoff, setup, stakes, payoff_snippet, worth_continuing, reason_worth}`. The `payoff_snippet` is a **verbatim** span from the source.
2. **Stage 2 — Spoiler-safe teaser.** Only the `setup` and `stakes` fields are passed to the model. The `payoff_snippet` never enters this prompt.
3. **n-gram overlap guardrail.** Deterministic, no extra API call. If the Stage-2 output shares a 4-gram (or longer consecutive span) with the verbatim `payoff_snippet`, we regenerate with explicit `avoid_phrases`.
4. **Strict mode (opt-in).** A third LLM call that verifies whether the summary leaks. Off by default — the n-gram guardrail catches most leaks for free.

The pipeline also branches by content structure:
- `linear` (news, movie reviews) → blur the verdict.
- `distributed` (Paul Graham-style essays where the thesis is woven throughout) → blur the thesis, frame the summary as a question under investigation.
- `reference` (recipes, API docs, tutorials) → show a normal TLDR with a "Nothing to hide here" label.

## Install

1. Clone or download this repository.
2. Open Chrome and go to `chrome://extensions/`.
3. Enable **Developer mode** (top right).
4. Click **Load unpacked** and select the `anti-spoiler/` folder.
5. Click the Hush icon. You'll be prompted to add a Gemini API key (free from [aistudio.google.com/app/apikey](https://aistudio.google.com/app/apikey)).
6. Open any article and click the Hush icon again → **Summarize (Spoiler-Safe)**.

## Usage

- Click the toolbar icon → **Summarize (Spoiler-Safe)** → the overlay appears on the page.
- The overlay shows: content-type badge · structure badge · worth-continuing pill · spoiler-safe summary · blurred verdict (click **Reveal verdict** to un-blur).
- Dismiss with the close button, a click outside the card, or **Esc**.
- Second click on the same page → instant (served from cache, 7-day TTL).

## Settings

Click the Hush toolbar icon → the ⚙ gear → settings slide in inside the same popup. Save returns you to the main view.

- **API key** — stored in `chrome.storage.local`.
- **Model** — defaults to `gemini-3.1-pro-preview`. Override with e.g. `gemini-3.1-flash-lite-preview` for speed.
- **Strict mode** — adds Stage 3 (the LLM leak-verifier). Off by default.

## Project structure

```
anti-spoiler/
├── manifest.json
├── background.js              service worker — all Gemini fetches
├── popup.html                 main + settings views (gear toggles)
├── scripts/
│   ├── popup.js               popup orchestrator
│   └── overlay.js             content script — renders the on-page overlay
├── lib/
│   ├── extractor.js           copied unchanged from Assignment-1 (InkView)
│   ├── gemini.js              thin fetch client
│   ├── pipeline.js            2-stage pipeline + n-gram guardrail + strict mode
│   └── cache.js               URL+content-hash cache in chrome.storage.local
├── styles/overlay.css
└── icons/
```

## Tech

- Chrome Extension Manifest V3, vanilla JS (no bundler, no framework).
- Gemini `generateContent` endpoint, with `responseMimeType: application/json` + response schema for Stage 1.
- Content extraction reused unchanged from Assignment-1: [InkView-Reader](https://github.com/Jayant-Guru-Shrivastava/InkView-Reader).

## Demo checklist (for the YouTube video)

Record ~60–90s. Use three pages to showcase the three structures:

1. **Linear** — a Pitchfork review, an IGN review, or a Rotten Tomatoes critic page. Show the blurred verdict, click Reveal.
2. **Distributed** — a [Paul Graham essay](https://paulgraham.com/) or a Stratechery piece. The overlay should show "Distributed thesis" and the hidden block should contain the thesis.
3. **Reference** — a recipe (Serious Eats) or an MDN page. Overlay should show "Nothing to hide here" — no blur.

Optional: open the Chrome Task Manager to show the token-count footer. Show the cached ⚡ indicator on a repeat click.

## Known limitations (v1)

- API key stored in `chrome.storage.local` — readable by other extensions with storage permission. Acceptable for a personal build; a future version would BYO-key via a local proxy.
- No AbortController yet — closing the overlay mid-request discards the result but the fetch keeps running in the background. Not a correctness bug, just a minor token cost.
- Cache key hashes only the first 1000 chars of content — collisions are theoretically possible on two pages with identical leads.
- Paywalled articles: the extractor returns the visible preview; summaries reflect only what the browser can actually read.

## Credits

Built as EAG V3 — Session 2 assignment. Content extractor reused from my Assignment-1 project, [InkView-Reader](https://github.com/Jayant-Guru-Shrivastava/InkView-Reader).
