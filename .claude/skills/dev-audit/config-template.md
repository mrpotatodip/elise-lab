# Dev audit config

What `/dev-audit` needs to know about this repo, built by `/dev-audit setup`. The commands copy the repo's scripts and `CLAUDE.md`: when those change, run `/dev-audit setup` to refresh this file. The limits and traps are what the repo itself does not say.

**Repo:** <`git remote get-url origin`; the repo folder name when there is no remote>

This file belongs to the repo whose `git remote get-url origin` (or, with no remote, folder name) equals **Repo**. In any other repo it came with a copied skill folder: rebuild it with `/dev-audit setup`.

## Test environment

- **Name:** <the test database or environment, and what production is called>
- **Guard:** <the command that prints where the local tools point, and the output that means it passes: every tool on the test environment>
- **Switch:** <the command that points the local tools at the test environment>
- **Reset:** <the command that refreshes test data, and what it wipes; or "none">
- **Config files:** <the env files the tools read, and how a worktree gets them>

## Writes

Commands that write: <migrate, seed, set-password, a sign-up, a form you submit, ...>

## Reaches production

<commands, builds or URLs that reach production whatever the guard says; "none found" when the user confirms there are none>

## Migrate

<optional: delete this section when the repo has no migrations>

<the dry-run command, then the apply command>. Done when <the output that means nothing is pending>.

## Run

- **Start**, in the background: <each command, its port, where its log goes>
- **Port owner:** <how to see which checkout holds a port, and how to free stale ones>
- **Up when:** <a command and the output that proves each server answers>

## Test logins

<how to find a test user with the right role or plan, how to give it a throwaway password, and whether sign-up works locally>

## Observe

- **Screens:** <the browser tool, the URL to open, the viewport>
- **API:** <how to call the local API as a signed-in user>
- **Data:** <the read-only query command on the test database>
- **Errors:** <the log files, and the browser console>

## Rule tests

<optional: delete this section when the repo has no rule tests (tests that check a product rule on generated inputs)>

- **Where:** <where the rule tests live, and the file that lists their areas>
- **Run one file:** <the command that runs one rule-test file once, with the repo's plain test runner>
- **Next step:** <the skill to suggest when the test misses a case the audit found, and the one when no test covers the area>

## Other targets

<one subsection per thing that is not the web app (a CLI, a desktop or mobile app, a worker) with how to build it so it runs only against test or fake endpoints; delete this section when there are none>

## Local limits

<each feature a local run cannot reach (payments webhooks, email, background jobs, a cloud-only service), and what to check instead>
