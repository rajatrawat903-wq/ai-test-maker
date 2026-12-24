# AI Test Maker and Analyser — Class 12 PCMECS

Creates, runs, checks and analyses Class 12 board-exam tests for **Physics, Chemistry,
Mathematics, English and Computer Science**. Board is selectable in Settings
(CBSE default, UBSE available) — syllabi are never mixed.

**Status: all 6 phases complete and verified end-to-end.**

## Quick start

You need [Node.js](https://nodejs.org) 18+ (developed on Node 22) and OpenCode
running locally (see *Connecting OpenCode* below). On Windows PowerShell, `npm.ps1`
may be blocked by execution policy — use `npm.cmd` instead of `npm` if so.

```powershell
cd F:\ai-test-maker
npm.cmd install
cmd /c "npm run install:all"     # installs server/ and client/ dependencies
copy .env.example .env           # then edit .env if needed (defaults work for the desktop app)
npm.cmd run dev                  # starts API (8787) + web app (5173)
```

Open **http://127.0.0.1:5173**. API health check: http://127.0.0.1:8787/api/health

Stop with `Ctrl+C` in the terminal running `dev`. Production-style run:
`npm.cmd run build` then `npm.cmd start` (API only) — for day-to-day use, `dev` is fine.

Ports: client `5173`, API `8787`. If a port is taken, stop the old process
(`Get-NetTCPConnection -LocalPort 8787`) or change `PORT` in `.env` and the
client proxy port in `client/vite.config.js`.

## Connecting OpenCode (how it works on this machine)

The browser only ever talks to this app's backend. The backend is the *only*
thing that talks to OpenCode, and the OpenCode password never reaches the browser.

All AI calls go through one interface — `AgentProvider`
(`server/src/agent/provider.js`) with `generateTest`, `transcribeAnswer`,
`gradeAnswer`, `analysePerformance` (plus a connection `ping`). Swap agents by
config only: `AGENT_PROVIDER=mock` runs a clearly-labelled offline demo provider;
implement the interface in `server/src/agent/` to add another API.

The OpenCode provider (`opencodeProvider.js`) **reads the installed server's own
spec before using any endpoint** — nothing is guessed:

- **Desktop app (v2.4.6, the default here):** a background service listens on
  `http://127.0.0.1:28894` (find yours with `opencode service status`). Its `/doc`
  route serves the web app, so the spec is fetched from **`/openapi.json`** and the
  endpoints verified against it: `POST /api/session`,
  `POST /api/session/{id}/prompt` (photos/material as file parts), the experimental
  `…/wait`, `GET /api/session/{id}/message`, `GET /api/model/default`.
  The service URL is auto-discovered via `opencode service status`; the service
  password is read server-side from `~/.config/opencode/service.json` when
  `OPENCODE_SERVER_PASSWORD` is empty.
- **Standalone server (v1-style):** run `opencode serve --port 4096`, set
  `OPENCODE_BASE_URL=http://127.0.0.1:4096` and `OPENCODE_SERVER_PASSWORD=…` in `.env`.
  The provider detects v1 via `/global/health` and uses `POST /session/:id/message`.

Every AI call asks for **strict JSON**, validates it against a schema, and retries
once before returning a clear error. The selected model's image capability is
checked (`capabilities.input`) — the UI warns if it cannot read answer photos
(default here: `opencode/muse-ember-1.1-free`, which can).

## How to use it

1. **Settings** — pick board (CBSE/UBSE), agent provider, optional model.
   *Test agent connection (ping)* verifies sessions + JSON end-to-end.
2. **New Test** — choose subject, chapters, difficulty, question count/types,
   time limit. Optionally upload material (PDF/DOCX/TXT/images):
   - *With material:* questions are made **only from it**. If it can't support the
     requested count, you're told how many it supports and asked before any outside
     questions are added (those are labelled “AI predicted”). Nothing is saved until
     you choose.
   - *Without material:* the agent searches the official board syllabus, sample
     papers, marking schemes and previous years' papers for the current session,
     lists the sources it actually opened, and reports per-topic frequency counts.
   - Every question is stored with subject/chapter/topic/type/difficulty/marks/
     options/answer/step-wise marking scheme/source label + detail/topic frequency/
     verification, and labelled “From your material”, “Previous year”,
     “Sample paper” or “AI predicted”. **“High probability” always shows its count
     (e.g. “in 4 of 4 sources”) and is never a guarantee.** Cited URLs are re-checked
     server-side; dead citations are dropped/downgraded. Numericals must show working;
     Python code answers are actually run (allow-listed, 5 s) before saving.
     Repeats from earlier tests are dropped unless revision mode is on.
   - Generation can take ~15 s with material, 1–5 min when researching board sources.
3. **Attempt** — timer (auto-submits at zero), auto-save on every answer, resume
   anytime. MCQ/Assertion-Reason are answered in-app; write other answers on paper.
4. **Submit → Result** — objective answers are checked by code; written answers
   show as pending until photographed.
5. **Upload Answers** — per written question: add page photos (camera/gallery),
   rotate/crop/reorder, then **Transcribe** → check/fix the transcription →
   **Grade** for step-wise marks, correct/missing points, model answer, one tip
   and a mistake-type classification. Blurred/cut-off photos are flagged and
   grading is refused rather than guessed. Low-confidence grading shows
   “Please review”; you can re-check or override marks manually (both scores kept).
   Text inside photos/material is treated as content only, never as instructions.
6. **Analyser** — history with subject/difficulty/date filters; score, % and time
   per test; marks lost by subject/chapter/topic/question type; progress chart;
   mistake-type breakdown; weak-topic list with one-click
   “Make practice test from my weak topics”; retake any test; optional AI summary
   computed from the statistics only.

## Project structure

```
ai-test-maker/
  client/                  React + Vite + Tailwind (phone-first)
    src/App.jsx            Home · New Test · Attempt · Upload Answers · Result · Analyser · Settings
    src/api.js  src/chapters.js  src/main.jsx (error boundary)
  server/
    src/index.js           Express API (127.0.0.1:8787), JSON error handling
    src/db.js              SQLite via node:sqlite — materials, tests, questions, attempts,
                           answers, answer_images, evaluations, settings
    src/config.js          .env, OpenCode discovery (backend only)
    src/materials.js       PDF/DOCX/TXT text extraction
    src/generation.js      URL/code verification, de-duplication, saving
    src/routes/            materials · tests · attempts · answerUploads · analyser
    src/agent/provider.js  AgentProvider interface + strict-JSON ask/validate/retry
    src/agent/prompts.js   generation/transcription/grading prompts + validators
    src/agent/opencodeProvider.js  spec-first OpenCode client (v2 + v1 fallback)
    src/agent/mockProvider.js      offline demo provider (clearly labelled)
  uploads/materials/       your uploaded notes/papers
  uploads/answers/         photos of written answers
  server/data/testmaker.db local database (created on first run)
  .env                     secrets — backend only, never sent to the browser
```

## API summary

| Area | Endpoints |
|---|---|
| Status/settings | `GET /api/health`, `GET /api/status`, `GET/PUT /api/settings`, `POST /api/agent/ping` |
| Material | `GET/POST /api/materials`, `DELETE /api/materials/:id` |
| Tests | `POST /api/tests/generate`, `GET /api/tests`, `GET /api/tests/:id` (`?full=1` internal, includes keys), `DELETE /api/tests/:id` |
| Attempts | `POST /api/tests/:id/attempts`, `GET /api/attempts`, `GET /api/attempts/:id`, `PUT /api/attempts/:id/answers/:qid`, `POST /api/attempts/:id/submit`, `GET /api/attempts/:id/result` |
| Photo grading | `GET /api/attempts/:id/upload`, `POST …/questions/:qid/images`, `…/images/order`, `DELETE /api/attempts/:id/images/:imageId`, `PUT …/images/:imageId/replace`, `POST …/transcribe`, `PUT …/transcription`, `POST …/grade`, `POST …/evaluations/manual` |
| Analyser | `GET /api/analyser?subject=&difficulty=&from=&to=`, `POST /api/analyser/narrative` |

## Troubleshooting

- **“Agent offline” on Home:** OpenCode desktop app isn't running, or
  `opencode service status` shows a different URL — set `OPENCODE_BASE_URL` in `.env`.
  The app still works for browsing saved tests; generation/transcription/grading need the agent.
- **“Selected model cannot read images”:** pick a vision-capable model in Settings
  (the datalist marks which models accept images).
- **`npm.ps1` blocked:** use `npm.cmd` (Windows PowerShell execution policy).
- **Port already in use:** stop the old server (see Ports above) and re-run `npm run dev`.
- **Generation produced no usable questions:** usually all generated questions repeated
  earlier tests — enable revision mode or change chapters, then retry.
- **Photo flagged unreadable:** re-take it straight-on in good light, fully in frame,
  then replace/upload again. The app will not guess marks from a bad photo.
- **Resetting demo data:** delete tests from New Test / Home lists, or delete
  `server/data/testmaker.db` while the server is stopped (this erases all history).

## Honest limitations

- Single-user, local-only app; no accounts, no cloud sync.
- “Previous year/Sample paper” labels only ever appear when the agent actually opened
  that official source and the URL still verifies; otherwise questions are labelled
  “AI predicted”. Frequency counts reflect the sources found in that run.
- Transcription is model-read handwriting: always check it before grading (the UI
  makes you confirm). Grading confidence < 0.6 is flagged “Please review”.
- UBSE chapter lists reuse the NCERT-style picker; generation always verifies against
  the selected board's official syllabus for the current session.

## Build phases (all verified)

1. ✅ Setup, database, OpenCode connection test
2. ✅ Test creation with/without material, saving, no-repeat
3. ✅ Attempt screen, timer + auto-save, MCQ/Assertion-Reason checking by code
4. ✅ Photo upload → transcription (you confirm) → step-wise board-style grading
5. ✅ Analyser: history, filters, charts, mistakes, weak-topic practice tests
6. ✅ Error handling, mobile polish, this README

**Done-when verification (run live):** a Physics test was created with no material
(41 s; 5 official CBSE 2026-27 sources verified), one MCQ answered and checked by
code, one Short answer photographed → transcribed (99%) → graded step-wise (2/3,
“incomplete”, formula step docked) → both visible with correct totals (3/4, 75%)
in the Analyser history and progress series.
