# Deployment

**Status: deployed 25 December 2026, last updated and checked 27 December 2026.**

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

`EVALUATOR_PASSWORD` is set in `render.yaml`, because it is public. Changing it there and redeploying changes both test logins; removing it leaves the accounts in place with their last password.

`JWT_SECRET` and `ADMIN_PASSWORD` are generated; read the password in the Render dashboard. Migrations and seeding run on every start.

## 3. Vercel (web app)

Import the repository with root directory `apps/web`. Set `NEXT_PUBLIC_API_URL=https://<api>.onrender.com` and `NEXT_PUBLIC_WS_URL=wss://<api>.onrender.com`. These are built in, so redeploy after changing them. Then set `FRONTEND_URL` on Render to the final Vercel address.

## 4. Check it

- `https://<api>/api/health` returns `{"status":"ok"}`.
- `https://<api>/api/matches/demo` shows `lastSeq` rising between two requests.
- The web app shows **Live**, and the score changes without a refresh.

## Free-tier limits

Checked on the providers' own pages on 27 December 2026. **None of the three free plans expires**, so the site can stay up until 31 January and beyond. It could still be suspended for the rest of a month if an allowance ran out:

| Limit | Allowance | How far it goes |
|---|---|---|
| [Render](https://render.com/docs/free) running time | 750 hours a month | A full month is 744 |
| Render outgoing data | 5 GB a month | See "Messages to fans" below. All free services stop when it is spent |
| [Neon](https://neon.com/docs/introduction/plans) computing | 100 CU-hours a month | 400 hours of play at the smallest size, about 16 days without a break |
| Neon outgoing data | 5 GB a month | 0.2 GB was used in the first 11 hours of play, before reads were cut |
| Neon storage | 1 GB | Old balls are pruned after 100 matches |

All of these count only while the server is awake. Render [puts it to sleep](https://render.com/docs/free) after 15 minutes without a visitor and takes about a minute to wake; the page explains this and connects by itself. The match pauses during sleep.

**What protects the allowance**

- **Messages to fans.** The web app receives score changes instead of the whole scorecard, and a tab left in the background for ten minutes disconnects.
- **Reads.** The server no longer reads the scorecard back after writing it, or while checking for missed balls.

**What the owner should do**

- Do not add an uptime pinger. Keeping the server awake all month would use up Neon's allowance in about 16 days.
- Close match tabs when finished.
- Look at usage in the Render and Neon dashboards about once a week in January. If either passes three quarters, a paid plan for that month removes the risk.
- Open the site a couple of minutes before a demonstration.
