---
name: oracles-explore
description: 'Explore an area of a codebase with @tanstack/oracles, or the whole repository. Probe the real API to prove each finding, propose a potential oracle and its potential laws, build it, fix confirmed bugs oracle first, and close gaps until bugs or design questions turn up. The first time in a repository, it also onboards the developer: what the session will do, new words explained as they come up, a walk-through, and the choice to finish setting up. Use when someone is trying @tanstack/oracles, asks where an oracle would help, or asks to explore an area ("explore the clearQueue API").'
---

Find the nearest `package.json`, at or above the files you are working on,
whose dependencies include `@tanstack/oracles`. In that folder, read
`node_modules/@tanstack/oracles/skills/oracles-explore/SKILL.md` in full,
and follow it. Work in the repo, in a worktree under `.claude/worktrees/`, not
a scratch folder; repo rules for oracles: `docs/standards/oracles.md`. If no `package.json` lists the package, or the file is
missing, say so and stop.
