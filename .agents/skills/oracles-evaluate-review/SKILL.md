---
name: oracles-evaluate-review
description: Evaluate a review of oracle work done with @tanstack/oracles. Keep a lossless ledger of every finding, and check each claim against the code. Extend the oracle so it shows each confirmed bug on unchanged production, then fix production and close the bug class. Use when review findings arrive for a branch that touches an oracle or owned code.
---

Read the `package.json` in the folder of the files you are working on, or in
your current folder when there are none yet. If its dependencies don't include
`@tanstack/oracles`, read the one a folder up, and so on to the repo root. Open
each file; don't search for the package name. In the first folder that lists
it, read
`node_modules/@tanstack/oracles/skills/oracles-evaluate-review/SKILL.md` in full,
and follow it.
Work in the repo, in a worktree under `.claude/worktrees/`, not a scratch
folder; repo rules for oracles: `docs/standards/oracles.md`.
If no `package.json` lists the package, or the file is missing, say so and
stop.
