---
status: accepted, not built
---

# One Scan setting: standard work, high effort, the person's own model

Two Scans of one commit could differ in Profile, effort and model, so nobody could tell whether a different answer came from the code or from the settings. We decided that every new Scan does the `standard` work at `high` effort, and that `quick` and `deep` are removed, not hidden. The model is the one the person already uses in Claude Code, unless they name another. Terms: `apps/elise-engine-api/GLOSSARY.md` (Profile, Effort, Profile check, Verdict weight).

A request that names `quick` or `deep` is refused, also from an older CLI. Old Scans keep their Findings, their Profile as a read-only label and the Verdict weight they earned, so no commit's Verdict changes on release day. A failed or stopped `quick` or `deep` Scan can't be resumed, because its work would have to finish under a Profile that no longer exists.

A new Scan either met the standard work or it didn't. One that didn't is `unmet`: its Findings stay open and it weighs 0. Before, it could count as a smaller Profile at full weight.

Every model weighs the same and has the same $24 cap, and the Scan shows its model. One model runs the whole Scan, also after a resume. The Runner reads only the model from the person's settings, and the scanned repo's settings can never choose it. A model that can't run at `high` effort is refused before the Scan starts.

## Considered options

- Keep `quick` as a cheap first look: rejected, it can pass a commit on less work, and its results can't be compared with a `standard` Scan.
- Relabel old `quick` Scans as `standard`: rejected, it would claim work they didn't do.
- Fix one model for everyone: rejected, the Scan runs on the person's own Claude. The price is that results can differ between models, so the benchmark names one model.

## Consequences

- The cheapest Scan now costs more. `quick` at `high` averaged $2.93 and `standard` at `high` $6.02, the second over three Scans only.
- This replaces the parts of ADR 0006 about three Profiles and their caps, and changes ADR 0003 (weights) and ADR 0016 (resume).
