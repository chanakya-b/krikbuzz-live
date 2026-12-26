# Krikbuzz Live

A mobile-first cricket match centre: live scores over WebSocket, ball-by-ball commentary, over predictions with a leaderboard, moderated fan chat, and questions answered from match data.

**Live demo: https://krikbuzz-live-nu-rust.vercel.app**

The API runs on a free server that sleeps when idle. The page then says "Waking up live match server" and loads by itself, usually within a minute.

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
- **AI.** Ball commentary, chat moderation, grounded match answers and innings summaries. Everything works without an API key, using fallbacks that are labelled as such.
- **Interface.** Light and dark themes, 320 px to desktop, keyboard accessible.

## Run it locally

Needs Node.js 20.9 or later and pnpm 10 (`npm install -g pnpm@10`). PostgreSQL is not required: the project runs its own copy.

```bash
pnpm install
pnpm run setup      # creates .env with generated secrets
pnpm db:start       # PostgreSQL on port 5433; leave it running
```

In a second terminal:

```bash
pnpm db:migrate
pnpm db:seed        # optional: the API also seeds itself on start
pnpm dev            # web on http://localhost:3000, API on http://localhost:4000
```

To use your own PostgreSQL, set `DATABASE_URL` in `.env` and skip `pnpm db:start`.

**Admin login.** `pnpm run setup` generates one. Look for `ADMIN_EMAIL` and `ADMIN_PASSWORD` in `.env`. Admins get simulation controls on the Profile page.

## AI configuration

| Variable | Purpose |
|---|---|
| `AI_PROVIDER` | `gemini`, or `openai` for any OpenAI-compatible API |
| `AI_API_KEY` | Your key. Never commit it |
| `AI_MODEL`, `AI_FALLBACK_MODEL` | Optional; fallbacks are separated by commas. Gemini defaults to two Flash-Lite models, then Gemma 4, then Gemini 3 Flash for questions and chat only |
| `AI_BASE_URL` | For OpenAI-compatible providers |
| `AI_REQUESTS_PER_MINUTE` | Budget for each model, default 14. Gemini's free tier allows 15 |
| `AI_MIN_INTERVAL_MS`, `AI_HOURLY_LIMIT` | Commentary budget, default one call every 5 s and 200 an hour |
| `COMMENTARY_FALLBACK_MS` | How long a ball waits for its AI line before a template line stands in, default 4000 |
| `SIMULATOR_NORMAL_DELAY_MS`, `SIMULATOR_WICKET_DELAY_MS` | Pause before the next ball, and after a wicket. Default 2500, at most 2900 |

Commentary marked **AI** came from the model; **Auto** came from templates. See [Architecture](docs/ARCHITECTURE.md#ai) for how output is checked.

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
docs              Audit, roadmap, status, architecture, API, testing, deployment
```

## Documentation

[API and WebSocket](docs/API.md) · [Architecture and simulator](docs/ARCHITECTURE.md) · [Testing](docs/TESTING.md) · [Deployment](docs/DEPLOYMENT.md) · [Status](docs/IMPLEMENTATION_STATUS.md) · [Audit](docs/INITIAL_TECHNICAL_AUDIT.md) · [Roadmap](docs/IMPLEMENTATION_ROADMAP.md)

## Known limitations

- Only the demo match exists. There is no feed of real matches.
- Ball-by-ball records of the latest 100 matches are kept (`RETAIN_CYCLES`). Results, scorecards, chat, predictions and points are kept for good.
- Without Redis, a second API instance still receives every ball, but not chat or commentary events until the client reconnects.
- Rule-based moderation, used when no AI provider is available, misses subtle abuse and can block harmless messages that contain links or long numbers.
- The login token is kept in `localStorage`, so it would be exposed by a cross-site scripting flaw.
- No password reset or email verification.
- On free hosting the match pauses while the server sleeps.

## Possible next steps

Wicket push notifications, an offline scorecard, voice questions, several simultaneous matches.
