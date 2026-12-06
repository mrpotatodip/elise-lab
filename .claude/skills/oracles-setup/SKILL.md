---
name: oracles-setup
description: Finish setting up a repository for oracles with @tanstack/oracles. Install the latest releases, add the lint preset and the Vitest config, write the agent instructions, make the oracle skills findable by coding agents, and run the oracle through the gap check. Use when the developer wants to keep the work of a first session (a commit, or a pull request), when a repository adopts @tanstack/oracles, or when it upgrades the installed release. Its install and file-placement sections also cover the minimal setup that a first session needs.
---

Read the `package.json` in the folder of the files you are working on, or in
your current folder when there are none yet. If its dependencies don't include
`@tanstack/oracles`, read the one a folder up, and so on to the repo root. Open
each file; don't search for the package name. In the first folder that lists
it, read
`node_modules/@tanstack/oracles/skills/oracles-setup/SKILL.md` in full,
and follow it.
Work in the repo, in a worktree under `.claude/worktrees/`, not a scratch
folder; repo rules for oracles: `docs/standards/oracles.md`.
If no `package.json` lists the package, or the file is missing, say so and
stop.
