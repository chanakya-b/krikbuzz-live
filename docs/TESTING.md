# Testing

Results from 25 December 2026 on an Apple silicon Mac with a local PostgreSQL 17. All passed.

| Suite | Command | Result |
|---|---|---|
| Scoring engine and prediction rules | `pnpm test:unit` | 22 passed |
| API, WebSocket, predictions, chat, AI | `pnpm test:api` | 57 passed, including the Redis test |
| Browser journeys, layout, accessibility | `pnpm test:e2e` | 21 passed (Chrome) |
| Types | `pnpm typecheck` | Clean |

The same suites also passed on GitHub Actions (Linux, Node.js 22, Chromium).

The Redis test runs only when `TEST_REDIS_URL` is set; otherwise 56 pass and 1 is skipped. It ran against Redis 7.4.2.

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

## What the suites cover

- **Scoring:** every extra, wickets, strike, overs, innings, chase, tie, run rates; 100 simulated matches where batting, bowling, extras and ball records must agree and rebuild to the same state.
- **Persistence:** concurrent writers, sequence gaps, restart, two simulators, crashed simulator, pruning.
- **WebSocket:** 40 clients joining mid-play, balls bowled during a slow replay, dropped and repeated events, reconnect, a second instance with and without Redis.
- **Auth:** forged, unsigned and expired tokens; fan and admin access; login limits.
- **Predictions:** late, duplicate, ten simultaneous submissions, submissions racing the first ball, all scores, void overs, no double settlement, ties.
- **Chat and AI:** rolling limit, 422 with nothing stored, disguised abuse, harmless cricket talk, slow, failing and dishonest model responses.
- **Browser:** full journeys, dropped socket, unreachable API, keyboard use, 320, 375, 390, 430, 768, 1024 and 1440 px, WCAG A and AA checks in both themes.

## Not tested

- A real AI provider. No key was available, so provider behaviour was tested against a local stand-in for the OpenAI-compatible format. The Gemini request format has not been exercised.
- Deployed services, real phones, and Safari or Firefox.
