# OPERATIVE — Deployable AI Workforce

**Hire cartoon AI specialists. Deploy each to a real folder. Anything you drop in is
automatically read, researched, and turned into a finished report — live.**

OPERATIVE is a desktop-style web app where you hire from a roster of 8 AI employees
("Operatives"), deploy each one to a **Station** — a live `inbox/` + `outbox/` folder pair —
and the operative autonomously works whatever you feed it. The trigger is physical (a file
appears), the work is visible (it streams its reasoning, token by token), and the deliverable
lands somewhere concrete (the outbox).

- **Zero-blocker boot** — fully usable with **no API key and no internet**. A built-in SIM
  brain reads your files, extracts their real terms, and writes in-character reports.
- **LIVE upgrade** — add any OpenAI-compatible key (OpenAI, Groq, OpenRouter, Ollama, LM Studio)
  and the same loop produces genuine, streamed, cited output. Failures degrade to SIM gracefully.
- **Local-first & private** — everything runs on your machine. Your key is stored in
  `config.json` and sent *only* to the base URL you configure. No telemetry, no analytics.

---

## Quick start

```bash
npm install        # installs Express — the ONLY runtime dependency
npm start          # → http://localhost:3000   (PORT env overrides the port)
```

Then, in the UI:

1. **Operative Roster** → pick a specialist → **Deploy**.
2. A station is created with `stations/<id>/inbox/` and `stations/<id>/outbox/`.
3. **Drop any file** into the station (UI drag-and-drop, or copy it into the inbox folder).
4. Watch the operative stream its work live → the report lands in the outbox as
   `<source>__by_<CODENAME>_<timestamp>.md`.
5. No file handy? Type a **direct task** in the station panel — same loop, no file.

## Going live (optional)

**Settings → Connect a real model:**

| Provider   | Base URL                            | Suggested model            |
|------------|-------------------------------------|----------------------------|
| OpenAI     | `https://api.openai.com/v1`         | `gpt-4o-mini`              |
| Groq       | `https://api.groq.com/openai/v1`    | `llama-3.3-70b-versatile`  |
| OpenRouter | `https://openrouter.ai/api/v1`      | `openai/gpt-4o-mini`       |
| Ollama     | `http://localhost:11434/v1`         | `llama3.1`                 |
| LM Studio  | `http://localhost:1234/v1`          | (whatever you have loaded) |

- **Ollama / LM Studio**: any non-empty placeholder key works (they're local).
- **Clear the key** (Use SIM mode) and everything returns cleanly to SIM.
- The API key is masked everywhere in the UI (`sk-1••••••••abcd`).

## The roster

| Operative | Role                     | What they do                                |
|-----------|--------------------------|---------------------------------------------|
| 🧭 ATLAS  | Research Analyst         | Research dossiers, citation trails, TL;DRs  |
| 📊 NOVA   | Data Scientist           | Signal, stats, outliers, forecasts          |
| ✍️ ORION  | Content Writer           | Human drafts, headlines, editing            |
| ♟️ SAGE   | Strategist               | Framing, options, stress-tests, next moves  |
| ⌨️ CIPHER | Code Engineer            | Reviews, fixes, explains code               |
| 🛰️ SCOUT | Market Intelligence      | Competitive landscape, positioning, pricing |
| 🎨 PIXEL  | Creative Director        | Big ideas, tone, visual language, concepts  |
| 🗂️ VESPER | Ops & Summarizer         | Bottom lines, decisions, action checklists  |

Each operative has a distinct **procedurally generated cartoon avatar** (pure SVG, rendered
in the browser — no image files) with its own hair, expression, and accessory. Their eyes
blink. The workforce feels alive.

## How it works

```
Browser (vanilla SPA) ──fetch/SSE──▶ Express (one process)
                                        ├── src/station.js   watcher + event bus + core loop
                                        ├── src/llm.js       brain (LIVE stream / SIM)
                                        └── src/store.js     state.json + station folders
                                        └── public/          served as-is, no build step
```

- The **watcher** polls each station's inbox every 1.5s (debounce 400ms), dedupes via a
  "seen" set, and fires the loop: read → think → stream → write deliverable.
- Every step emits **SSE events** (`station:status`, `station:token`, `station:complete`,
  `activity`) so every open tab updates live.
- Files are read up to 12,000 chars (any text/code format); binary files are noted and the
  operative proceeds on instructions.
- The timeline keeps the last 200 events; everything persists across restarts in `state.json`.

## Project layout

```
operative/
├── package.json        # Express-only dependency, engines >=18
├── server.js           # REST API + SSE + static + multipart parser + boot banner
├── config.json         # [runtime] provider / key / baseUrl / model (gitignored)
├── state.json          # [runtime] stations + timeline
├── src/
│   ├── operatives.js   # the 8-operative roster (prompts + avatar configs)
│   ├── llm.js          # brain: SIM content-aware engine, LIVE streaming, fallback
│   ├── station.js      # watcher, event bus, processFile, direct tasks
│   └── store.js        # persistence + folder management
├── public/             # the SPA (index.html, css, js — no build step)
│   ├── js/avatars.js   # procedural cartoon avatar generator (SVG)
│   └── js/app.js       # router, views, deploy modal, streaming UI, settings
├── stations/<id>/      # [runtime] inbox/ + outbox/ per deployment
└── scripts/verify.sh   # the full test & verification suite
```

## Verification

```bash
npm run check            # node --check on all server modules
./scripts/verify.sh      # boots + runs the full Part-24 suite against localhost:3000
```

## Customization

- **Tweak an operative**: edit `src/operatives.js` (role, personality, system prompt, colors,
  avatar style, SIM lexicon).
- **Add an operative**: append an object to `OPERATIVES` with a unique `id`, an `avatar`
  config (see below), and a `simLexicon` — the roster, deploy modal, and brain pick it up
  automatically.
- **Avatar anatomy**: `hairStyle: short|bob|curly|bald-beard|hood|cap|mohawk|bun`,
  `accessory: none|glasses-round|glasses-square|monocle|headset|visor|earpiece`,
  `expression: focused|smart|warm|wise|alert|playful|calm`, plus `skin`, `hair`, `bg`.

## Security notes

- The API key lives in plaintext in `config.json` **on your machine only**. On shared
  machines, restrict its permissions (`chmod 600 config.json`).
- Outbox file routes `basename()` the filename — path traversal is blocked.
- Model output is rendered as text/Markdown only — never evaluated or executed.

## Roadmap

Multi-agent squads, live tool use (web search / fetch), per-station memory, scheduled
digests, export (PDF/DOCX), custom hires, desktop packaging (Tauri/Electron) — see the
build spec's stretch section. Local-first forever.
