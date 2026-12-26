# Deployment

**Status: deployed 25 December 2026.**

| Part | Address |
|---|---|
| Web app (Vercel) | https://krikbuzz-live-nu-rust.vercel.app |
| API (Render) | https://krikbuzz-live-api-9zz9.onrender.com |
| WebSocket | `wss://krikbuzz-live-api-9zz9.onrender.com/ws?matchId=demo` |
| Database | Neon, Singapore |

The steps below recreate this setup. Render adds letters to the service address when the name is taken, so always copy it from the dashboard.

Database first, then API, then web app.

## 1. Neon (PostgreSQL)

Create a project, ideally in the same region as the API (`render.yaml` uses Singapore). Copy the **direct** connection string (without `-pooler`): one long-running server does not need a pooler. If the pooled one is used by mistake, the server and the migrations switch to the direct address by themselves, because a pooled connection can leave a lock behind that blocks play or later deploys.

## 2. Render (API)

Create a Blueprint from the repository; it reads `render.yaml`. Fill in:

| Variable | Value |
|---|---|
| `DATABASE_URL` | Neon connection string |
| `ADMIN_EMAIL` | Email for the admin login |
| `FRONTEND_URL` | The Vercel address, for example `https://your-app.vercel.app` |
| `AI_PROVIDER`, `AI_API_KEY`, `AI_MODEL` | Optional |
| `REDIS_URL` | Optional, Upstash TCP address (`rediss://...`) |

`JWT_SECRET` and `ADMIN_PASSWORD` are generated; read the password in the Render dashboard. Migrations and seeding run on every start.

## 3. Vercel (web app)

Import the repository with root directory `apps/web`. Set `NEXT_PUBLIC_API_URL=https://<api>.onrender.com` and `NEXT_PUBLIC_WS_URL=wss://<api>.onrender.com`. These are built in, so redeploy after changing them. Then set `FRONTEND_URL` on Render to the final Vercel address.

## 4. Check it

- `https://<api>/api/health` returns `{"status":"ok"}`.
- `https://<api>/api/matches/demo` shows `lastSeq` rising between two requests.
- The web app shows **Live**, and the score changes without a refresh.

## Free-tier limits

Checked 25 December 2026.

- Render's free service [sleeps after 15 minutes](https://render.com/docs/free) without incoming HTTP requests or WebSocket messages and takes about a minute to wake. The match pauses, then resumes. The app tells waiting visitors why.
- [Neon's free plan](https://neon.com/pricing) includes 100 compute-hours a month, about 16 days of continuous play at the smallest size.
- Open the site a couple of minutes before a demonstration.
