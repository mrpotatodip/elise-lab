---
name: land
description: "Land a PR end to end: merge, migrate and deploy, then clean up everything that is safe to remove. Asks once, on the plan."
argument-hint: "[PR numbers; default: the current branch's PR]"
disable-model-invocation: true
---

Land the PRs: **merged**, **live**, **clean**. Run from the main checkout.

The user's yes to the plan in step 1 covers every merge, migration, deploy and removal the plan names. Ask again only for something it does not name: a conflict, a force-push, a failed step, a new thing to delete.

## 1. Plan

Read only. Run `git fetch --prune`, then work out:

- **Merge**: each PR, its merge state, and the order (stacks bottom-up).
- **Review**: a PR that changes `apps/elise-runner-cli` or the `full` Skill needs a `/code-review` (the repo skill) before it merges (`apps/elise-runner-cli/CLAUDE.md`). With none on record, say so in the plan.
- **Hold**: whether a live app is kept off `main`. Read project memory and the open issues it names. A held app runs a deploy-only branch (`root/chore/deploy-*`), recorded in memory with the live commit.
- **Migrate**: migrations in `packages/db-elise` that are not applied to the live database, proven with `pnpm --filter @repo/db-elise db:rehearse`.
- **Deploy**: for each app, what changed since its **live commit**: the git tag `live/engine`, `live/dashboard` or `live/marketing`, which `scripts/deploy-clean.mjs` moves on each deploy. List it with `git log --oneline live/<app>..origin/main -- apps/<app> packages/`, and name every commit that is not part of the PRs being landed (it ships too: ask about it). A missing tag counts as changed; say so. For a contracts change, take the order from `docs/standards/contracts.md` section 5.
- **Clean**: every candidate from step 4, by name.

Show the plan with what will stay undone and why (held app, human ticket, Runner release), then wait for the yes.

Done when every PR, migration, app and cleanup candidate is marked do or skip.

## 2. Merge

A PR already `MERGED` is done: `gh pr view <n> --json state -q .state`.

`main` requires the `check` job and a branch that is up to date with `main` (strict), squash merges only, auto-merge off. Every merge therefore leaves each other open PR behind `main` and its check stale. Read the state first: `gh pr view <n> --json mergeStateStatus,baseRefName -q '"\(.mergeStateStatus) \(.baseRefName)"'`, then branch on it:

- `CLEAN`: `gh pr merge <n> --squash --delete-branch`. Its failure to delete the local branch is expected while a worktree holds it.
- `BEHIND`: `gh pr update-branch <n>`. Stop there if it prints a conflict, and treat the PR as `DIRTY`. Otherwise `sleep 20` (a fresh push has no run yet, and `--watch` attaches to the previous one), `gh pr checks <n> --watch`, then merge as for `CLEAN`.
- `DIRTY`, usually a stacked PR whose base was squash-merged: it still carries the base's old commits. In the PR's worktree run `git fetch`, then `git diff --quiet <old base tip> origin/main`. Exit 0 means `main` holds exactly the base's content: `git merge -s ours origin/main`, check that `git diff origin/main --stat` lists only the PR's own files, `git push`, then watch and merge as for `BEHIND`. Exit 1 means `main` holds more: ask the user first, since this route force-pushes. `git rebase --onto origin/main <old base tip>` (`git log --oneline origin/main..HEAD` shows the commits to keep), resolve conflicts, `pnpm check:apps`, `git push --force-with-lease`, then `sleep 20`, `gh pr checks <n> --watch` and merge.
- `UNKNOWN`: GitHub is still calculating, as right after a base merged and the PR was retargeted to `main`. Wait a few seconds and read it again.

A conflict in `update-branch` or in the rebase is a file to resolve, and the choice of side is the user's: show the file and ask first. Never `--admin`.

Merge a stack bottom-up, one PR at a time: each PR is retargeted to `main` when its base merges, then takes the `DIRTY` row.

Done when every planned PR reads `MERGED`. If a check fails, or a PR is still `OPEN` after the watch, report which check and stop before step 3; a later `/land` run resumes here.

## 3. Migrate and deploy

A dependent migration and deploy (a changed key, a new NOT NULL column): read that section of `docs/ops.md` first. Run `db:migrate` before the engine deploy it serves.

Deploy a committed ref, and name it: the main checkout is often behind and dirty, so the default `HEAD` ships the wrong code.

- Engine, dashboard, marketing: `node scripts/deploy-clean.mjs apps/<app> origin/main`.
- Held app: in a worktree on a new `root/chore/deploy-<app>-<topic>` branch cut from its live commit, cherry-pick the merged squash commits, run `pnpm check:apps`, and deploy that commit. A cherry-pick that drags the held change along stops the deploy of that app.

The engine deploy skips the container image (`--containers-rollout=none`), so it needs no Docker; its failures are in `docs/ops.md`.

The Runner CLI ships by an `elise-runner-v*` tag, which is a public release: report it as pending unless the user named it. When they did, follow `.claude/skills/release-runner/SKILL.md`.

Verify each deploy with `curl -s -o /dev/null -w "%{http_code}"`: `https://api.eliselab.com/me` is 401, `https://app.eliselab.com` and `https://eliselab.com` answer 200 or a redirect.

Done when every planned app passes its check and its `live/<app>` tag names the deployed commit (`git push -f origin live/<app>` when the user wants it shared). Memory records only a held app's deploy-only branch, never a live commit.

## 4. Clean

Take each landed PR through the first three headings, then sweep once.

### Its worktree

A dev server started inside the worktree keeps recreating `node_modules/.vite` there after the removal. Find it first: `lsof -nP -iTCP -sTCP:LISTEN` and `lsof -p <pid> | grep cwd`. A process whose `cwd` is inside the worktree is the user's, so ask before `kill <pid>`.

`git worktree remove .claude/worktrees/<name>`. Git refuses a worktree with uncommitted edits; report them and leave it. The audit evidence under `.review/` goes with the worktree: copy it out first when the user may want it. A PR with no worktree skips this; `gh pr merge --delete-branch` then removed the local branch too.

Done when `git worktree list` no longer shows it and `ls .claude/worktrees/<name>` finds nothing. A folder of only cache files is a leftover: look at it, then `rm -r` it.

### Its local branch

"Leftover edit" comes first when the main checkout holds an edit to a file the PR touched: the pull refuses to overwrite it.

Another session may work in the main checkout. Run `git branch --show-current` and `git status --short` there first, and branch on the answer:

- It prints `main` and the status is clean, or lists only files the PR touched: `git pull --ff-only`.
- It prints another branch: leave that branch checked out. Run `git fetch` only, and report that the local `main` is behind `origin/main`.

Then `git branch -D <branch>`. A squash merge leaves the branch commits outside `main`, so `-d` always refuses; the `MERGED` state is the safety check.

Done when `git branch --list <branch>` prints nothing, and the main checkout is unchanged in branch and edits, except for the pull in the first case.

### Leftover edit

The main checkout may hold the PR's change as an uncommitted edit (a dev server regenerates `routeTree.gen.ts` there). Run `git diff HEAD --stat` and `git status --short` first.

- The edit equals the merged file, and the main checkout is on `main`: `git fetch`, then `git diff origin/main -- <file>` prints nothing. Run `git checkout origin/main -- <file>`, then `git merge --ff-only origin/main`. A running dev server rewrites a restored `routeTree.gen.ts` at once, so a plain restore then pull can fail.
- The edit differs from `main`: list the files and ask the user before `git restore --staged --worktree <file>`.

Done when `git status --short` lists no file the PR touched.

### Sweep

What earlier runs left:

- **Worktrees**: `pnpm worktrees:prune`, then `-- --remove`. It removes only clean ones with a merged PR.
- **Local branches**: delete one whose tip is in `origin/main`, or equals the `headRefOid` of a merged PR. Any other tip may hold unpushed work: list it.
- **Issues**: close the tickets the PRs resolved. A spec stays open while any ticket or human check is open.
- **Memory**: update the spec's entry to its new state, and drop what is no longer true.

Keep: a live deploy-only branch and its worktree; a worktree that is dirty, detached, outside `.claude/worktrees/`, or in use by a running process; untracked files in the main checkout. List them in the report.

Done when every candidate is removed or listed with the reason it stayed.

## Report

Three headings, **Merged**, **Live** (app, commit, check result), **Clean**, then **Left for you**: each thing skipped or kept, with its reason.
