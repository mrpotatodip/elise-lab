---
status: accepted, not built
---

# Fixed rules set a Finding's status and decide when two Findings are one

The Agent used to choose `confirmed` or `needs_validation` itself, so the same evidence could get a different status in the next Scan. We decided that the Agent returns facts with quoted source, and the Runner checks the quotes and sets the status from a fixed table. The same facts always give the same status. The Agent's search and its facts can still differ between Scans, so this makes the decision repeatable, not the whole Scan. Terms: `apps/elise-engine-api/GLOSSARY.md`.

**Source is enough.** Proof from the source confirms a Finding, because a Runner can't run the code. Only three blockers allow `needs_validation`: `server_code_absent`, `db_procedure_absent` and `deployment_config`. The Finding names the blocker and what is missing.

**Identity.** Two Findings are one when the class, the file and the function match exactly. Outside a function, the quoted text must match too. Anything less stays separate, and a person may still mark a `duplicate`.

**A decision holds only for the code it was made on.** When the quoted code differs, the Finding is open again and shows the earlier decision. Otherwise a new problem in the same function would be hidden by an old `false_positive`.

**Reuse.** A second Scan of a commit searches again, but keeps a status that was already checked. The commit, the Skill version, the model, the effort, the identity and the quoted code must all be the same. A person can ask for a Scan that reuses nothing.

## Considered options

- Run several checkers and take the majority: rejected, it costs more and only makes a different answer less likely.
- Let a model decide whether two Findings from different Scans are one: rejected, a wrong "same" hides a problem. A Signal may still suggest the pair (ADR 0011).
- Return the old result for the same commit without a search: rejected, a missed problem would stay missed.

## Consequences

- Two separate problems of one class in one function become one Finding with several locations.
- Renaming or moving a function gives its Finding a new identity, and the old one stays listed until a person decides it.
- This changes ADR 0012, which rejected merging by fingerprint, and ADR 0028, which left the rating to the Agent.
