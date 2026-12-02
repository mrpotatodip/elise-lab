# Ended Scans are final, and a Scan stalls on a missed heartbeat

When a Scan's status may still change, and how the engine tells a live Scan from a dead one. Terms: `apps/elise-engine-api/GLOSSARY.md` (Ended Scan, Stalled Scan, Stopped Scan, Repo). It sharpens the "one active scan per Repo" line of `docs/adr/0002-repo-history-and-team-management.md`.

## The rule

**The first end state wins.** `succeeded`, `failed` and `stopped` are all final. Once a Scan reaches one, its status, step and Findings never change again. Only what it spent (tokens, cost, phase usage) may still be written. Every other write to an Ended Scan is a logged no-op, and so are results that arrive late: they are dropped, never recorded.

**A Scan stalls when its heartbeat stops.** While a Scan is queued or running, the engine's Workflow refreshes `scans.updated_at` from its poll step, at most once a minute. A Scan whose `updated_at` is older than the stall window (30 minutes, for every Scan) is a Stalled Scan: it no longer counts as active, and the next request for its Repo ends it as failed. The window must be longer than the longest Workflow step that does not poll (`prepare`, about 20 minutes with its retry), and a test checks this.

**The heartbeat goes with every sixth poll.** A poll comes every 10 seconds, so that is at most once a minute. The poll's number decides it, never the clock, so a replay sends it on the same polls.

**Every Workflow step ends inside the stall window.** A step that does not poll sends no heartbeat, so its worst run (every attempt to its timeout, plus the waits between them) must fit the window. So each step takes its retries and timeout from `SCAN_WORKFLOW_STEPS`: on the Workflow's default of five retries with a 10-minute timeout, one step could run an hour. A poll that sends the heartbeat and then runs to its worst, followed by every poll up to the next heartbeat at its worst, must fit the window too. `scan-workflow-limits.test.ts` checks both.

**A new Scan closes a Stalled Scan of its Repo first.** In the same transaction, before the insert, it gives back the Stalled Scan's credit hold with no charge, cancels its Runner job so a late report from the Runner is refused, drops its Findings and marks it failed. The unique index on live Scans per Repo then refuses a second live Scan.

**Results are written under the Repo lock, then the Scan lock.** The report files are read and sealed first, with no lock held. Then one transaction locks the Repo row, then the Scan row, asks again whether the Scan may still take results, resolves its Branch and writes. A new Scan locks the Repo row first too, so the two cannot deadlock. And neither a Stop nor a new Scan that closes it as stalled can end the Scan between the check and the write.

## A Runner's job

**A Scan's job is queued by one `INSERT ... SELECT`.** The select finds the Scan only when it is not stopped, so a Stop that lands first leaves no job. The Scan ID is the job's key and a conflict does nothing, so a retried launch never makes a second job.

**A claim is one `UPDATE`.** It takes the Runner's oldest queued job and checks the state again in the update, so a job is never claimed twice. The pick locks its row with `SKIP LOCKED`, so two claims at once take two jobs and not one job and nothing. The pick is compared with `=`, not `IN`: Postgres may read an `IN` subquery again for every row, and one claim would take every queued job. A job whose Scan is stopped is not picked.

**A job that cannot be used is failed at the claim.** Text that cannot be opened, options that no longer parse and a zip that was removed each fail the job with a reason, and the claim goes on to the next job. Otherwise the Runner would meet the same row on every poll.

**A report counts only while its Runner holds the claim.** The job must be `claimed` by that Runner. A job that was cancelled (its Scan ended first) or never claimed refuses the report.

**Removing a Runner stops its Scan in one statement.** One chain of CTEs revokes the Runner, cancels its claimed job, stops the live Scan of that job and drops its Findings. A Scan never stays running after its Runner is gone.

## Why

- **Final end states.** A Scan's Findings feed a Branch and a Verdict. Before this, only `stopped` was final, so a `succeeded` Scan could be turned into `failed` (and lose its Findings) by a step that threw after the success was written. One rule for all three end states closes that, and it is the same reason a Resumed Scan is a new row, not a reopened one (ADR 0016).
- **Late results are dropped.** Taking them would reopen an Ended Scan. With the heartbeat, a Scan is only ended as stalled when its Workflow has been silent for the whole window, so this is rare.
- **The Workflow sends the heartbeat, not the Runner.** A Stalled Scan means a dead Workflow. When a Runner dies, the live Workflow ends the Scan itself at its own time limit. So the Runner app does not change.

## Considered options

- **A deadline from `created_at`** (the longest a Scan can take, plus a margin). No extra writes, but a dead Workflow would block its Repo for about two hours, and the margin is only as safe as the arithmetic behind it. The old 130-minute window was this kind of margin, measured from the last status change: polls do not refresh it, so the 720 polls of a Runner Scan (120 minutes of sleep, plus each poll's own time) could pass it and get a live Scan ended.
