---
status: accepted
---

# A Scan asks small questions, checks problems early and groups small places

Decided 2026-12-27. The First look was built, measured and removed the same day.

A Runner Scan maps the whole Repo, then gives each hunter up to 15 Coverage units, then checks every problem. In one measured Scan of about 15 minutes, no Agent reported any step for 533 seconds of the hunt, and the first Finding could not show before minute 14. We decided to give a hunter whole places with all their attack classes and their code already in the prompt, and to check each problem as soon as it is found. Terms: `apps/elise-engine-api/GLOSSARY.md` (Coverage unit, Independent check, Live finding).

We also built a First look: the Runner picked the riskiest places and asked about them while `recon` still mapped the Repo. The benchmark showed it costs much, saves no hunter work and delays the hunt. A 14-unit app took 278 s and $2.88 with it, against 258 s and $1.15 without this work. The owner removed it. What stays: places that are small go to one hunter together, so a Scan asks fewer questions.

This changes how ADR 0006 groups units and how ADR 0028 orders the Phases. It doesn't change what must be covered or checked.

## Considered options

- **Finish the whole Scan 100 times faster:** rejected. A Scan of that length writes about 149,000 tokens, so it would need over 100 Agents at once or far less checking.
- **Show problems before the Independent check:** rejected. It is faster, but people would see false alarms, and ADR 0013 lets only checked Findings leave the Runner early.
- **Return the old Report for the same commit:** rejected again, as in ADR 0040. A missed problem would stay missed.
- **A First look at the riskiest places while `recon` runs:** built, measured and removed (see above).
- **One hunter for each place, however small:** replaced. Many small places meant many hunters that each read little, so a hunter now gets whole places up to 15 units.
- **One question for each Coverage unit:** rejected. Several units share the same code, so it would be read, and paid for, more than once.

## Consequences

- `hunt` and `check` can overlap in time, and a hunter's early checks run while other hunters still work. A Phase says what an Agent run does, no longer when it runs.
- A Finding shown early can be folded into another at the end, when close problems are merged.
- A hunter gets whole places in one group while the group has at most 15 units and its code still fits the hunter's prompt. A place is split only when it alone has more than 15 units. A group whose code would not fit the prompt becomes one group for each place again.
- A diff Scan and a Fix check keep their own way of working.
