# 🪝 HookBin

[![CI](https://github.com/Illya9623433456/HookBin/actions/workflows/ci.yml/badge.svg)](https://github.com/Illya9623433456/HookBin/actions/workflows/ci.yml)

**Inspect webhooks and HTTP requests in real time.** Create a bin, get a unique URL, point Stripe, GitHub, your app or `curl` at it – every request (method, path, query, headers, body) appears in the browser the moment it lands.

Built with **TypeScript on plain `node:http`** – no Express, no framework, **zero runtime dependencies**. Persistence with the built-in `node:sqlite`, live updates with **Server-Sent Events**.

## Features

- ⚡ **Live stream** over Server-Sent Events – requests show up instantly for everyone watching the bin, with a viewer counter
- 🔁 **Reconnect without gaps** – the stream sends `id:` for every event; after a reconnect the browser's `Last-Event-ID` makes the server replay what was missed (subscribe-then-replay, so nothing is lost or duplicated in between)
- 📥 **Captures anything** – any method, any sub-path (`/h/:id/github/push?ref=main`), headers in their original order and case, CORS preflights
- 🧱 **Byte-exact bodies** – binary bodies are stored as BLOBs and shown as a hex dump; text/JSON is pretty-printed with line numbers; forms are shown as a table
- 🛡️ **Streaming body limit** – the body is read chunk by chunk: the first 512 KB are kept (marked as truncated), anything absurdly large gets `413` without buffering it in memory
- 🧹 **Self-cleaning** – only the newest 100 requests per bin are kept, inactive bins are deleted after 72 hours
- 🎛️ **Custom responses** – choose what the bin answers: status code, headers, body and a delay of up to 10 s. Test how your webhook sender handles `500`, `429 + Retry-After` or a slow endpoint – the request still shows up live the moment it arrives, while the sender waits
- 📋 **Copy as cURL** – rebuild any captured request as a ready-to-run command
- 🔒 **Secure by default** – raw bodies download as `application/octet-stream` + `nosniff` (no stored XSS from captured payloads), strict Content-Security-Policy on pages, path-traversal-safe static file server. Custom responses are served with `Content-Security-Policy: sandbox`, so HTML set as a bin response cannot run scripts on HookBin's origin; headers like `Set-Cookie`, `Content-Length` or `Transfer-Encoding` cannot be overridden, and CR/LF in values is rejected (no header injection)
- ⌨️ Keyboard navigation (↑/↓ or j/k), auto-follow of the newest request, unread count in the tab title

## Tech stack

| Layer | Choice |
| --- | --- |
| Language | TypeScript (strict, `erasableSyntaxOnly`) – run directly by Node.js 22.18+ type stripping, no build step |
| HTTP | `node:http` + own router (params, wildcard, `405 Allow`) and static file server (ETag, 304) |
| Database | `node:sqlite` (WAL, foreign keys, transactions) |
| Live updates | Server-Sent Events + in-process `EventEmitter` hub |
| Frontend | Vanilla HTML/CSS/JS (ES modules), designed in Figma |
| Tests | `node:test` – real server on a random port, in-memory database, real SSE streams |

## Getting started

```bash
npm install          # only dev dependencies: typescript, @types/node
npm run dev          # http://localhost:3000 (restarts on file changes)
npm test             # all tests
npm run typecheck    # tsc --noEmit
```

Optional configuration – copy `.env.example` to `.env`:

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `DB_FILE` | `data/hookbin.db` | SQLite file |
| `MAX_BODY_KB` | `512` | How much of each body is stored |
| `MAX_REQUESTS_PER_BIN` | `100` | Older requests are dropped |
| `BIN_TTL_HOURS` | `72` | Inactive bins are deleted after this time |
| `TRUST_PROXY` | `0` | Set to `1` behind a reverse proxy (uses `X-Forwarded-*`) |

## Docker

```bash
docker build -t hookbin .
docker run --rm -p 3000:3000 -v hookbin-data:/app/data hookbin
```

The image is `node:22-alpine` with only `src/` and `public/` – no dev dependencies, runs as the unprivileged `node` user, has a `HEALTHCHECK` on `/api/health` and shuts down gracefully on `SIGTERM`.

## Deploy

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/Illya9623433456/HookBin)

`render.yaml` describes the service (Docker runtime, health check, `TRUST_PROXY=1` so bin URLs use the public `https://` host). On the free plan the disk is ephemeral – bins live until the next restart or deploy, which is fine for a throwaway inspector.

## Continuous integration

GitHub Actions runs on every push and pull request: `npm run typecheck`, `npm test`, then builds the Docker image, starts it and smoke-tests it with a real captured request.

## Try it

```bash
curl -X POST http://localhost:3000/h/<bin-id>/github/push?ref=main \
  -H 'Content-Type: application/json' \
  -H 'X-GitHub-Event: push' \
  -d '{"event":"push","repository":"acme/api"}'
```

PowerShell:

```powershell
Invoke-RestMethod -Method Post -Uri "http://localhost:3000/h/<bin-id>/github/push?ref=main" `
  -ContentType "application/json" -Headers @{ "X-GitHub-Event" = "push" } `
  -Body '{"event":"push","repository":"acme/api"}'
```

## API

| Method | Path | Description |
| --- | --- | --- |
| `ANY` | `/h/:binId/*` | Capture endpoint – responds `200 {"ok":true,"id":…}` (`204` for preflights) |
| `POST` | `/api/bins` | Create a bin → `201` with `id` and public `url` |
| `GET` | `/api/bins/:binId` | Bin info, counters, limits, viewers |
| `PUT` | `/api/bins/:binId/response` | Set the custom response `{ status, headers: [[name, value]], body, delayMs }` |
| `DELETE` | `/api/bins/:binId/response` | Back to the default `{"ok":true,"id":…}` |
| `GET` | `/api/bins/:binId/stream` | Server-Sent Events: `request`, `deleted`, `cleared`, `viewers`, `response` |
| `GET` | `/api/bins/:binId/requests?limit=&before=` | Captured requests, newest first, cursor pagination |
| `GET` | `/api/bins/:binId/requests/:id` | Full request with headers and body preview |
| `GET` | `/api/bins/:binId/requests/:id/raw` | Raw body as a download |
| `DELETE` | `/api/bins/:binId/requests/:id` | Delete one request |
| `DELETE` | `/api/bins/:binId/requests` | Clear the bin |
| `GET` | `/api/health` | Health check |

## Project structure

```
src/
  server.ts            bootstrap, cleanup timer, graceful shutdown
  app.ts               wiring (DI) + request pipeline
  http/                router, static files, body reader, errors, helpers
  routes/              API routes + capture endpoint
  services/            business rules (BinService)
  repositories/        SQL (bins, requests)
  live/                LiveHub – pub/sub for SSE
public/                frontend (index.html, bin.html, css, js)
tests/                 node:test suites
Dockerfile             production image
render.yaml            Render blueprint
.github/workflows/     CI pipeline
```

## Design decisions

- **Why no Express?** HookBin is about HTTP itself. Owning the router, body parsing and static serving keeps every byte of the request visible and shows how the pieces work under the hood.
- **Why SSE instead of WebSockets?** Updates only flow server → browser. SSE is plain HTTP, works through proxies, and the browser reconnects with `Last-Event-ID` for free.
- **Scaling out:** the `LiveHub` is in-process. With several instances it would be replaced by Redis Pub/Sub (and SQLite by PostgreSQL) without touching the routes.
