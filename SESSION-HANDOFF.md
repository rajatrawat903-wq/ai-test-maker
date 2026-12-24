# Session Handoff — AI Test Maker and Analyser

Saved: 2026-12-24  
Project: `F:\ai-test-maker`  
GitHub: https://github.com/rajatrawat903-wq/ai-test-maker  
Branch: `main`  
Latest commit: `05f2ca6 Add total marks presets and exact blueprint counts per type`

> This file is a resume point. It intentionally contains **no secrets, tokens, passwords, API keys, database contents, or personal credentials**.

## Current live URLs

- **Vercel (fully online):** https://ai-test-maker-sigma.vercel.app
- **Localhost:** http://127.0.0.1:5173
- **Local API health:** http://127.0.0.1:8787/api/health
- **Cloudflare tunnel (temporary; may change):** https://apart-adoption-music-commonly.trycloudflare.com

## What was built

A Class 12 PCMECS (Physics, Chemistry, Mathematics, English, Computer Science) AI test maker and analyser for CBSE/UBSE-style board tests.

Core user flow:

1. Create a test with or without uploaded material.
2. Optionally mine PYQs from 2019–2026 across all sets in the local edition.
3. Choose subject, chapters, difficulty, question count/types, timer, total marks, or an exact per-type blueprint.
4. Attempt the test with timer and auto-save.
5. Submit MCQ/Assertion-Reason answers for code checking.
6. Upload photos of written answers, transcribe handwriting, confirm/correct transcription, then grade step-wise.
7. Review results and analyser charts, weak topics, mistakes, progress, and retakes/practice tests.

## Latest feature added

### Total Marks option

In **New Test**, users can now choose:

- Presets: **10, 20, 30, 50, 70, 80, 100 marks**
- Custom total: **1–200 marks**
- **Blueprint per type:** exact count for each question type

Board marks guide used:

- MCQ / Assertion-Reason / Very Short = 1
- Short = 2
- Numerical = 3
- Case-Based / Code = 4
- Long = 5

Validation behaviour:

- Exact blueprint counts are enforced.
- Exact total marks are enforced for non-material generation.
- If duplicate removal changes the total, the app warns honestly instead of silently pretending the requested total was met.
- Material mode may still return an insufficient-material state when the uploaded material cannot support the requested test; in that case, the user is asked before outside questions are added.

Verification completed for this feature:

- Local blueprint test passed.
- Local total-marks test passed at exactly 12 marks.
- Online validator accepted exact blueprint/total and rejected wrong total/blueprint.
- Frontend production build passed.
- Pushed to GitHub as `05f2ca6`.
- Vercel production deployment was READY and aliased to the public URL.
- Public homepage and `/api/health` returned 200.

## Repository state at save time

- Git status was clean on `main...origin/main` before this handoff file was added.
- Recent commits:
  - `05f2ca6` Total marks presets and exact blueprint counts per type
  - `4c14072` BYOK encrypted visitor keys + Zen/GitHub fallback
  - `4ab3523` Online agent: OpenCode Zen (Muse Ember 1.1) preferred backend + GitHub Models fallback
  - `f04f21e` Fix Vercel `ERR_REQUIRE_ESM` with dynamic import handler
  - `4caab44` Fix Vercel root deployment configuration

## Local edition

Local app files:

- Frontend: `client/`
- Backend: `server/`
- Local database: `server/data/testmaker.db` (not committed)
- Uploads: `uploads/` (not committed)
- Share/start scripts: `START-SHARING.ps1`, `STOP-SHARING.ps1`

Start locally:

```powershell
cd F:\ai-test-maker
powershell -ExecutionPolicy Bypass -File .\START-SHARING.ps1
```

Then open:

```text
http://127.0.0.1:5173
```

Stop local sharing/servers:

```powershell
cd F:\ai-test-maker
powershell -ExecutionPolicy Bypass -File .\STOP-SHARING.ps1
```

Local agent notes:

- The local edition connects to the OpenCode desktop/background service.
- Current local `.env` pins the service URL and CLI path; do not copy secret values into docs or commits.
- The local OpenCode service password is read server-side from the user’s OpenCode config; never expose it in the browser or repo.

## Online edition

Online files:

- `online/api/` — Hono serverless API
- `online/api/src/app.js` — routes
- `online/api/src/services.js` — generation/grading/analyser logic
- `online/api/src/agent.js` — Zen/GitHub/BYOK agent resolution
- `online/api/src/byok.js` — encrypted per-visitor key vault
- `online/api/src/db.js` — Turso/libSQL layer
- `api/index.js` — Vercel function entry using dynamic import for ESM compatibility
- `vercel.json` — root deployment config

Important Vercel settings already fixed:

- Root Directory: repository root (empty/null), **not** `online`
- Framework: Vite
- Build command: `cd client && npm run build`
- Output directory: `client/dist`
- Install command includes client + online API installs
- Deployment Protection / SSO: disabled for production so the public link works

Environment variables expected on Vercel (names only):

- `TURSO_DATABASE_URL`
- `TURSO_AUTH_TOKEN`
- `GITHUB_TOKEN`
- `GITHUB_MODEL` (optional)
- `OPENCODE_API_KEY` (optional shared Zen key)
- `OPENCODE_MODEL` (optional; default Muse Ember 1.1 in Zen mode)
- `BYOK_ENCRYPTION_KEY` (required to enable visitor BYOK vault)

Do not commit actual values for any of these.

## BYOK behavior

Visitors can add their own AI key in:

```text
Settings → Your AI key — use ANY model
```

Supported provider presets include OpenRouter, OpenCode Zen, OpenAI, Anthropic, Google, GitHub Models, and custom OpenAI-compatible endpoints.

Security rules:

- Visitor keys are encrypted server-side.
- Keys are scoped to a random client id stored in that browser.
- Keys are never returned to the browser after saving.
- Visitors can test or delete their key from Settings.
- If a visitor has no key, the server falls back to shared env keys when configured.

## Important limitations

- **Muse Ember 1.1 Free direct gateway calls are intentionally blocked by OpenCode** with a free-usage-limit error. The free model works through the local OpenCode desktop service, not as a direct public website API key.
- For everyone online, use either:
  - visitor BYOK keys, or
  - a shared paid Zen key (`OPENCODE_API_KEY`) for Muse Ember 1.1, or
  - GitHub Models fallback (`GITHUB_TOKEN`).
- Online no-material generation cannot do the full local PYQ web-research sweep; label outputs honestly as AI predicted unless valid sources are actually supplied/verified.
- Online DOCX/PDF extraction is limited; TXT/images are the reliable online material formats. Local edition supports PDF/DOCX/TXT/images more fully.
- Vercel function duration is short (60s configured); keep online generations modest.

## Useful verification commands

Local health:

```powershell
curl.exe -s http://127.0.0.1:8787/api/health
```

Online health:

```powershell
curl.exe -s https://ai-test-maker-sigma.vercel.app/api/health
```

Frontend build:

```powershell
cd F:\ai-test-maker\client
cmd /c "npm run build"
```

Git status/log:

```powershell
cd F:\ai-test-maker
git status --short --branch
git log --oneline -8
```

Redeploy Vercel from this PC when logged in:

```powershell
cd F:\ai-test-maker
cmd /c "npx -y vercel deploy --prod --yes"
```

## Suggested next steps when resuming

1. Open Vercel URL and confirm homepage + New Test Total Marks controls load.
2. Open localhost and confirm agent status is connected.
3. Test one small generation locally (material mode) and one online/BYOK generation if a key is configured.
4. If sharing publicly, remember the Cloudflare quick-tunnel URL rotates after restart; use `START-SHARING.ps1` to print the current one.
5. Commit only source/docs changes; never commit `.env`, databases, uploads, logs, tokens, or `cloudflared.exe`.
