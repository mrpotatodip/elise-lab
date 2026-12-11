---
name: implement-spec
description: "Implement the result of /to-spec and /to-tickets in code."
disable-model-invocation: true
---

You have been provided a spec. This spec should have tickets associated with it, describing how to implement the spec.

The issue tracker should have been provided to you. If not, tell the user to run `/setup-matt-pocock-skills`.

The goal is the entire spec implemented on a single **integration branch**, with every ticket resolved the way the issue tracker closes work.

The tickets are not a list of steps. They are a **task graph** with blocking relationships between them. This means there is always a **frontier** of tickets which are ready to be grabbed.

Communication to and from subagents should be sparse. Communicate primarily through **context pointers**: to the spec, tickets, research notes, and previous commits. Don't duplicate information already available via pointers.

**Implementer subagents** should be run in the background where possible for maximum concurrency.

## Tools

Load the deferred T3 tools with ToolSearch before the first call: `t3_background_wait` takes `taskIds` (an array) of Bash or Monitor tasks only (an `Agent` subagent sends its own notice when it ends), and `set_issue_state` takes a state from `read_issue`'s `states` (GitHub has no "closed" state). Wait on CI with `watch_pull_request` or a Monitor until-loop; the harness blocks `sleep N; gh pr checks`.

## Steps

1. Read the spec and tickets to understand the task graph.

2. (optional) Use an **exploration subagent** to conduct any exploration required by the tickets - relevant codebase files or external documentation. Ensure the exploration subagent can save files - it should save its markdown notes in a directory outside the repo, accessible by all future subagents. This lets **implementer subagents** focus on implementation rather than exploration.

3. Create the integration branch. If the spec is an untracked local file, commit it onto the branch first: worktrees only contain committed files. If the issue tracker closes work through PRs, or the user asks for one, open a draft PR after the first merge in step 5 (a branch with no commits ahead of main can't open one), marked as closing the spec and tickets.

4. Use **implementer subagents** to implement each ticket, each in its own worktree on its own branch. Give each one the ticket number, the spec's path in the integration branch, and the tracker CLI's full path (a subagent's `PATH` may lack it; the tracker doc names it). Each implementer subagent:
   - confirms its worktree is based on the integration branch before starting, and resets onto it if not;
   - calls the Skill tool with `tdd` to build the ticket;
   - merges the integration branch tip into its own branch before reporting done
   - reports, for each new test, the failing output from before the change (a test never seen red is reported as such)

   Make the integration branch's worktree and each ticket's with `pnpm worktree:new <branch> <base>` (base: `origin/main` for the integration branch, the integration branch for a ticket). It checks the branch name (a dot, as in `release-0.14.0`, fails it), installs `node_modules` for the pre-commit hook and links the env files.

   Run at most **2 implementer subagents** at once unless the user names another number: more overload the machine and hit the rate limit. Start the next ticket when one finishes.

5. Once an **implementer subagent** completes, merge its work to the integration branch with a **merger subagent**.

6. If this changes the **frontier** of available tickets, kick off more **implementer subagents** to work on the new tickets. This allows for maximum concurrency.

7. Once all tickets are complete, call the Skill tool with `code-review` on the integration branch. Fix all issues raised by the code review in a single **implementer subagent**.

8. If a draft PR exists, mark it ready for review. Otherwise, resolve each ticket the way the issue tracker closes work, and report the integration branch.

9. Clean up the worktrees and branches this run created, by the exact `worktreePath` and `worktreeBranch` in each implementer's completion notification. Other sessions share `.claude/worktrees/` and the repo's branches, so remove by recorded path and name, never by glob.
