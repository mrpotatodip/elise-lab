# Ended Scans are final, and a Scan stalls on a missed heartbeat

When a Scan's status may still change, and how the engine tells a live Scan from a dead one. Terms: `apps/elise-engine-api/GLOSSARY.md` (Ended Scan, Stalled Scan, Stopped Scan, Repo). It sharpens the "one active scan per Repo" line of `docs/adr/0002-repo-history-and-team-management.md`.

## The rule

**The first end state wins.** `succeeded`, `failed` and `stopped` are all final. Once a Scan reaches one, its status, step and Findings never change again. Only what it spent (tokens, cost, phase usage) may still be written. Every other write to an Ended Scan is a logged no-op, and so are results that arrive late: they are dropped, never recorded.

**A Scan stalls when its heartbeat stops.** While a Scan is queued or running, the engine's Workflow refreshes `scans.updated_at` from its poll step, at most once a minute. A Scan whose `updated_at` is older than the stall window (30 minutes, for every Scan) is a Stalled Scan: it no longer counts as active, and the next request for its Repo ends it as failed. The window must be longer than the longest Workflow step that does not poll (`prepare`, about 20 minutes with its retry), and a test checks this.

## Why

- **Final end states.** A Scan's Findings feed a Branch and a Verdict. Before this, only `stopped` was final, so a `succeeded` Scan could be turned into `failed` (and lose its Findings) by a step that threw after the success was written. One rule for all three end states closes that, and it is the same reason a Resumed Scan is a new row, not a reopened one (ADR 0016).
- **Late results are dropped.** Taking them would reopen an Ended Scan. With the heartbeat, a Scan is only ended as stalled when its Workflow has been silent for the whole window, so this is rare.
- **The Workflow sends the heartbeat, not the Runner.** A Stalled Scan means a dead Workflow. When a Runner dies, the live Workflow ends the Scan itself at its own time limit. So the Runner app does not change.

## Considered options

- **A deadline from `created_at`** (the longest a Scan can take, plus a margin). No extra writes, but a dead Workflow would block its Repo for about two hours, and the margin is only as safe as the arithmetic behind it. The old 130-minute window was this kind of margin, measured from the last status change: polls do not refresh it, so the 720 polls of a Runner Scan (120 minutes of sleep, plus each poll's own time) could pass it and get a live Scan ended.
