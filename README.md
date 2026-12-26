# Krikbuzz Live

A mobile-first cricket match centre: live scores over WebSocket, ball-by-ball commentary, over predictions with a leaderboard, moderated fan chat, and questions answered from match data.

**Live demo: https://krikbuzz-live-nu-rust.vercel.app**

The API runs on a free server that sleeps when idle. The page then says "Waking up live match server" and loads by itself, usually within a minute.

**[Test logins](#test-logins) · [Setup](#run-it-locally) · [Feature status](#feature-status) · [AI usage log](#ai-usage-log) · [Architecture](ARCHITECTURE.md) · [API](docs/API.md)**

A demo match is always being played. Start the app and it is live, with no setup and no cricket data provider. Teams and players are fictional.

| Desktop, dark | Tablet, light |
|---|---|
| ![Match centre on desktop](docs/screenshots/desktop-dark.png) | ![Match centre on tablet](docs/screenshots/tablet-light.png) |

| Home | Scorecard at 320 px | Ask the Match |
|---|---|---|
| ![Home on mobile](docs/screenshots/mobile-home.png) | ![Scorecard on a small phone](docs/screenshots/mobile-scorecard.png) | ![Ask the Match on mobile](docs/screenshots/mobile-ask.png) |

## Features

- **Live feed.** A ball every 2.5 seconds. Each is stored before it is broadcast and numbered without gaps.
- **Reliable realtime.** Native WebSocket. If the network drops, the score stays on screen and the app reconnects by itself, then receives exactly the balls it missed, once, in order.
- **One match after another.** Every match has its own chat, leaderboard, predictions and commentary. Finished matches stay readable at `/match/demo-12`.
- **Correct scoring.** Wides, no-balls and free hits, byes, run-outs, strike rotation, maidens, bowling limits, targets and ties.
- **Predictions.** Runs in the next over: 10 points for the right range, 3 for one range away. The server locks each over on its first delivery.
- **Fan chat.** Live, limited to 5 messages in any 10 seconds, moderated before anything is stored.
- **AI.** Ball commentary, chat moderation, grounded match answers and innings summaries. Everything works without an API key. Only text the model wrote is badged **AI**.
- **Interface.** Light and dark themes, 320 px to desktop, keyboard accessible.

## Test logins

| Role | Email | Password |
|---|---|---|
| Fan | `fan.test@krikbuzz.test` | `krikbuzz-judge-2026` |
| Admin | `admin.test@krikbuzz.test` | `krikbuzz-judge-2026` |

These are public logins made only for evaluation, on the live site and in a local setup. The owner's admin account is separate and private. You can also sign up with any email: nothing is sent to it. The match, scorecard, commentary and Ask the Match need no login.

The admin finds simulation controls on the Profile page. A stopped match resumes by itself within 2 minutes, so the demo is always live.

## Technology

| Part | Built with |
|---|---|
| Web app | Next.js 16, React 19, Tailwind CSS 4, TanStack Query, Zustand |
| API and realtime | Node.js, Express 5, native WebSocket (`ws`), Zod, bcrypt, JSON Web Tokens |
| Data | PostgreSQL with Prisma. Redis is optional, for more than one API instance |
| AI | Google Gemini free tier, or any OpenAI-compatible API |
| Tests | Vitest, Supertest, Playwright, axe |
| Hosting | Vercel (web), Render (API), Neon (database) |

## How it fits together

A simulator bowls a ball every 2.5 seconds. Each ball is scored, stored with the next sequence number and used to settle predictions, all in one database transaction. Only then is it sent to every connected fan. AI commentary follows separately, so a slow model never delays a ball. A fan who reconnects sends the last sequence number they hold and receives everything after it, in order, before live balls.

Diagrams, the data model, trade-offs and scaling are in [ARCHITECTURE.md](ARCHITECTURE.md).

## Run it locally

You need:

- Node.js 20.9 or later. Use a released version: Next.js does not start on Node 27 previews
- pnpm 10 (`npm install -g pnpm@10`)
- Free ports 3000, 4000 and 5433

PostgreSQL is not required: the project runs its own copy.

```bash
git clone https://github.com/chanakya-b/krikbuzz-live.git
cd krikbuzz-live
pnpm install
pnpm run setup      # creates .env from .env.example, with generated secrets
pnpm db:start       # PostgreSQL on port 5433; leave it running
```

In a second terminal:

```bash
pnpm db:migrate     # creates the tables
pnpm db:seed        # optional: the API also seeds itself on start
pnpm dev            # web on http://localhost:3000, API on http://localhost:4000
```

To run them separately, use `pnpm dev:api` and `pnpm dev:web`. To use your own PostgreSQL, set `DATABASE_URL` in `.env` and skip `pnpm db:start`.

## Environment variables

All of them are in [.env.example](.env.example) with explanations. `pnpm run setup` fills in what is required.

| Variable | Needed | Purpose |
|---|---|---|
| `DATABASE_URL` | **Required** | PostgreSQL address |
| `JWT_SECRET` | **Required** | Signs login tokens. At least 32 characters |
| `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_WS_URL` | **Required in production** | Where the browser finds the API. Built into the web app |
| `FRONTEND_URL` | **Required in production** | Browser origins allowed to call the API, separated by commas |
| `NODE_ENV`, `PORT`, `LOG_LEVEL` | Optional | Usual meanings. Port defaults to 4000 |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Optional | The owner's admin account |
| `EVALUATOR_PASSWORD` | Optional | Creates the two public test logins above |
| `AI_PROVIDER` | Optional | `gemini`, or `openai` for any OpenAI-compatible API. Empty means no AI |
| `AI_API_KEY` | With a provider | Your key. Never commit it |
| `AI_MODEL`, `AI_FALLBACK_MODEL` | Optional | Fallbacks are separated by commas. Gemini has defaults |
| `AI_BASE_URL` | Optional | For OpenAI-compatible providers |
| `AI_REQUESTS_PER_MINUTE` | Optional | Budget for each model, default 14. Gemini's free tier allows 15 |
| `AI_MIN_INTERVAL_MS`, `AI_HOURLY_LIMIT` | Optional | Commentary budget, default one call every 5 s and 200 an hour |
| `COMMENTARY_FALLBACK_MS` | Optional | How long a ball waits for its AI line, default 4000 |
| `SIMULATOR_NORMAL_DELAY_MS`, `SIMULATOR_WICKET_DELAY_MS` | Optional | Pause before the next ball. Default 2500, at most 2900 |
| `SIMULATOR_MAX_STOP_MS` | Optional | How long an admin's stop lasts, default 2 minutes |
| `RETAIN_CYCLES` | Optional | Matches whose ball-by-ball record is kept, default 100 |
| `REDIS_URL` | Optional | Only for more than one API instance |

## Feature status

**Tested** means automated tests pass, locally and on GitHub Actions. **Live** means also seen working on the deployed site.

| Requirement | Status | What it does |
|---|---|---|
| M1 Auth and roles | Tested, live | Signup, login, fan and admin roles checked on the server |
| M2 Live feed | Tested, live | Every ball stored and numbered; score, wickets, legal-ball overs and run rate |
| M3 Realtime | Tested, live | Every ball to every fan; missed balls replayed in order on reconnecting |
| M4 Predictions | Tested, live | Locked at the first ball of the over, one per fan per over, 10 or 3 points, live table |
| M5 Fan chat | Tested, live | Live chat, 5 messages in 10 seconds, moderation with HTTP 422 |
| M6 AI | Tested, live | A line for every ball, and answers from match data that refuse what it cannot tell |
| M7 Product quality | Tested, live | 320 px to desktop, loading, empty and error states, keyboard, WCAG AA checks |
| G1 Redis across two instances | Tested | Works in tests with a real Redis. The live site runs one instance without it |
| G2 Innings summary | Tested, live | Overview and three highlights at the end of each innings |
| Bonus: push notifications, offline scorecard, voice | Not built | |

## AI usage log

### In the app

| Where | Model's job | How it is kept honest | Without AI |
|---|---|---|---|
| Ball commentary | One line for each ball, from that ball's data only | A line is refused if it contradicts the ball or mentions a figure, shot or fielder that is not recorded | A template line, without the AI badge |
| Ask the Match | Words the answer, or finds it in a fact sheet | It has no database access. Rankings, overs, wickets, partnerships and who is yet to bat are worked out in code, and the model may only reword them. Unknown names or figures are discarded | The same exact answers and lookups |
| Chat moderation | Judges messages that pass the fixed rules | Messages are treated as untrusted text | A stricter set of rules |
| Innings summary | An overview and three highlights | Every figure is checked against the scorecard | Built from the scorecard |

Models, in order: `gemini-3.1-flash-lite`, `gemini-flash-lite-latest`, `gemma-4-26b-a4b-it`, then `gemini-3-flash-preview` for questions and chat only. When the free daily quota of all of them is spent, the right-hand column takes over until it resets.

### In building it

The project was built with Claude Code, Anthropic's AI coding assistant, directed by the repository owner, who set the requirements, made the product decisions, set up the hosting and tested on real devices. Claude wrote code, tests and documentation, and its commits say so in a `Co-Authored-By` line.

## Tests

```bash
pnpm typecheck
pnpm test           # scoring engine and API (needs pnpm db:start)
pnpm test:e2e       # browser journeys, seven widths, both themes, accessibility
pnpm --filter @krikbuzz/api ai:check   # real calls to the configured AI provider
pnpm loadtest       # 50 WebSocket clients for 40 seconds
```

Browser tests need Chromium (`pnpm --filter @krikbuzz/web exec playwright install chromium`) or an installed Chrome (`PW_CHANNEL=chrome pnpm test:e2e`). Measured results are in [Testing](docs/TESTING.md).

## Structure

```
apps/api          Express, ws, Prisma: REST, WebSocket hub, simulator, AI
apps/web          Next.js, Tailwind, TanStack Query, Zustand
packages/shared   Pure scoring engine, prediction rules, API types and validation
prisma            Schema and migrations
docs              Audit, roadmap, status, API, testing, deployment, submission
```

## Documentation

[API and WebSocket](docs/API.md) · [Architecture](ARCHITECTURE.md) · [Testing](docs/TESTING.md) · [Deployment](docs/DEPLOYMENT.md) · [Status](docs/IMPLEMENTATION_STATUS.md) · [Submission checklist](docs/SUBMISSION_CHECKLIST.md) · [Audit](docs/INITIAL_TECHNICAL_AUDIT.md) · [Roadmap](docs/IMPLEMENTATION_ROADMAP.md)

## Known limitations

- Only the demo match exists. There is no feed of real matches.
- Ball-by-ball records of the latest 100 matches are kept (`RETAIN_CYCLES`). Results, scorecards, chat, predictions and points are kept for good.
- Without Redis, a second API instance still receives every ball, but not chat or commentary events until the client reconnects.
- Rule-based moderation, used when no AI provider is available, misses subtle abuse and can block harmless messages that contain links or long numbers.
- The login token is kept in `localStorage`, so it would be exposed by a cross-site scripting flaw.
- No password reset or email verification.
- On free hosting the match pauses while the server sleeps, and heavy use could exhaust a monthly allowance. See [Deployment](docs/DEPLOYMENT.md#free-tier-limits).
- A question worded in a way the exact lookups do not recognise needs the AI model. When its free quota is spent, such questions are declined rather than guessed.

## Possible next steps

Wicket push notifications, an offline scorecard, voice questions, several simultaneous matches.
