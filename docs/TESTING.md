# Testing

Results from 27 December 2026 on an Apple silicon Mac with a local PostgreSQL 17.

| Suite | Command | Result |
|---|---|---|
| Scoring engine and prediction rules | `pnpm test:unit` | 24 passed |
| API, WebSocket, matches, timing, predictions, chat, AI | `pnpm test:api` | 96 tests: 95 pass locally, and the Redis one is skipped unless `TEST_REDIS_URL` is set |
| Browser journeys, layout, accessibility | `pnpm test:e2e` | 29 tests, all passed on GitHub Actions. Locally the 14 journeys were run and passed |
| Types | `pnpm typecheck` | Clean |

All suites pass on GitHub Actions (Linux, Node.js 22, Chromium), including the Redis test: 24, 96 and 29 passed.

The Redis test passed locally against Redis 7.4.2 and runs on every GitHub Actions build.

## Delivery to 50 fans

**On the live site**, 27 December 2026, 50 WebSocket clients in India for 45 seconds, with one of ten cut off every 3 seconds:

| Measure | Result |
|---|---|
| Fans connected | 50 of 50 |
| Deliveries measured | 1,032 |
| Delay p50 / p95 / p99 | 80 / 137 / 176 ms |
| Longest delay | 232 ms (requirement: 1,000 ms) |
| Reconnects | 14 |
| Missing, duplicate, out-of-order balls | 0, 0, 0 |

Delay runs from generating the ball to receipt, so it includes storing it and the internet. It relies on the two clocks agreeing, which was checked only to the second. Earlier that night, with a whole scorecard in every message, the same test had a p99 of 682 ms and a longest delay of 2,956 ms. That is why messages are now small. One run is a sample, not a guarantee: a free server and a home network both vary.

**Locally**, `pnpm loadtest` with 50 clients for 25 seconds, a ball every 0.5 s (five times the normal rate) and one client cut off every second: 2,602 deliveries, p50 9 ms, p99 15 ms, longest 16 ms, 24 reconnects, and no missing, duplicate or out-of-order balls.

## Ball timing and startup

**Ball timing.** Measured at the default settings over 40 balls: every gap was between 2.502 and 2.507 s, wickets included (requirement: at most 3 s). Balls reached a local client within 20 ms of being bowled. The production build was killed with `kill -9` and resumed from the next ball.

**Startup.** The old start command took 2.3 s and 1.9 s of processor time; the new one 0.64 s and 0.78 s. Free hosting has a small fraction of this processor, so the saving there is larger. On Render, a restart on 26 December took 22.7 s from the last ball before it to the first ball after it, with no ball lost. A wake-up from sleep has not been timed, because visitors kept the server awake.

## Real AI provider

Checked on 25 December 2026 with a free-tier Gemini key.

`pnpm --filter @krikbuzz/api ai:check` made 16 calls with no failures (median 1 s, before the current model order was chosen). Moderation judged all 5 samples correctly, including subtle abuse and a message telling it to approve itself. Ask the Match gave grounded answers, declined two questions the data cannot answer, and ignored an instruction to report a false score. The innings summary was correct.

The running app was watched on the evening of 26 December, with the daily quota of both main models already spent, so commentary had only Gemma 4, which refused 18 calls as overloaded:

| Measure | Result |
|---|---|
| Every ball has a line | Always within 4.0 s |
| Lines written by AI at the end of 90 s | 28 of 35. The other 7 were the newest balls, still waiting for their AI line |
| Questions answered by AI | 5 of 5 |

Earlier the same day the main models wrote 252 of 359 lines (70%) on the live site, before lost lines were retried.

Forty-three questions about ranks, overs and wickets were checked against a live scorecard. The wrong answers found this way are now tests. On 27 December another 36 questions, many of them rewordings about who is yet to bat and partnerships, were checked against a live scorecard with the AI switched off. Two wrong answers and several needless refusals were fixed and became tests.

## Live deployment

Checked again on 27 December 2026, after the last code change:

- Fresh browser session with no cookies or saved data, phone size: home, match centre live within 4 s, score changing without a refresh, every section opening, no console errors, no sideways scrolling. It contacted only the site and its API. On desktop size, the overview, scorecard, commentary, predictions and Ask the Match were checked.
- Contract: health, matches, balls since a sequence, leaderboard and questions answered as specified. Predictions, chat and simulate returned 401 without a login or with a forged token.
- Longest gap between balls: 2,517 ms.
- Three redeploys that night: the match carried on after each.
- AI: 1,790 lines written by the model in the three hours from 2 PM on 26 December, until the free daily quota ran out. The latest checks ran with the quota spent, so answers came from the exact lookups.

### Earlier checks

Checked on 25 December 2026 from India, before the changes of 26 December.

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
- **Matches:** separate chat, leaderboard, predictions, balls and summaries; results kept; a message caught in moderation as the match changes; abandoned matches; restarts; no double settlement.
- **Timing:** a ball at least every 3 s, normal and wicket pauses, across a restart and with two servers; never early; broadcast at once.
- **Ask the Match:** every kind of rank including ones that do not exist, single overs and wickets, refusals instead of answers to another question, and reworded answers that change a name or figure.
- **Commentary:** a second try for refused lines, the hourly allowance, hidden pages, moving on from a spent model, template at the deadline then replaced by AI, a stuck call not holding up others, no repeated calls.
- **Browser:** network loss and automatic recovery with every ball listed once, a sleeping server, and the full change from one match to the next.
- **Chat and AI:** rolling limit, 422 with nothing stored, disguised abuse, harmless cricket talk, slow, failing and dishonest model responses.
- **Browser:** full journeys, dropped socket, unreachable API, keyboard use, 320, 375, 390, 430, 768, 1024 and 1440 px, WCAG A and AA checks in both themes.

## Not tested

- Other AI providers. The OpenAI-compatible format was tested only against a local stand-in.
- The daily AI quota, and AI behaviour with many simultaneous fans on a free key.
- Signing in with the public test logins on the deployed site. Both accounts exist there with the right roles, and the same logins pass in automated tests.
- Admin controls on the deployed site (they pass in the browser suite).
- Waking from sleep on Render.
- iPhones, and Safari or Firefox.
