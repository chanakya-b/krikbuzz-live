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

- One timer per process, aimed at fixed points in time so database latency does not add up. Default interval 2.5 s, maximum 3 s, no breaks between overs, innings or matches.
- The match row holds a 6-second lease. Only the lease holder bowls, so overlapping deployments cannot run two simulators. A clean shutdown releases the lease; after a crash the next process waits for it to expire.
- State is stored with the match, and randomness is derived from the match seed and ball number, so a restart continues where play stopped.
- When a match ends, the next ball starts a new *cycle* (play-through). `seq` never resets. An admin stop lasts until an admin start or a server restart.

## Replay without loss

`apps/api/src/modules/websocket/hub.ts`

1. Register the client; its live events go to a buffer.
2. Send stored balls after `since`.
3. Drain the buffer, skipping balls already sent. This step is synchronous, so nothing can slip in.
4. Go live. If a ball ever arrives out of step, the client returns to step 2.

Every connection tracks its last sequence. The browser also tracks its own, and reconnects from it.

When Redis is absent, or its events are lost, each instance checks the database for balls it has not announced.

## Predictions

Submitting takes a shared lock on the same match row, so a prediction is either committed before the over's first ball or rejected. Uniqueness is a database constraint on user, match, cycle, innings and over. Settlement only touches `pending` rows, so repeating it changes nothing. An over cut short is settled on its actual runs; overs never bowled become `void`.

## AI

| Use | With a provider | Without one, or on failure |
|---|---|---|
| Commentary | Waiting balls are batched into one call. Lines that contradict the ball or contain unknown figures are replaced | Templates built from the ball record |
| Moderation | Rules first, then the model | Rules first, then a stricter set |
| Ask the Match | The model receives a fact sheet, not database access. Answers with figures missing from the sheet are discarded | Recognised questions are answered directly from the same facts |
| Innings summary | Overview and three highlights, with the same figure check | Built from the scorecard |

The figure check catches invented numbers, not every possible false statement. Commentary that mentions a shot, field position or milestone is also replaced, because none of those are recorded.

**Staying inside a free tier.** Gemini allows 15 requests a minute per model. The server keeps its own count, 14 a minute by default: background work may use at most half, so commentary cannot crowd out moderation and questions, or be starved by them. One commentary call covers about four balls and lines arrive roughly 6 seconds after the ball. A busy or rate-limited model is retried once on a second model. After a refusal, calls pause for as long as the provider asks. Commentary calls stop when nobody is connected, and after 400 a day (`AI_DAILY_LIMIT`), which is a little over an hour of watched play.

## Web app

`src/lib/live.ts` holds one shared connection per match and is the only source of score, balls and chat. TanStack Query handles predictions, the leaderboard and the match list. Scores are never advanced by browser timers.

## Security

bcrypt hashes; HS256 tokens valid for 7 days; roles read from the database on each request; all input validated with Zod; security headers and a CORS allow-list; login, chat and question limits; errors that never include provider or database details.
