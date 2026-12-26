# Architecture

```
Browser (Next.js)
  |  REST: snapshot, history, actions        WebSocket: live events
  v                                          ^
Express API ------------------------------- WebSocket hub <--- event bus <--> Redis (optional)
  |                                                              ^
  |   simulator tick / admin                                     | after commit
  +------------------> ball service --- one transaction ---> PostgreSQL
                            '--> commentary queue, innings summaries --> LLM (optional)
```

## One ball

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
- When a match ends, the next ball starts a new match (see [Matches](#matches)). An admin stop lasts until an admin start or a server restart, and continues the same match.

## Replay without loss

`apps/api/src/modules/websocket/hub.ts`

1. Register the client; its live events go to a buffer.
2. Send stored balls after `since`.
3. Drain the buffer, skipping balls already sent but passing on their score, which may be newer than the one read in step 2. This step is synchronous, so nothing can slip in.
4. Go live. If a ball ever arrives out of step, the client returns to step 2.

Every connection tracks its last sequence. The browser also tracks its own, and reconnects from it.

**Losing the network.** A dead network can leave a socket looking open, so the browser does not wait for a close event. It reacts to the system's offline signal at once, and otherwise pings every 5 s and gives up after 4 s of silence. The score stays on screen under "Connection lost — reconnecting", retries back off from 0.5 s to 8 s, and regaining the network or returning to the tab retries immediately. The Live badge returns only after the replay is complete.

When Redis is absent, or its events are lost, each instance checks the database for balls it has not announced.

## Predictions

Submitting takes a shared lock on the same match row, so a prediction is either committed before the over's first ball or rejected. Uniqueness is a database constraint on user, match, cycle, innings and over. Settlement only touches `pending` rows, so repeating it changes nothing. An over cut short is settled on its actual runs; overs never bowled become `void`.

## Matches

`demo` is a permanent address: whichever match is being played now. Each match played there also has its own identity, `demo-1`, `demo-2` and so on, stored in `MatchInstance` with its first and last ball, result and final state.

- Balls, innings, over results, predictions, chat messages, commentary and summaries all carry the match number (`cycle`), and every read is filtered by it. A new match therefore starts with an empty chat and table, and nothing has to be deleted.
- Sequence numbers belong to the `demo` stream and keep rising across matches. Each match owns its own unbroken range. Restarting at 1 would make `since` ambiguous for a fan who reconnects after a match change; this way they receive the end of one match and the start of the next.
- A new match begins after a result, or when an admin chooses "New match", which records the current one as abandoned. Stopping, starting and restarting the server continue the same match.
- The app sends chat messages and predictions to the exact match on screen (`demo-13`). If it has just ended they are refused with `MATCH_OVER`, never moved into the next match. A message in moderation while the match changes stays with the match it was written in.
- Matches played before this record existed are rebuilt from their balls at startup.

## AI

| Use | With a provider | Without one, or on failure |
|---|---|---|
| Commentary | One call every 5 s, normally for two balls, with calls allowed to overlap. Lines that contradict the ball or contain unknown figures are refused and get one more try | Templates built from the ball record |
| Moderation | Rules first, then the model | Rules first, then a stricter set |
| Ask the Match | Rankings, single overs and single wickets are worked out from the scorecard, and the model may only reword them. For the rest it receives a fact sheet, not database access, and answers with unknown figures are discarded | The same exact answers, and lookups for questions they fully understand |
| Innings summary | Overview and three highlights, with the same figure check | Built from the scorecard |

The figure check catches invented numbers, not every possible false statement. Commentary that mentions a shot, field position or milestone is also replaced, because none of those are recorded.

**Asking the right question.** A keyword lookup once answered "fifth top scorer" with the top scorer. Now a rank that does not exist is reported as such ("Only 4 batters have batted so far"). If the model says the data cannot answer, that is final. A lookup refuses any question containing a word it cannot act on.

**Commentary timing.** Each ball has its own entry and its own deadline, so a stuck call holds up nothing else. If AI has not answered within 4 s, the ball gets a template line marked Auto; if the AI line then arrives, it replaces the template in the database and on every screen. A template never replaces an AI line. Shutting down gives any remaining balls a template line.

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
