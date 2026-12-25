# Initial technical audit

Written 25 December 2026, before any application code. Scope: the full product specification.
**P0** must be resolved before submission, **P1** if time permits, **P2** only once the core is stable.

## Contradictions and gaps that change the design

| # | Pri | Area | Problem in the specification | Decision |
|---|---|---|---|---|
| 1 | P0 | Predictions / schema | The demo match loops forever under one id, but predictions are unique on `(user, match, innings, over)`. From the second loop on, a fan could never predict again. | Add a `cycle` (play-through) column. Uniqueness is `(user, match, cycle, innings, over)`. The API body is unchanged; the server supplies the current cycle. |
| 2 | P0 | Balls / storage | `seq` must rise forever and every ball must be stored: about 34,000 rows a day, which exhausts a free database and makes `GET /balls` unbounded. | `seq` never resets. The newest `RETAIN_CYCLES` play-throughs (default 10, about 2 hours) are kept; older demo balls are pruned. Clients start from `cycleStartSeq`. |
| 3 | P0 | Simulator | "At least one ball every 3 seconds" leaves no room for innings breaks, and a 3.0 s timer plus database latency misses the target. | Drift-corrected 2.5 s tick. No pauses between overs, innings or matches. |
| 4 | P0 | Predictions | Checking "has the over begun?" and then inserting is a race with the simulator. | Ball writes and prediction writes both lock the match row, so they are serialised by PostgreSQL. |
| 5 | P0 | WebSocket | Fetch-then-subscribe loses events (noted in the spec). Out-of-order commits from two writers would also break replay. | Register, buffer, replay, drain, dedupe by per-connection sequence. `seq` is allocated under the match row lock, so commit order equals sequence order. |
| 6 | P0 | Over numbering | `"over": 5` could mean 4.1-4.6 or 5.1-5.6. | Over numbers are 1-based everywhere in the API (1-20): over 5 is the fifth over. Scores use completed-over notation (`4.3`, then `5.0`, never `4.6`). |
| 7 | P0 | AI commentary | One LLM call per ball is about 34,000 calls a day; free tiers allow a small fraction of that. | Queue and batch waiting balls into one call, with a minimum interval, a daily cap and a circuit breaker. Balls that cannot be covered get template commentary, labelled as such. No LLM calls are made when nobody is connected. |
| 8 | P0 | Moderation | "Provider unavailable" has no defined behaviour. | Rules always run first. If the LLM is missing or fails, a stricter rule set decides; nothing is approved unchecked. |
| 9 | P0 | Settlement | Innings can end mid-over (chase completed, all out), and some predicted overs never start. | An over cut short is settled on the runs actually scored. Overs that never start are marked `void` and score nothing. |
| 10 | P1 | Simulator | Rolling deploys briefly run two processes, giving two simulators. | A lease on the match row, checked inside the ball transaction. |
| 11 | P1 | Multi-instance | Without Redis a second instance would never see the first one's balls. | Redis Pub/Sub when configured, plus a database poll that heals any gap when it is not. |
| 12 | P1 | Admin access | No credentials may be hardcoded, but an evaluator needs an admin. | Admin is seeded from `ADMIN_EMAIL` / `ADMIN_PASSWORD`. The setup script generates a random local password in `.env`. |
| 13 | P1 | Ask the Match | Authentication is not stated. | Open to signed-out users, with a per-client rate limit. |
| 14 | P1 | Colour | White on `#16C784` and `#0D9F6E` as small text fail WCAG AA. | Tokens kept as given; dark text on the dark-theme accent, and a darker accent shade for light-theme text. |
| 15 | P1 | Auth storage | Web and API are on different sites, so cookies would be third-party. | Bearer token in `localStorage`, 7-day expiry, role re-read from the database on each request. The XSS exposure is a known trade-off. |

## Review by area

- **Stack.** Sound. TypeScript is pinned to 5.9 and Prisma to 6 because their new majors change tooling. No local PostgreSQL is assumed: a project-local server is provided for development.
- **Separation.** Scoring rules are pure functions in `packages/shared`, so they can be tested without a database.
- **Atomicity.** Ball, score state, over result and prediction settlement commit in one transaction. Broadcasting happens only after commit.
- **Restart.** State is stored with the match and can be rebuilt by folding the stored balls. The random generator is seeded by match and sequence, so no generator state is lost.
- **Cricket rules easily got wrong.** Byes and leg-byes are not charged to the bowler; run-outs are not credited to the bowler; a no-ball is a ball faced but a wide is not; only a run-out can dismiss a batter on a no-ball or free hit; a maiden allows byes; a bowler has at most four overs and never two in a row.
- **Chat.** Rejected attempts count toward the rate limit, otherwise moderation could be flooded.
- **LLM safety.** Chat text and questions are untrusted. The model has no tools or database access, receives only a fact sheet, and an answer containing a number absent from that sheet is discarded.
- **Bottlenecks.** One Node process comfortably fans out to hundreds of sockets; slow clients are disconnected and can resume by sequence.

## Deployment feasibility

Checked 25 December 2026.

- **[Render free](https://render.com/docs/free)**: sleeps after 15 minutes without an incoming HTTP request or [WebSocket message](https://render.com/changelog/free-web-services-now-remain-active-while-receiving-websocket-messages), about a minute to wake, 750 hours a month. The match is therefore paused while the service sleeps and resumes from stored state.
- **[Neon free](https://neon.com/pricing)**: 100 compute-hours a month. A continuously running match at 0.25 CU uses that in about 16 days, so an always-awake deployment needs a paid database.
- **Vercel** hosts only the web app; it cannot run the simulator or WebSocket server.

## Highest risks to evaluation

1. Lost or duplicated balls on reconnect: covered by handoff tests and a 50-client measurement.
2. Late predictions slipping in: covered by row locking and a concurrency test.
3. Publishing and deployment need the owner's accounts.
