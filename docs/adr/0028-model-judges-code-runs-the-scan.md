---
status: accepted
---

# The model judges code, the Runner does the rest

Note, 2026-12, decided and not built yet: ADR 0040 moves one judgment to the Runner. The Agent returns quoted facts, and the Runner sets the Finding's status from a fixed table.

A Runner Scan used one Agent to manage others in `hunt` and `check`, and another to write the Report. In one measured Scan, about 60% of the time went to copying, sorting and waiting. When such a manager stopped, finished work could be lost. So the Runner starts each Agent run itself, saves each answer as it arrives, and writes the Report from the saved records. Terms: `apps/elise-engine-api/GLOSSARY.md` (Agent run, Phase, Pool, Profile check). It changes parts of ADR 0006 for Runner Scans. Cloud code is unchanged.

## The rules

- **Quality wins, then reliability, then cost, then speed.**
- **The Agent maps the code, hunts, looks for missed areas, tries to disprove findings and rates them.** The Runner builds prompts, starts runs, checks answers, merges records and writes files. The Skill stays the source for how to judge security.
- **The four Phase names stay.** A Phase is a part of the Scan and may have any number of Agent runs. `report` has none.
- **An Agent run may read and search inside the work folder, and nothing else.** It returns its answer and the Runner saves it. A Claude Code too old to hold these limits stops the Scan before it starts.
- **A bad answer gets one retry.** If items are still bad, the good ones are kept and the refused ones are recorded as not covered; an answer that cannot be read at all loses its whole area. The Scan goes on. It succeeds and keeps its findings, but does not meet its Profile. A Claude outage does not use this retry; three in a row end the Scan so it can be resumed. A refused login or account, and crashes in more than one job with no answer between, end it the same way.
- **The Pool is shared with reservations.** Money is set aside before a run starts and the rest is returned after. A run that waits for nothing and has nothing running beside it gets what is free, but for $0.50 kept for a retry. A run that never says what it cost keeps its money held, also after a resume. `hunt` cannot use the last 30%, which is kept for `check`. That number is provisional.
- **A finding proven only by reading the code may stay `confirmed`, and the Report says so.** The Agent cannot run code on a Runner.
- **The same problem is checked once.** Code merges candidates under one ID, or with the same proposed verdict on the same files and lines in the same order; two different problems on exactly the same lines would be merged, and the one checker is given every record. One small Agent run reads the code and decides every other overlap, and keeps both when unsure. That run never folds a new candidate into a problem the person has decided on, so a wrong "same" cannot hide a new problem behind an old decision. Each decision, what it compared and its reason are saved in `run-metadata.json`.
- **The route list is a floor.** Every route code finds must be in the Agent's map or have a reason. Code adds one the Agent forgot.

## What each Agent run spent

The Runner sends it in one optional result field, `usage`: a list of Phases, each with its Agent runs. A Phase with many runs sends many entries, so a new flow needs no new field. The engine sums them for each Phase and reads the log only when the field is absent. A Scan stopped from Elise sends the field alone, and the engine writes only the spend columns (ADR 0021). A run that was killed before it printed a result reports no cost.

When the engine keeps only the spend of a report, because the Scan had been stopped, it answers `spendOnly: true`. The Runner then keeps the work folder, since nothing else of that report was saved.

**Deploy order: the engine first, then the Runner release.** `usage` and `spendOnly` are optional (`docs/standards/contracts.md` section 5), and an older Runner ignores `spendOnly`. An older engine drops `usage` from a result and refuses the report of a stopped Scan, so that spend would be lost. No database migration.

## Considered options

- **Tell the managing Agent to do better.** Rejected: the app has had to fix its bookkeeping before (ADR 0022), and a prompt cannot save work after that Agent stops.
- **Write the Report on the server.** Rejected: the Runner already has the records and can write a full Report for a Partial Scan too. The price is that a fix needs a Runner release.
- **Use a cheaper model for some runs.** Left for later, so one thing changes at a time.

## How it became the default

The plan was to keep it behind a setting until it passed a test on two repos, three Scans each, before and after. The owner decided on 2026-12-03 to make it the only flow in Runner 0.13.0 without that test, with no setting to turn it off. So its quality, cost and time against the old flow are measured only on one small test repo. The old flow's code stays in the Runner, reachable only in a debug build for its tests, until it is removed (#666). A Scan saved by the old flow is not resumed.

Skipping unchanged code in a repeat Scan is not part of this. #469 decides it.
