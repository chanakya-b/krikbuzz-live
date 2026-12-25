# Testing

Results from 25 December 2026 on an Apple silicon Mac with a local PostgreSQL 17. All passed.

| Suite | Command | Result |
|---|---|---|
| Scoring engine and prediction rules | `pnpm test:unit` | 22 passed |
| API, WebSocket, predictions, chat, AI | `pnpm test:api` | 62 tests: 61 pass and the Redis one is skipped unless `TEST_REDIS_URL` is set |
| Browser journeys, layout, accessibility | `pnpm test:e2e` | 26 passed (Chrome) |
| Types | `pnpm typecheck` | Clean |

The same suites also passed on GitHub Actions (Linux, Node.js 22, Chromium).

The Redis test passed locally against Redis 7.4.2 and runs on every GitHub Actions build.

## Delivery to 50 fans

`pnpm loadtest`: 50 WebSocket clients for 40 seconds, server in its own process, a ball every 0.5 s (five times the normal rate), one client cut off every second.

| Measure | Result |
|---|---|
| Live deliveries measured | 4,161 |
| Latency p50 / p95 / p99 | 10 / 13 / 16 ms |
| Maximum latency | 18 ms (requirement: 1,000 ms) |
| Forced reconnects | 39 |
| Missing, duplicate, out-of-order balls | 0, 0, 0 |

Latency runs from generating the ball, before it is stored, to receipt. Server and clients shared one machine, so internet latency is not included.

## Ball timing

Over 205 consecutive balls at the default setting, the average gap was 2.500 s and the longest 2.537 s. The production build was killed with `kill -9` and resumed from the next ball.

## Real AI provider

Checked on 25 December 2026 with a free-tier Gemini key.

`pnpm --filter @krikbuzz/api ai:check` made 16 calls with no failures (median 1 s, before the current model order was chosen). Moderation judged all 5 samples correctly, including subtle abuse and a message telling it to approve itself. Ask the Match gave grounded answers, declined two questions the data cannot answer, and ignored an instruction to report a false score. The innings summary was correct.

The running app was then watched at normal match speed with a question every 12 seconds. Over the last two runs (75 balls, 171 seconds):

| Measure | Result |
|---|---|
| Commentary written by AI | 63 of 67 lines (94%); the rest used templates |
| Questions answered by AI | 14 of 14 |
| Typical delay between ball and commentary | 6 to 8 s, at most 13.4 s |

These results depend on Google's load at the time. The newest model returned 503 in several earlier calls, which is why there is a fallback model.

## Live deployment

Checked on 25 December 2026 from India against the deployed services.

- WebSocket: replayed from a given sequence, then live; 26 consecutive balls with none missing or repeated. Delivery took 88 to 357 ms, including the internet.
- Commentary: 15 of 17 lines written by AI.
- Chrome at 390 and 1440 px: score live within 3.3 s, balls arriving without a refresh, every match section loading, no console errors, no sideways scrolling.
- Protected endpoints returned 401 without a login.
- On an Android phone, the owner signed up, logged in and had two predictions scored correctly. That test also showed the chat box hidden behind the bottom bar on phones, which is now fixed, covered by tests at five screen sizes, and confirmed working on the same phone.

## What the suites cover

- **Scoring:** every extra, wickets, strike, overs, innings, chase, tie, run rates; 100 simulated matches where batting, bowling, extras and ball records must agree and rebuild to the same state.
- **Persistence:** concurrent writers, sequence gaps, restart, two simulators, crashed simulator, pruning.
- **WebSocket:** 40 clients joining mid-play, balls bowled during a slow replay, dropped and repeated events, reconnect, a second instance with and without Redis.
- **Auth:** forged, unsigned and expired tokens; fan and admin access; login limits.
- **Predictions:** late, duplicate, ten simultaneous submissions, submissions racing the first ball, all scores, void overs, no double settlement, ties.
- **Chat and AI:** rolling limit, 422 with nothing stored, disguised abuse, harmless cricket talk, slow, failing and dishonest model responses.
- **Browser:** full journeys, dropped socket, unreachable API, keyboard use, 320, 375, 390, 430, 768, 1024 and 1440 px, WCAG A and AA checks in both themes.

## Not tested

- Other AI providers. The OpenAI-compatible format was tested only against a local stand-in.
- The daily AI quota, and AI behaviour with many simultaneous fans on a free key.
- Admin controls on the deployed site (they pass in the local browser suite).
- iPhones, and Safari or Firefox.
