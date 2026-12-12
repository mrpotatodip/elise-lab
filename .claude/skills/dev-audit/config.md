# Dev audit config

What `/dev-audit` needs to know about this repo, built by `/dev-audit setup`. The commands copy the repo's scripts and `CLAUDE.md`: when those change, run `/dev-audit setup` to refresh this file. The limits and traps are what the repo itself does not say.

**Repo:** https://github.com/mrpotatodip/elise-lab.git

This file belongs to the repo whose `git remote get-url origin` (or, with no remote, folder name) equals **Repo**. In any other repo it came with a copied skill folder: rebuild it with `/dev-audit setup`.

## Test environment

- **Name:** the Neon branch `dev`. Production is the branch `production`.
- **Guard:** `pnpm db:target`. Passes when every row it prints reads `dev` or `http://localhost:8787`, except the Chef row, which may read `not set` when `apps/elise-chef-api/.dev.vars` is absent and the change is not a Chef one.
- **Switch:** `pnpm db:target dev`.
- **Reset:** `pnpm db:target reset-dev` copies production over `dev`. It wipes every earlier test on `dev`, including another session's: ask the user first.
- **Config files:** `apps/elise-engine-api/.dev.vars`, `apps/elise-engine-api/.env`, `packages/db-elise/.env`, `apps/elise-frontend-web/.dev.vars`, and for a Chef change `apps/elise-chef-api/.dev.vars` (`.dev.vars.example` in that folder names its values). In a worktree under `.claude/worktrees/`, copy them from the main checkout with `node -e 'require("fs").copyFileSync(a, b)'`; the secret-read hook refuses `cp` on these files.

## Writes

Commands that write: `db:migrate`, `db:exec`, `db:set-password`, a sign-up, a form you submit.

## Reaches production

These reach the deployed Worker and the live database whatever the guard says: `pnpm engine:probe`, `pnpm scan:run`, and a release build of the Runner.

## Migrate

`pnpm --filter @repo/db-elise db:rehearse`, then `pnpm --filter @repo/db-elise db:migrate`. Both read `packages/db-elise/.env`. Done when `db:rehearse` reports nothing pending.

## Run

- **Start**, in the background: `pnpm --filter elise-engine-api dev:log` (port 8787) and `pnpm --filter elise-frontend-web dev:log` (port 3100). For a Chef change also `pnpm --filter elise-chef-api dev:log` (port 3401) and `pnpm --filter elise-chef-web dev:log` (port 3400). Logs: each app's `.dev.log`.
- **Port owner:** `lsof -nP -iTCP:<port> -sTCP:LISTEN`, then `lsof -p <pid> | grep cwd`. `pnpm dev:stop` frees 8787 and 3100 only; stop a Chef server by its pid.
- **Up when:** `curl -s -o /dev/null -w "%{http_code}" localhost:8787/me` prints 401, and `localhost:3100` answers 200 or a redirect. Chef: `localhost:3401/mcp` prints 401 (no Chef token) and `localhost:3400` answers 200 or a redirect.

## Test logins

A check that needs a signed-in person uses a login on `dev` with the right Plan and role. Find one with `db:query` (the schema is in `packages/db-elise/src/schema/`), then give it a throwaway password with `db:set-password`; both commands are in `CLAUDE.md`. Sign-up works locally too: the `.dev.vars` Turnstile keys are Cloudflare's always-pass test pair.

## Observe

- **Screens:** the `browse` CLI (`~/.local/bin/browse`, the user's Brave; `browse tools` lists its commands). Open your own tab at `http://localhost:3100`, desktop width only.
- **API:** `curl` to `localhost:8787` with the session cookie from a sign-in.
- **Data:** `db:query` on `dev` for the rows a check writes.
- **Errors:** the tail of each app's `.dev.log`, and the browser console.

## Rule tests

- **Where:** oracles (`*.oracle.test.ts`). `docs/standards/oracles.md` rule 1.1 lists the areas and their modules; this file holds no copy.
- **Run one file:** `pnpm --filter <app> exec vitest run <path>`, with the app that owns the file and the path relative to that app's folder. Plain vitest only: `oracles:gaps` is slow and stays out of the audit.
- **Next step:** `/oracles-design` when the oracle misses a case the audit found; `/oracles-explore` for an area with no oracle.

## Other targets

### Runner

A change under `apps/elise-runner-cli` is checked on **debug** builds (`cargo build -p elise-runner-cli` in the checkout under test, and in a detached worktree of `origin/main` for the before side). A release build ignores the debug variables, signs in with the user's keychain login and runs every command against the live Account.

Run every `elise` with this environment, so a command that parses runs nowhere live:

- `ELISE_RUNNER_HOME` set to a fresh folder in the scratchpad: no keychain, no real token.
- `ELISE_ENGINE_URL=http://127.0.0.1:9`: every engine call fails at once.
- `ELISE_PARSE_ONLY=1` for a check about how a command line is read: it prints the parsed result and exits.

`node apps/elise-runner-cli/scripts/cli-compare.mjs <before> <after>` diffs the help, topics, `commands` and completions output of two builds, and takes `--inputs FILE` for a list of bad inputs to compare. It refuses a release build and sets up the environment itself, so prefer it to running `elise` by hand. The audit's steps for the test database, migrations, servers and logins apply only when the change also touches the engine or the dashboard.

## Local limits

- **Scans** fail in local `wrangler dev` on Apple Silicon: untestable locally.
- **Email** is never delivered from `wrangler dev`. Check the engine's `.dev.log` for the send, or the row it depends on (a verification token).
- **Stripe:** checkout runs on the test keys, but a webhook reaches the local engine only through `stripe listen --forward-to localhost:8787/stripe/webhook`; without it, a Plan change after payment is untestable.
