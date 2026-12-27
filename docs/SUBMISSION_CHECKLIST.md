# Submission checklist

Checked 27 December 2026. **PASS** was verified as described. **UNVERIFIED** was not, and says why.

| Item | Status | Evidence |
|---|---|---|
| Public GitHub repository | PASS | GitHub reports visibility `PUBLIC` |
| Created after 21 December, 12 AM | PASS | GitHub reports 25 December 2026, 3:06 PM IST. Not a fork; the first commit is from the same day |
| No secrets in the repository or its history | PASS | Every file version and commit was searched for key formats and for the actual values in the local `.env`. Only local test defaults and the public evaluator password were found. GitHub secret scanning: 0 alerts |
| Live link works in a private window | PASS | Fresh browser session with nothing saved. See [Testing](TESTING.md#live-deployment) |
| Does not depend on the developer's computer | PASS | The page contacted only Vercel and Render |
| Live link stays up until 31 January | UNVERIFIED | None of the free plans expires, but heavy use could exhaust a monthly allowance. See [Deployment](DEPLOYMENT.md#free-tier-limits) |
| README.md complete | PASS | Setup, settings, test logins, feature status, AI usage log. Installing and building from a clean clone worked |
| `.env.example` complete | PASS | Every setting the server reads is listed and marked required or optional |
| Test logins documented | PASS | One fan and one admin in the README. Both exist in the live database with the right roles |
| Test logins work on the live site | PASS | The owner signed in with both on the live site, 27 December 2026. They also pass in automated tests |
| Feature status reflects the code | PASS | Bonus features are listed as not built |
| AI usage log | PASS | [README](../README.md#ai-usage-log): in the app, and in building it |
| ARCHITECTURE.md with diagrams, data model, trade-offs | PASS | [ARCHITECTURE.md](../ARCHITECTURE.md) |
| Required endpoints and WebSocket contract | PASS | Checked live and by automated tests. The brief names no AI tool names |
| Balls to 50 fans within 1 second on the live link | PASS | Longest 232 ms, nothing missing, in a 45-second sample |
| Automated tests documented | PASS | 24 + 96 + 29 tests pass on GitHub Actions. See [Testing](TESTING.md) |
| Three-line description | PASS | 560 of 600 characters. See [Submission description](SUBMISSION_DESCRIPTION.md) |

The form's statement "I built this myself and understand every line" is for the submitter alone to make.
