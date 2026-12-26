# Architecture

How Krikbuzz Live works, as built. Every diagram describes code in this repository.

[System](#system) · [One ball](#one-ball) · [Replay](#replay-without-loss) · [Sign-in and roles](#sign-in-and-roles) · [Predictions](#predictions) · [Chat](#fan-chat-and-moderation) · [AI](#ai) · [Data model](#data-model) · [Trade-offs](#technology-choices-and-trade-offs) · [100,000 fans](#what-breaks-first-at-100000-fans)

## System

```mermaid
flowchart LR
  subgraph Browser["Browser: Next.js on Vercel"]
    UI[Screens] --- Live["live.ts: one shared connection"]
  end
  subgraph Server["API process: Express and ws on Render"]
    REST[REST routes]
    Hub[WebSocket hub]
    Sim[Ball simulator]
    Balls[Ball service]
    Bus[Event bus]
    AI["AI: commentary, answers, moderation, summaries"]
  end
  DB[(PostgreSQL on Neon)]
  LLM[Gemini or OpenAI-compatible API]
  Redis[(Redis Pub/Sub, optional)]
  Live -- "snapshot, history, actions" --> REST
  Hub -- "every ball, chat, commentary" --> Live
  Sim -- "tick every 2.5 s" --> Balls
  REST -- "admin simulate" --> Balls
  Balls -- "one transaction" --> DB
  Balls -- "after commit" --> Bus
  Bus --> Hub
  Bus <-.-> Redis
  Balls -- "queue, never awaited" --> AI
  AI <--> LLM
  AI --> Bus
  REST --> AI
  REST --> DB
  Hub -- "replay" --> DB
```

| Part | Responsibility | Code |
|---|---|---|
| Web app | Screens, one shared live connection, catching up after a break | `apps/web/src` |
| REST API | Accounts, matches, history, predictions, chat, questions, admin control | `apps/api/src/modules/*/routes.ts` |
| WebSocket hub | Sends every ball to every fan in order, and replays missed ones | `modules/websocket/hub.ts` |
| Simulator | Decides when the next ball is due, and that only one process bowls it | `simulator/simulator.ts` |
| Ball service | The only writer of balls: scores, stores, settles, then announces | `modules/scoring/ballService.ts` |
| Scoring engine | Pure cricket rules with no database or clock | `packages/shared/src/engine.ts` |
| AI | Commentary, answers, moderation, summaries. Never on the path of a ball | `modules/ai`, `modules/chat/moderation.ts` |
| PostgreSQL | The source of truth. Everything else can restart from it | `prisma/schema.prisma` |

**Redis.** The live site runs one instance without Redis. With `REDIS_URL` set, the event bus publishes each event to a Redis channel and every instance passes it to its own fans; the chat, login, question and simulation limits are shared as well. This is covered by a test that runs on every CI build with two instances and a real Redis.

## One ball

```mermaid
sequenceDiagram
  participant S as Simulator
  participant B as Ball service
  participant D as PostgreSQL
  participant H as WebSocket hub
  participant F as Fans
  participant A as AI
  S->>B: tick
  B->>D: lock match row, check lease and due time
  B->>B: generate delivery, apply scoring engine
  B->>D: ball with seq = lastSeq + 1, new state, over result, settled predictions
  D-->>B: commit
  B->>H: ball event
  H->>F: the ball and the score after it
  B-)A: queue commentary
  A--)H: one line, when ready
  H--)F: commentary for that seq
```

`apps/api/src/modules/scoring/ballService.ts`

1. Lock the match row (`SELECT ... FOR UPDATE`).
2. Generate a delivery and apply the pure scoring engine.
3. In the same transaction: insert the ball with `lastSeq + 1`, save the match state, record the over result, settle predictions.
4. Commit, then publish the event.
5. Queue commentary. Nothing after step 4 can delay or lose a ball.

Because the sequence is allocated under the row lock, commit order equals sequence order, and a reader who sees ball *n* can always see every ball before it.

## Simulator

- The next ball is timed from the last one: 2.5 s by default (`SIMULATOR_NORMAL_DELAY_MS`, and `SIMULATOR_WICKET_DELAY_MS` after a wicket). The server refuses to start with either above 2.9 s, because the match must have a ball at least every 3 s. The pause delays only the next ball; a stored ball is broadcast at once. The due time is saved on the match row, so innings changes, new matches, restarts and second instances all keep the same rhythm.
- Locks cannot linger. The database itself ends a transaction left idle for 4 s, and waits of over 3 s for the match row are abandoned and retried, so a dropped connection costs seconds of play, not minutes.
- One chained timer per process: the next attempt is set only after the last has finished, so deliveries cannot overlap.
- The match row holds a lease that runs until 4 s after the next ball is due. Only the lease holder bowls, so overlapping deployments cannot run two simulators. A clean shutdown releases the lease; after a crash the next process waits for it to expire.
- State is stored with the match, and randomness is derived from the match seed and ball number, so a restart continues where play stopped.
- When a match ends, the next ball starts a new match (see [Matches](#matches)). An admin stop is a pause: play resumes on an admin start, a restart, or by itself after 2 minutes (`SIMULATOR_MAX_STOP_MS`), and continues the same match.

## Replay without loss

`apps/api/src/modules/websocket/hub.ts`

1. Register the client; its live events go to a buffer.
2. Send stored balls after `since`.
3. Drain the buffer, skipping balls already sent but passing on their score, which may be newer than the one read in step 2. This step is synchronous, so nothing can slip in.
4. Go live. If a ball ever arrives out of step, the client returns to step 2.

```mermaid
sequenceDiagram
  participant F as Fan
  participant H as Hub
  participant D as PostgreSQL
  Note over F: holds balls up to 105, network drops
  F->>H: /ws?matchId=demo&since=105
  H->>H: register, buffer live events
  H->>D: balls after 105
  D-->>H: 106 to 112
  Note over H: ball 113 is bowled and buffered
  H->>F: 106 ... 112, score, replay_complete
  H->>F: 113 from the buffer, then live
```

Every connection tracks its last sequence. The browser also tracks its own, and reconnects from it.

**Losing the network.** A dead network can leave a socket looking open, so the browser does not wait for a close event. It reacts to the system's offline signal at once, and otherwise pings every 5 s and gives up after 4 s of silence. The score stays on screen under "Connection lost — reconnecting", retries back off from 0.5 s to 8 s, and regaining the network or returning to the tab retries immediately. The Live badge returns only after the replay is complete.

When Redis is absent, or its events are lost, each instance checks the database for balls it has not announced.

**Hidden tabs.** After ten minutes in the background a tab disconnects, so a forgotten one does not keep a free server awake. Looking at it again reconnects from the last ball.

**Message size.** A ball message holds the ball and the score after it, under 1 KB. A full scorecard would be about 6 KB: with one in every message, 50 fans on the live site saw typical delays of 178 ms instead of 95 ms, and an occasional straggler above a second. The web app needs the scorecard, so it connects with `delta=1` and receives only what changed since the ball before. The server sends a change only to a client that must already hold what it applies to; otherwise, and at the start of every match, it sends the whole one. (WebSocket compression would also help, but Render's proxy removes it.) Each message is encoded once and shared by every fan.

## Sign-in and roles

```mermaid
flowchart LR
  L[Email and password] --> C{bcrypt match?}
  C -- no --> E1[401, same message for unknown email]
  C -- yes --> T["HS256 token, 7 days, holds only the user id"]
  T --> R[Request with Bearer token]
  R --> V{Signature and expiry valid?}
  V -- no --> E2[401]
  V -- yes --> U[Read user and role from the database]
  U --> P{Route needs admin?}
  P -- "yes, but fan" --> E3[403]
  P -- otherwise --> OK[Handler]
```

Signup always creates a fan: a `role` in the body is dropped. The token carries no role, so editing it gains nothing. Admins exist only through server settings: the owner's from `ADMIN_EMAIL` and `ADMIN_PASSWORD`, and the two public evaluator logins when `EVALUATOR_PASSWORD` is set. Because the evaluator admin's password is public, that power is kept harmless: it can steer the demo but not see or change accounts, is limited to 60 commands a minute, and cannot stop play for more than 2 minutes at a time.

## Predictions

```mermaid
flowchart LR
  F[Fan picks 0-5, 6-10 or 11+] --> S["Shared lock on the match row"]
  S --> Q{Over begun?}
  Q -- yes --> X[409 PREDICTION_LOCKED]
  Q -- no --> I{Already predicted?}
  I -- "yes: unique constraint" --> Y[409 DUPLICATE_PREDICTION]
  I -- no --> P[(pending)]
  B[Last ball of the over] --> Z["Same transaction as the ball: 10, 3 or 0 points"]
  P --> Z --> W[over_complete event]
  W --> G[Clients refetch the leaderboard]
```

Submitting takes a shared lock on the same match row, so a prediction is either committed before the over's first ball or rejected. Uniqueness is a database constraint on user, match, cycle, innings and over. Settlement only touches `pending` rows, so repeating it changes nothing. An over cut short is settled on its actual runs; overs never bowled become `void`. The leaderboard is summed from settled predictions of the match when it is asked for, so it cannot drift from them.

## Fan chat and moderation

```mermaid
flowchart LR
  M[Message] --> R{"5 in 10 s used?"}
  R -- yes --> E1[429]
  R -- no --> A{Always-blocked rules}
  A -- hit --> E2[422]
  A -- clear --> L{Model available?}
  L -- yes --> J{Model verdict}
  L -- "no, or it fails" --> S{Stricter rules}
  J -- block --> E2
  S -- hit --> E2
  J -- allow --> D[(Stored)]
  S -- clear --> D
  D --> F[Sent to every fan]
```

Rejected messages are never stored or sent, and they count towards the limit. Nothing is approved unchecked. The rules undo common disguises first, such as `s.p.a.c.e.d` letters and digits for letters.

## Matches

`demo` is a permanent address: whichever match is being played now. Each match played there also has its own identity, `demo-1`, `demo-2` and so on, stored in `MatchInstance` with its first and last ball, result and final state.

- Balls, innings, over results, predictions, chat messages, commentary and summaries all carry the match number (`cycle`), and every read is filtered by it. A new match therefore starts with an empty chat and table, and nothing has to be deleted.
- Sequence numbers belong to the `demo` stream and keep rising across matches. Each match owns its own unbroken range. Restarting at 1 would make `since` ambiguous for a fan who reconnects after a match change; this way they receive the end of one match and the start of the next.
- A new match begins after a result, or when an admin chooses "New match", which records the current one as abandoned. Stopping, starting and restarting the server continue the same match.
- The app sends chat messages and predictions to the exact match on screen (`demo-13`). If it has just ended they are refused with `MATCH_OVER`, never moved into the next match. A message in moderation while the match changes stays with the match it was written in.
- Matches played before this record existed are rebuilt from their balls at startup.

## AI

```mermaid
flowchart TB
  subgraph Commentary
    B[Stored ball] --> Q[Queue] --> M1[Model] --> C1{Matches the ball? No unknown figure, shot or fielder?}
    C1 -- yes --> AIL[AI line, badged AI]
    C1 -- "no, or no answer in 4 s" --> T[Template line, no badge]
  end
  subgraph Ask the Match
    Qn[Question] --> FS["Fact sheet from the scorecard and balls"]
    FS --> EX{Exact answer worked out in code?}
    EX -- yes --> M2["Model may reword it only"]
    EX -- no --> M3[Model answers from the sheet]
    M2 & M3 --> C2{Same names and figures as the data?}
    C2 -- yes --> A1[Answer]
    C2 -- "no, or model unavailable" --> A2["Exact answer, a lookup, or 'can't be determined'"]
  end
```

| Use | With a provider | Without one, or on failure |
|---|---|---|
| Commentary | One call every 5 s, normally for two balls, with calls allowed to overlap. Lines that contradict the ball or contain unknown figures are refused and get one more try | Templates built from the ball record |
| Moderation | Rules first, then the model | Rules first, then a stricter set |
| Ask the Match | Rankings, overs, wickets, partnerships, ducks and who is yet to bat are worked out from the scorecard, and the model may only reword them. For the rest it receives a fact sheet, not database access, and answers with unknown figures are discarded | The same exact answers, and lookups for questions they fully understand |
| Innings summary | Overview and three highlights, with the same figure check | Built from the scorecard |

The figure check catches invented numbers, not every possible false statement. Commentary that mentions a shot, field position or milestone is also replaced, because none of those are recorded.

**The fact sheet** (`modules/ai/facts.ts`) holds, for each innings: score, extras, every batter who has batted, the current pair, players yet to bat in order, all partnerships, bowlers used and unused, overs and wickets. It also has the chase, the previous over, the last ball, and the line-up of a side that has not started. Partnerships are derived from the batting order and fall of wickets, and a test compares them with a ball-by-ball count over 60 simulated matches.

**Asking the right question.** A keyword lookup once answered "fifth top scorer" with the top scorer. Now a rank that does not exist is reported as such ("Only 4 batters have batted so far"). If the model says the data cannot answer, that is final. A lookup refuses any question containing a word it cannot act on, including negatives such as "not" and "yet". None of this is a list of stored questions and answers: patterns pick out what is being asked, and the answer is calculated.

**Commentary timing.** Each ball has its own entry and its own deadline, so a stuck call holds up nothing else. If AI has not answered within 4 s, the ball gets a template line without the AI badge; if the AI line then arrives, it replaces the template in the database and on every screen. A template never replaces an AI line. Shutting down gives any remaining balls a template line.

**Commentary variety.** Each ball is sent with a style, the batter's and bowler's figures, the over so far and the chase, along with the last eight AI lines, which the model must not echo.

**Staying inside a free tier.** Google allows each main model 15 requests a minute and 500 a day (seen in its own refusals on 26 December 2026).

- *Per minute:* the server counts 14 for each model, and background work may use at most 70% of that, so commentary cannot crowd out moderation and questions.
- *Per hour:* commentary has an allowance of 200 calls that refills evenly and can be saved up for an hour. With plenty left, calls go out every 5 s. As it runs low they spread out, to one every 18 s, and each covers more balls. A new visitor therefore finds AI commentary at any hour, instead of a day's quota spent in one.
- *Nobody looking:* no commentary calls are made when nobody is connected, or when every fan's page is in a hidden tab.
- *Several models:* each has its own quota. When the main two are spent the next takes over, and a small one is kept for questions and moderation.
- *Failures:* if a model fails, or is slow, another is asked and the first good answer wins. A model that refuses is rested for as long as it asks, up to 10 minutes at a time.

## Web app

`src/lib/live.ts` holds one shared connection per match and is the only source of score, balls and chat. TanStack Query handles predictions, the leaderboard and the match list. Scores are never advanced by browser timers.

## Security

bcrypt hashes; HS256 tokens valid for 7 days; roles read from the database on each request; all input validated with Zod; security headers and a CORS allow-list; login, chat and question limits; errors that never include provider or database details.

## Data model

```mermaid
erDiagram
  User ||--o{ Prediction : makes
  User ||--o{ ChatMessage : writes
  Match ||--o{ MatchInstance : "plays (demo-1, demo-2)"
  Match ||--o{ Ball : has
  Match ||--o{ InningsState : has
  Match ||--o{ OverResult : has
  Match ||--o{ Prediction : receives
  Match ||--o{ ChatMessage : receives
  Match ||--o{ InningsSummary : has
  Ball ||--o| Commentary : "described by"
  User { string id PK
    string email UK
    string passwordHash
    enum role "fan, admin" }
  Match { string id PK "demo"
    int cycle "number of the current match"
    int lastSeq "sequence counter"
    json state "scorecard"
    datetime nextBallAt
    string simulatorOwner "lease holder" }
  MatchInstance { string id PK "demo-12"
    int number
    int startSeq
    int endSeq
    string result
    json state "final scorecard" }
  Ball { int seq
    int cycle
    int innings
    int overNumber
    string batter
    string bowler
    int totalRuns
    boolean isLegal
    boolean isWicket }
  Commentary { int ballSeq
    string text
    enum status "generated, fallback" }
  Prediction { int cycle
    int innings
    int overNumber
    string bucket
    enum status "pending, settled, void"
    int pointsAwarded }
  ChatMessage { int cycle
    string text
    string moderationStatus "ai, rules" }
  OverResult { int cycle
    int innings
    int overNumber
    int runs
    string bucket }
  InningsState { int cycle
    int innings
    int runs
    int wickets
    int legalBalls }
  InningsSummary { int cycle
    int innings
    string overview
    json highlights }
```

| Constraint | What it guarantees |
|---|---|
| `Ball (matchId, seq)` unique | No repeated sequence number |
| `Prediction (userId, matchId, cycle, innings, overNumber)` unique | One prediction per fan per over, even for simultaneous requests |
| `Commentary (matchId, ballSeq)` unique | One line per ball |
| `OverResult (matchId, cycle, innings, overNumber)` unique | An over is settled once |
| `User.email` unique | One account per address |

`cycle` separates one match from the next under the same `demo` address. `Match.state` is stored for speed, but folding the balls of the match through the engine gives the same result, and a test checks that.

## Technology choices and trade-offs

| Choice | Why | What it costs |
|---|---|---|
| Native `ws`, not Socket.IO | The contract asks for a plain WebSocket at `/ws`; replay needs our own sequence logic anyway | Reconnecting is our own code |
| PostgreSQL row lock as the sequencer | Order, prediction cut-off and settlement all rest on one lock, with nothing else to keep in step | One writer per match. Ample for cricket, not for thousands of balls a second |
| Our app gets scorecard changes with each ball, not a sum to work out | It cannot drift from the server, and messages stay small | The server and the app share a small diff format, tested over whole matches |
| One process for API, hub and simulator | Free hosting allows one instance | A restart interrupts everyone for seconds. Replay makes that lossless |
| Pure scoring engine shared by server and web | Rules can be tested over hundreds of matches in seconds | A build step for the shared package |
| Exact answers in code, wording by the model | A figure can never be invented, and answers survive an AI outage | Every new kind of exact question needs code; others depend on the model |
| Template commentary after 4 s | Every ball has a line, even with no AI | Some lines are plainer |
| Bearer token in `localStorage` | Web and API are on different sites | Exposed if a cross-site scripting flaw existed |

## What breaks first at 100,000 fans

**The single process sending the balls.** At 100,000 fans, each ball is 100,000 sends every 2.5 seconds: about 35 MB/s. That is far beyond one Node process. The figures are calculated from measured message sizes; the largest test so far used 50 clients.

What fails next, in order:

1. **Everyone returning at once.** After a restart or a network blip, each client asks the database for its missed balls, then chat and summaries.
2. **Everyone refetching after each over.** `over_complete` makes signed-in fans reload their predictions and the leaderboard, which is summed on request.
3. **Chat.** Each message goes to every fan, and each needs a moderation call.

What would change:

| Problem | Change |
|---|---|
| Fan-out | Many hub instances behind a load balancer, fed by Redis Pub/Sub, which the code already supports. Messages are already small and encoded once |
| Reconnect storm | Keep recent balls in memory or Redis, so replay rarely reaches the database. Spread reconnects out, as clients already do with random delays |
| Snapshots and history | Serve finished balls and scorecards from a CDN: they never change |
| Leaderboard | A Redis sorted set updated at settlement, pushed as a top 50 |
| Chat | Split fans into rooms, and moderate in batches on separate workers |
| Simulator | Its own process. Balls stay cheap: there is one writer whatever the audience |
