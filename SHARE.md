# Share AI Test Maker with a friend

There are three ways to share. **Important first:** while sharing like this, your
friend uses the app *on your PC* — same database, same tests, same OpenCode agent.
They'll see your saved tests/attempts, and anything they create lands in your
database. Anyone who gets the link can use the app while your PC is on, so treat
the link like a password: send it privately, don't post it publicly, and stop
sharing when you're done (close the terminals running the servers/tunnel).

## Option A — same Wi-Fi (easiest)

Your friend must be on the same Wi-Fi/router. Open:

```
http://192.168.31.16:5173
```

(The `192.168.x.x` number is your PC's address on your home network — it can
change if your router reassigns it. The PC must stay on with the app running.)

## Option B — anywhere on the internet via Cloudflare Tunnel (current link)

Cloudflare's edge forwards a public link to the app running on your PC:

```
https://raw-kodak-importantly-calibration.trycloudflare.com
```

- Works from any network (4G, college Wi-Fi, anywhere), served over HTTPS by Cloudflare.
- The link **changes every time you restart the tunnel** and dies when your PC
  or the tunnel is off. (A permanent hostname needs a free Cloudflare account +
  a domain with a *named* tunnel — see Cloudflare's docs; the quick tunnel is
  account-less and has no uptime guarantee.)
- Only the web app port (5173) is exposed. The API (8787) stays bound to
  `127.0.0.1` on your PC and is reached through Vite's proxy — the OpenCode
  password is never exposed.
- **One-click (re)start/stop** from the project folder:
  `powershell -ExecutionPolicy Bypass -File .\START-SHARING.ps1` starts the API,
  web app and tunnel and prints the fresh public link;
  `powershell -ExecutionPolicy Bypass -File .\STOP-SHARING.ps1` shuts it all down.

## Option C — your friend runs their own copy (permanent, separate data)

Send them **`ai-test-maker-share.zip`** (next to this project at `F:\`).
They unzip it, install Node.js 18+ and OpenCode, then:

```powershell
cd ai-test-maker
npm.cmd install
cmd /c "npm run install:all"
copy .env.example .env
npm.cmd run dev
```

…and open http://127.0.0.1:5173 on *their* PC. Their tests, database and agent
are entirely theirs. See `README.md` inside the zip for full setup.

## Re-sharing later (after a restart)

Easiest: `powershell -ExecutionPolicy Bypass -File .\START-SHARING.ps1` in the
project folder — it starts everything and prints the Cloudflare link.
Stop with `.\STOP-SHARING.ps1`.

Manually (three terminals, all must stay open):

```powershell
# Terminal 1 — API (stays on your PC only)
cd F:\ai-test-maker\server ; npm.cmd start

# Terminal 2 — web app, reachable on your network
cd F:\ai-test-maker\client ; npm.cmd run dev -- --host 0.0.0.0 --port 5173

# Terminal 3 — Cloudflare Tunnel (prints a fresh https://…trycloudflare.com link)
cd F:\ai-test-maker ; .\tools\cloudflared.exe tunnel --url http://127.0.0.1:5173
```

Send your friend the **printed Cloudflare link** (or the Wi-Fi link from Option A).
To stop sharing: close Terminal 3 (kills the public link) — and close 1–2 to
shut the app down entirely.
