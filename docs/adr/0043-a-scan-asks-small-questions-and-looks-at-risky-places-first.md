---
status: accepted
---

# A Scan asks small questions and looks at risky places first

Decided 2026-12-27, not built yet.

A Runner Scan maps the whole Repo, then gives each hunter up to 15 Coverage units, then checks every problem. In one measured Scan of about 15 minutes, no Agent reported any step for 533 seconds of the hunt, and the first Finding could not show before minute 14. We decided to give each hunter one place with all its attack classes and its code already in the prompt, to ask about the riskiest places while `recon` still runs (the First look), and to check each problem as soon as it is found. Terms: `apps/elise-engine-api/GLOSSARY.md` (First look, Coverage unit, Independent check, Live finding).

This changes how ADR 0006 groups units and how ADR 0028 orders the Phases. It doesn't change what must be covered or checked.

## Considered options

- **Finish the whole Scan 100 times faster:** rejected. A Scan of that length writes about 149,000 tokens, so it would need over 100 Agents at once or far less checking.
- **Show problems before the Independent check:** rejected. It is faster, but people would see false alarms, and ADR 0013 lets only checked Findings leave the Runner early.
- **Return the old Report for the same commit:** rejected again, as in ADR 0040. A missed problem would stay missed.
- **Lower the effort in the First look:** rejected. ADR 0039 keeps one effort so Scans can be compared.
- **One question for each Coverage unit:** rejected. Several units share the same code, so it would be read, and paid for, more than once.

## Consequences

- `recon`, `hunt` and `check` can overlap in time. A Phase says what an Agent run does, no longer when it runs.
- A Finding shown early can be folded into another at the end, when close problems are merged.
- A Repo with no known route and no marked line gets no First look.
- A diff Scan and a Fix check keep their own way of working.
