# Fully Online Edition — Deploy to Vercel (no local PC needed)

This deploys the complete app: React frontend + serverless API + cloud
database. Your friend (and you) just open the Vercel URL — your PC can be off.

```
Browser → Vercel (client/dist static UI)
        → /api/* rewrite → Vercel Function (online/api)  [maxDuration 60s]
        → Turso (libSQL, HTTPS) database
        → GitHub Models (AI generation / photo grading)
```

## 1. Create the database (2 minutes, free tier is plenty)

1. Go to https://turso.tech → sign up (free) → create a database (e.g. `ai-test-maker`).
2. Copy its **URL** (`libsql://…`) and create an **auth token**.
   - CLI alternative: `turso db create ai-test-maker`, then `turso db tokens create ai-test-maker`.

## 2. Get a GitHub token for the AI

GitHub Models needs a token with model access:
- Classic PAT: https://github.com/settings/tokens → *Generate new token (classic)*,
  tick **`repo`** scope (fine-grained tokens also work for Models).
- Or reuse your `gh login` — the free tier has rate limits; errors surface
  clearly in the app (429 = wait/retry).

## 3. Import on Vercel

1. https://vercel.com/new → Import `rajatrawat903-wq/ai-test-maker`.
2. **Root Directory: `online`** ← *not* `client`, *not* the repo root.
   `online/vercel.json` already sets: build = `client` app, functions = `api/index.js`, rewrite `/api/* → /api/index.js`.
3. **Environment Variables** (Production + Preview):
   | Name | Value |
   |---|---|
   | `TURSO_DATABASE_URL` | `libsql://…` from step 1 |
   | `TURSO_AUTH_TOKEN` | token from step 1 |
   | `GITHUB_TOKEN` | your token from step 2 |
   | `GITHUB_MODEL` | `gpt-4o-mini` (vision-capable; optional) |
4. Deploy. Open the printed `*.vercel.app` URL.

> Skip step 1/2 env vars and it still deploys: DB falls back to in-memory
> (data resets on cold starts) and AI calls fail with a clear
> “GITHUB_TOKEN is not configured” message. Add them for the real app.

## What works online vs local edition

| Feature | Online (Vercel) | Local (your PC) |
|---|---|---|
| Frontend UI | ✅ identical | ✅ |
| Tests / attempts / analyser / MCQ checking | ✅ Turso DB | ✅ SQLite |
| AI generation from **your uploaded material** (TXT/images) | ✅ GitHub Models | ✅ OpenCode |
| Photo transcription + step-wise grading | ✅ vision model | ✅ OpenCode |
| No-material PYQ research (2019–2026 all sets, web fetch) | ⚠️ labelled **AI predicted** (hosted model has no web search) | ✅ full PYQ sweep |
| DOCX/PDF text extraction | ❌ (use TXT/images online) | ✅ |
| Data persistence | ✅ Turso (with env vars) | ✅ local DB |

Generation runs **inline** in a serverless function (`maxDuration: 60` on
Hobby) — keep tests small (≤10 questions, TXT material) for online mode;
bigger PYQ sweeps still belong to the local edition. Errors are friendly
JSON (never raw proxy HTML).

## Local-only dev of the online API (optional)

```powershell
cd online\api
npm install
# optional: TURSO_DATABASE_URL=file:local.db for a file-backed libSQL locally
npm run dev   # http://127.0.0.1:8788
```
