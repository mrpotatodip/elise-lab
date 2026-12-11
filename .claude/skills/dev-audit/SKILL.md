---
name: dev-audit
description: "Verify a spec, PR or branch on the Neon dev branch: run it locally against dev data and prove each acceptance criterion with evidence."
argument-hint: "[spec issue, PR or branch; default: the current branch]"
disable-model-invocation: true
---

Prove the change works on **`dev`** before it goes live: every acceptance criterion gets a verdict backed by **evidence** you observed in the running app, never one inferred from reading the code. The audit reports; fixing what fails is the caller's job.

**Every write goes to `dev`.** Before each write command (`db:migrate`, `db:exec`, `db:set-password`, a sign-up, a form you submit), run `pnpm db:target` and go on only when every row reads `dev` or `http://localhost:8787`. `engine:probe`, `scan:run` and a release build of the Runner talk to the deployed Worker and the live database whatever the target says, so leave them out of the audit. A change to the Runner or the Elise CLI follows **Runner** below.

## 1. Checklist

Read the target: `gh issue view <n>` for the spec and each sub-issue, or `gh pr view <n>`, plus the diff against `origin/main`. Turn every acceptance criterion into one **check**: what to do, what you expect to see, and how you will observe it (a screen in the browser, a response from the local engine, a row on `dev`). A criterion that local runs cannot reach (see **Local limits**) gets the verdict **untestable** now, with the reason.

Done when every acceptance criterion of the spec and every ticket maps to a check or an untestable verdict.

## 2. Point at dev

Run from the checkout under test (the spec's worktree, or the main checkout).

- In a worktree under `.claude/worktrees/`, copy the four env files from the main checkout first: `apps/elise-engine-api/.dev.vars`, `apps/elise-engine-api/.env`, `packages/db-elise/.env`, `apps/elise-frontend-web/.dev.vars`. Copy with `node -e 'require("fs").copyFileSync(a, b)'`; the secret-read hook refuses `cp` on these files.
- `pnpm db:target dev`, then `pnpm db:target`: all four rows read `dev` or `http://localhost:8787`.
- `pnpm db:target reset-dev` gives `dev` a fresh copy of production. It wipes every earlier test on `dev`, including another session's, so ask the user first.

Done when `pnpm db:target` shows `dev` on every row.

## 3. Migrate dev

`pnpm --filter @repo/db-elise db:rehearse`, then `pnpm --filter @repo/db-elise db:migrate`. Both read `packages/db-elise/.env`, now `dev`.

Done when `db:rehearse` reports nothing pending.

## 4. Run

Ports 8787 and 3100 must come from the checkout under test. `lsof -nP -iTCP:8787 -sTCP:LISTEN` and `lsof -p <pid> | grep cwd` show whose server holds a port. A server from another checkout belongs to the user or another session: ask before `pnpm dev:stop`.

Start the engine and dashboard with `dev:log` in the background (`pnpm --filter elise-engine-api dev:log`, `pnpm --filter elise-frontend-web dev:log`); their output is in each app's `.dev.log`.

Done when `curl -s -o /dev/null -w "%{http_code}" localhost:8787/me` prints 401 and `localhost:3100` answers 200 or a redirect.

## 5. Test logins

A check that needs a signed-in person uses a login on `dev` with the right Plan and role. Find one with `pnpm -s --filter @repo/db-elise db:query "..." --table` (the schema is in `packages/db-elise/src/schema/`), then give it a throwaway password: `NEW_PASSWORD=... pnpm --filter @repo/db-elise db:set-password --email <email>`. Sign-up works locally too: the `.dev.vars` Turnstile keys are Cloudflare's always-pass test pair.

Done when each check that needs a login has one that signs in.

## 6. Verify

Run every check and record its evidence:

- Screens: the `browse` CLI (`~/.local/bin/browse`, the user's Brave; `browse tools` lists its commands). Open your own tab at `http://localhost:3100`, desktop width only.
- Engine: `curl` to `localhost:8787` with the session cookie from a sign-in.
- Data: `db:query` on `dev` for the rows a check writes.
- Errors: the tail of each app's `.dev.log`, and the browser console.

A check is **pass** when what you observed matches the expected result, **fail** when it does not (keep the observed result and the steps that got there), and **untestable** when step 1 said so. Re-run a fail once to tell a real fail from a flaky one.

Done when every check has a verdict and every pass or fail has evidence.

## 7. Report

Stop the servers you started, and close the tabs you opened. Leave the target on `dev`; say so in the report.

Report, in this order:

- **Verdicts**: one line per check: criterion, verdict, evidence (what you saw, a screenshot path or a query result).
- **Writes on dev**: migrations applied, passwords set, logins and rows created.
- **Untestable**: each with its reason and where it can be checked (the deployed Worker after deploy, a Runner release, the user by hand).

## Runner

A change under `apps/elise-runner-cli` is checked on **debug** builds (`cargo build -p elise-runner-cli` in the checkout under test, and in a detached worktree of `origin/main` for the before side). A release build ignores the debug variables, signs in with the user's keychain login and runs every command against the live Account.

Run every `elise` with this environment, so a command that parses runs nowhere live:

- `ELISE_RUNNER_HOME` set to a fresh folder in the scratchpad: no keychain, no real token.
- `ELISE_ENGINE_URL=http://127.0.0.1:9`: every engine call fails at once.
- `ELISE_PARSE_ONLY=1` for a check about how a command line is read: it prints the parsed result and exits.

`node apps/elise-runner-cli/scripts/cli-compare.mjs <before> <after>` diffs the help, topics, `commands` and completions output of two builds, and takes `--inputs FILE` for a list of bad inputs to compare. It refuses a release build and sets up the environment itself, so prefer it to running `elise` by hand. Steps 2 to 5 apply only when the change also touches the engine or the dashboard.

## Local limits

- **Scans** fail in local `wrangler dev` on Apple Silicon: untestable locally.
- **Email** is never delivered from `wrangler dev`. Check the engine's `.dev.log` for the send, or the row it depends on (a verification token).
- **Stripe**: checkout runs on the test keys, but a webhook reaches the local engine only through `stripe listen --forward-to localhost:8787/stripe/webhook`; without it, a Plan change after payment is untestable.
