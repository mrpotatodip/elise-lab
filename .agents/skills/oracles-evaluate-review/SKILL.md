---
name: oracles-evaluate-review
description: Evaluate a review of oracle work done with @tanstack/oracles. Keep a lossless ledger of every finding, and check each claim against the code. Extend the oracle so it shows each confirmed bug on unchanged production, then fix production and close the bug class. Use when review findings arrive for a branch that touches an oracle or owned code.
---

Find the nearest `package.json`, at or above the files you are working on,
whose dependencies include `@tanstack/oracles`. In that folder, read
`node_modules/@tanstack/oracles/skills/oracles-evaluate-review/SKILL.md` in full,
and follow it.
Work in the repo, in a worktree under `.claude/worktrees/`, not a scratch
folder; repo rules for oracles: `docs/standards/oracles.md`.
If no `package.json` lists the package, or the file is missing, say so and
stop.
