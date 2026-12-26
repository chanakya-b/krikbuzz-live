# API

Base path `/api`. JSON in and out. Protected endpoints need `Authorization: Bearer <token>`.

Errors always look like this, with `fields` present for validation errors:

```json
{ "error": { "code": "PREDICTION_LOCKED", "message": "Over 5 has already begun, so predictions are locked." } }
```

The endpoints named in the assignment are marked **R**. Their paths, fields and codes are exactly as specified. The others were added for the web app.

| Method and path | Access | Success | Notable errors |
|---|---|---|---|
| `GET /health` **R** | Public | `200 {"status":"ok"}` | |
| `POST /auth/signup` **R** | Public | `201 {token, user}` | 400, 409 `EMAIL_TAKEN` |
| `POST /auth/login` **R** | Public | `200 {token, user}` | 401, 429 after 10 a minute |
| `GET /auth/me` | User | `200 {user}` | 401 |
| `GET /matches` **R** | Public | `200 {matches}` | |
| `GET /matches/:id` | Public | `200 {match}` | 404 |
| `GET /matches/:id/history` | Public | `200 {matches}`, newest first | 404 |
| `GET /matches/:id/balls?since=` **R** | Public | `200 {balls}` | 400, 404 |
| `POST /matches/:id/predictions` **R** | User | `201 {prediction}` | 400, 409 `PREDICTION_LOCKED`, `DUPLICATE_PREDICTION`, `MATCH_OVER` |
| `GET /matches/:id/predictions/me` | User | `200 {predictions}` | 401 |
| `GET /matches/:id/leaderboard` **R** | Public | `200 {leaderboard}` | 404 |
| `GET /matches/:id/chat` | Public | `200 {messages}`, latest 50 | 404 |
| `POST /matches/:id/chat` **R** | User | `201 {message}` | 400, 409 `MATCH_OVER`, 422 `MESSAGE_REJECTED`, 429 |
| `POST /matches/:id/ask` **R** | Public | `200 {answer, source}` | 400, 429 after 20 a minute |
| `GET /matches/:id/summaries` | Public | `200 {summaries}`, latest 2 | 404 |
| `POST /matches/:id/simulate` **R** | Admin | `200 {action, simulator, seqs, match}` | 401, 403, 409, 429 after 60 a minute |

## Details

**Match ids.** `demo` always means the live match. `match.instanceId` names it exactly, for example `demo-13`, and that id works in every `/matches/:id` route except `simulate`. Finished matches can be read but not changed: chat and predictions return `409 MATCH_OVER`. `GET /matches/:id/history` lists the latest 20 finished matches.

**Balls.** Returns stored balls with `seq` greater than `since`, ascending. Without `since`, returns everything stored. Use `match.cycleStartSeq - 1` to get just the current match.

**Over numbers** run from 1 to 20: over 5 is the fifth over. `ballNumber` is the legal ball being attempted, so a wide repeats it. Scores use completed-over notation: `4.3`, then `5.0`.

**Predictions.** `{"innings": 1, "over": 5, "bucket": "6-10"}`. Buckets: `0-5`, `6-10`, `11+`. Any over that has not begun is allowed. An over begins with its first delivery, legal or not.

**Leaderboard.** Ordered by points, then exact predictions. Fans equal on both share a rank (1, 1, 3).

**Simulate.** The body is optional.

| Field | Values |
|---|---|
| `action` | `ball` (default), `start`, `stop` (resumes by itself after 2 minutes), `reset` (new match) |
| `count` | 1 to 36 balls, default 1 |
| `outcome` | `dot`, `1`, `2`, `3`, `4`, `6`, `wicket`, `wide`, `no_ball`. Random if omitted |

## WebSocket

`/ws?matchId=demo&since=105` (**R**)

`since` is the last sequence you hold. Omit it for live events only; use `0` for everything stored.

| Event | Meaning |
|---|---|
| `hello` | `since`, `lastSeq`. If `lastSeq` is below yours, the server's data was rebuilt: reload |
| `ball` | `seq`, `ball`, and on live balls `score`: team, runs, wickets, overs, run rate and target after it |
| `replay_complete` | History sent; `count`, `lastSeq` |
| `match` | Full match state |
| `commentary` | `ballSeq`, `commentary: {text, source}` where source is `ai` or `fallback`. A second event for the same ball replaces its line |
| `chat` | `message`, with the `cycle` it belongs to |
| `over_complete` | `innings`, `over`, `runs`, `bucket`. Predictions are settled |
| `summary` | Innings overview and three highlights |
| `pong` | Reply to `{"type":"ping"}` |

```json
{ "type": "ball", "seq": 106, "matchId": "demo", "ball": { "innings": 1, "overNumber": 5, "ballNumber": 3, "batter": "...", "bowler": "...", "batterRuns": 4, "totalRuns": 4, "isWicket": false }, "score": { "battingTeam": "...", "runs": 41, "wickets": 2, "overs": "4.3", "runRate": 9.11, "target": null, "requiredRunRate": null } }
```

**Following the whole scorecard.** Connect with `delta=1` and live balls carry `delta` instead of `score`: the fields of `match` that changed, nested the same way, with array positions as keys. Merge it into the last `match` you hold. When changes cannot describe it, such as the first ball of a match, the ball carries the full `match`, which replaces yours.

The client may send `{"type":"away"}` when its page is hidden and `{"type":"back"}` when it returns. This affects only whether AI commentary is written.

The stream is for the live match, so subscribe with `matchId=demo`. It carries on across matches.

Close codes: `4400` invalid parameters, `4404` unknown match, `1012` server restarting (reconnect).
