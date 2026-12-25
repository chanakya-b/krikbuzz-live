# Implementation roadmap

Deadline: 26 December 2026, 11:59 PM IST.

| Phase | Priority | Deliverable | Done when |
|---|---|---|---|
| 1 Foundation | P0 | Monorepo, schema, migration, seed, local database | API starts on a clean checkout |
| 2 Backend core | P0 | Health, auth, roles, matches, balls | Endpoint tests pass |
| 3 Cricket engine | P0 | Pure scoring engine, delivery generator, simulator | Engine tests pass, including full simulated matches |
| 4 Realtime | P0 | `/ws`, replay handoff, gap recovery | Handoff tests pass; 50-client latency measured |
| 5 Fan features | P0 | Predictions, settlement, leaderboard, chat, moderation | Rule and race tests pass |
| 6 AI | P0 | Commentary queue, Ask the Match, fallbacks | Works with no key, a working provider and a failing provider |
| 7 Web app | P0 | All screens, both themes, 320-1440 px | Browser checks pass |
| 8 Publication | P0 | GitHub repository | Remote contents verified |
| 9 Deployment | P1 | Vercel, Render, Neon | Production endpoints verified |
| 10 Enhancements | P1 | G1 Redis fan-out, G2 innings summary | Tested |
| Later | P2 | Push notifications, PWA, voice questions | Not planned for this submission |

## Architecture

```
Next.js (Vercel) --REST/WebSocket--> Express + ws (Render) --> PostgreSQL (Neon)
                                       |- simulator (one lease holder)
                                       |- commentary queue --> LLM (optional)
                                       `- event bus --> Redis Pub/Sub (optional)
```
