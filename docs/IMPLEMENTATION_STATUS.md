# Implementation status

Updated 25 December 2026. **Tested** means automated tests were run and passed. **Verified** means it was also observed working in the running app or production build.

| Requirement | Status |
|---|---|
| M1 Signup, login, server-enforced roles | Verified |
| M2 Always-live match, persistence, sequence, scoring | Verified |
| M3 WebSocket delivery, replay, gap recovery | Verified |
| M4 Predictions, locking, settlement, leaderboard | Verified |
| M5 Chat, rate limit, moderation with 422 | Verified (rule-based moderation) |
| M6 Commentary, Ask the Match | Verified with fallbacks. Tested with a stand-in provider, not a real one |
| M7 Responsive, accessible interface, both themes | Verified in Chrome |
| G1 Redis fan-out | Tested |
| G2 Innings summary with three highlights | Verified with fallbacks. AI version implemented, not tested |
| Production builds (API and web) | Verified locally |
| CI workflow | Verified: all steps passed on GitHub, including Redis and Chromium browser tests |
| GitHub publication | Published |
| Deployment to Vercel, Render and Neon | Not started: needs the owner's accounts |
| Push notifications, PWA, voice | Not started (optional) |
