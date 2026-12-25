# Dev audit config

What `/dev-audit` needs to know about this repo, built by `/dev-audit setup`. The commands copy the repo's scripts and `CLAUDE.md`: when those change, run `/dev-audit setup` to refresh this file. The limits and traps are what the repo itself does not say.

**Repo:** https://github.com/mrpotatodip/elise-lab.git

This file belongs to the repo whose `git remote get-url origin` (or, with no remote, folder name) equals **Repo**. In any other repo it came with a copied skill folder: rebuild it with `/dev-audit setup`.

## Test environment

- **Name:** the Neon branch `dev`, a copy of production. Production is the Neon branch `production`, `api.eliselab.com` and `app.eliselab.com`.
- **Guard:**
  ```bash
  pnpm -s db:target status; [[ -z $DATABASE_URL && -z $ELISE_ENGINE_URL && -z $CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_TENANT ]] && echo "shell overrides: none" || echo "shell overrides: SET"
  ```
  Passes when the engine `.dev.vars`, engine `.env` and `db-elise/.env` rows say `dev`, the dashboard row says `http://localhost:8787`, the Chef row says `dev` (or `not set` when `apps/elise-chef-api/.dev.vars` is absent and the change is not a Chef one), and the last line says `none`. An exported variable beats the env files, so `SET` fails the guard.
- **Switch:** `pnpm db:target dev`, then restart any running server.
- **Reset:** `pnpm db:target reset-dev` copies production over `dev`. It wipes test logins, rows and dev-only migrations, including another session's: ask the user first.
- **Config files:** `.dev.vars` in `apps/elise-engine-api` and `apps/elise-frontend-web`, `.env` in `apps/elise-engine-api` and `packages/db-elise`. In a worktree run `pnpm worktree:env`, then **Switch** from that worktree: it replaces the links with private copies and leaves the main checkout as it was.

## Writes

`db:migrate`, `db:seed`, `db:set-password`, `db:exec`, `db:add-superuser`, `db:sync-powers`, `db:target dev` and `reset-dev`, sign-up or any form or button that saves, any non-GET request to `localhost:8787` (`scan:run --local` too), a Stripe test checkout, a Runner Scan.

## Reaches production

- `deploy` scripts, `scripts/deploy-clean.mjs`, `wrangler` with `--remote`, `wrangler secret`, `wrangler r2`.
- `pnpm engine:probe` and `pnpm scan:run` without `--local`; `scan:run` also costs money.
- The installed `elise`, any release build and `runner:install-local`: production is hard-coded.
- A debug `elise` without `ELISE_ENGINE_URL` (calls production) or without `ELISE_RUNNER_HOME` (uses the real keychain).
- The marketing site's "Sign in" and "Create an account" links.
- `pnpm db:target live`, `neonctl` on the `production` branch, `seal:backfill` (never run by an agent).

## Migrate

`pnpm --filter @repo/db-elise db:rehearse`, then `pnpm --filter @repo/db-elise db:migrate`. Done when `db:rehearse` prints `nothing pending`.

## Run

- **Start**, in the background:
  - Engine, port 8787, log `apps/elise-engine-api/.dev.log`: `ANTHROPIC_API_KEY=unused pnpm --filter elise-engine-api dev:log --enable-containers=false --inspector-port 9339 --var STRIPE_BRANDING_ICON_FILE_ID: --var STRIPE_BRANDING_LOGO_FILE_ID: --var DASHBOARD_URL:http://localhost:3100`. The inspector port keeps the engine off 9229, which the dashboard takes. The prefix only satisfies the env check when the local key is empty (cloud Scans are not offered). The two `STRIPE_` `--var`s blank live-mode file ids that a Stripe test key rejects. `DASHBOARD_URL` keeps the links in local emails off the live dashboard: never follow a mail link to another host.
  - Dashboard, port 3100, log `apps/elise-frontend-web/.dev.log`: `pnpm --filter elise-frontend-web dev:log`.
- **Port owner:** `lsof -ti tcp:8787 -sTCP:LISTEN`, then `lsof -a -p <pid> -d cwd`. `pnpm dev:stop` kills every server started under the repo folder, worktrees included: ask first when another checkout holds a port.
- **Up when:** `curl -s -o /dev/null -w "%{http_code}" localhost:8787/me` prints `401`, and the same on `http://localhost:3100` prints `200` or a `3xx`.

## Test logins

The operator's own login in the `dev` copy: ask which email. When a check needs another Plan or role, find a login that has it with `db:query` (the schema is in `packages/db-elise/src/schema/`).

1. `NEW_PASSWORD=<throwaway> pnpm --filter @repo/db-elise db:set-password --email <email>`
2. If it has Two-factor and you lack the key, clear it on `dev` with the SQL in `docs/ops.md` ("A sole `tenant_admin` is locked out of Two-factor"). The dashboard then shows setup: read the key from the page and make the TOTP code in node.

Two-factor is on for every admin Role whatever `tenants.two_factor_required` says (that flag only reaches non-admins), so a throwaway member with an admin Role also needs Two-factor set up in the browser. A second login (a teammate) is made by: invite from the owner's Team page, accept the mail's link in a fresh `browse` tab, set up Two-factor from the page, then sign in over the API with an `Origin: http://localhost:3100` header on both steps.

The second sign-in step answers 403 unless the engine's `AUTH_TRUSTED_ORIGINS` holds the dashboard origin (`http://localhost:3100`). Start the engine with `--var AUTH_TRUSTED_ORIGINS:http://localhost:3100,http://localhost:8787` instead of editing `.dev.vars`. For the shared service token start it with `--var SCAN_API_TOKEN:<the `@example` in `apps/elise-engine-api/.env.schema`>`, so no check ever reads `.dev.vars`. Sign-up needs the Turnstile test pair from the two `.env.schema` files. If either is missing, ask the user to add it.

## Observe

- **A dashboard screen in any state, no login:** `pnpm screen:check --account <id> [--stubs <file.mjs>]`, in the background, needs only `db:target dev`. It serves this checkout on port 3110 with real `dev` data, signs in as an Account admin, refuses every save a stub does not answer, and has slow and failing modes; the header of `scripts/screen-check.mjs` has the stub shape. Test a real save with **Run** and **Test logins** instead.
- **Coverage:** a review or a rating of a screen includes what it opens: dialogs, sheets, menus, inner pages, form errors, failed saves and empty states. Name the ones you did not open.
- **Screens:** `browse` (`~/.local/bin/browse`, the user's Brave), not chrome-devtools or playwright. `http://localhost:3100`, desktop width only, own tabs. Cookies ignore ports: if another session uses `localhost`, open `http://[::1]:3100` and add that origin to the trusted list.
- **Background tab:** a tab that is not in front paints nothing and pauses animation timers, so screenshots come back stale. Bring the tab to the front before a screenshot; for a still of an animated picture, set reduced motion.
- **Signed-out pages:** the user's Brave is signed in, so `/signin` redirects to Overview. Use a private window. A page that only needs `/me` to answer `401` (the public sign-in pages) needs the engine from **Run** and no login.
- **API:** `pnpm engine:probe <path> --local --account <id>` for a GET with the service token. For a signed-in user, `POST localhost:8787/auth/sign-in/email` and send the token as `Bearer` with `x-account-id`.
- **Data:** `pnpm -s --filter @repo/db-elise db:query "..." --table`
- **Errors:** the two `.dev.log` files, and `browse` `console` (turn capture on first) and `network`.
- **Email:** verify and invite mails land in `apps/elise-engine-api/.wrangler/tmp/email/*/email-text/`.

## Rule tests

- **Where:** `*.oracle.test.ts`; areas listed in `docs/standards/oracles.md`, section 1.
- **Run one file:** `pnpm --filter <app> exec vitest run <path inside the app>`. Plain vitest only: `oracles:gaps` is slow and stays out of the audit.
- **Next step:** `/oracles-design` when the test misses a case; `/oracles-explore` when no test covers the area.

## Other targets

### Runner CLI

Build `cargo build -p elise-runner-cli` in `apps/elise-runner-cli`; the binary is `target/debug/elise`. Run every command with `ELISE_RUNNER_HOME=<temp folder> ELISE_ENGINE_URL=http://localhost:8787 ELISE_DASHBOARD_URL=http://localhost:3100`. First, `ELISE_PARSE_ONLY=1 target/debug/elise --version` must print `{"parsed":"Version"}`; a version number means a release build: stop. Connect with `elise login`, approved in the local dashboard. A Scan uses the user's Claude plan: ask before each one. Scan `mrpotatodip/elise-smoke-app`.

A release build ignores those variables and runs every command against the live Account. For a change to how commands are read or printed, set `ELISE_ENGINE_URL=http://127.0.0.1:9` so nothing can reach an engine, and compare a debug build of `origin/main` (in a detached worktree) with the one under test: `node apps/elise-runner-cli/scripts/cli-compare.mjs <before> <after>` (`--inputs FILE` adds bad inputs). The steps for the test database, servers and logins apply only when the change also touches the engine or the dashboard.

For checks against `dev` data, skip `elise login`, the dashboard and Two-factor with a CLI access row made on `dev`:

1. Run the guard: `db:target` must read `dev`.
2. Make a token in node, without printing it: `"elc_" + crypto.randomBytes(32).toString("base64url")`. Save it to a file in the scratchpad, and its `sha256` hex to a second file.
3. Insert the row with `db:exec`: `tenant_cli_access` with `tenant_id`, `person_id` (the owner's party id), `name` (`dev-audit`), `scope` `read`, `may_record_decisions` false, `token_hash` the hex, `approved_at` now(). Use `start` or `admin`, or set `may_record_decisions` true, only when the check needs it.
4. Run each command with `ELISE_TOKEN="$(cat <token file>)"` and the variables above.
5. After the checks, set `revoked_at` to now() with `db:exec` (guard first), and delete both files. Report the row id under the writes.

### Marketing site

`pnpm --filter elise-marketing-web dev`, port 3200. No database. Do not follow its links to the app.

### Chef

`pnpm --filter elise-chef-api dev:log` (3401) and `pnpm --filter elise-chef-web dev:log` (3400), on `dev` only, logs in each app's `.dev.log`. It needs the `.dev.vars` its `.env.schema` lists, then **Switch** again. Up when `localhost:3401/mcp` prints `401` (no Chef token) and `localhost:3400` answers `200` or a `3xx`.

## Local limits

- **Cloud Scans:** not offered, and the container fails on Apple Silicon (`docs/ops.md`).
- **Stripe:** test mode is allowed. a copy of production holds live price ids or none, so checkout fails until the `platform_master_plans` row on `dev` holds a test price id. A webhook reaches the local engine through `stripe listen --forward-to localhost:8787/stripe/webhook`, or by signing an event with `STRIPE_WEBHOOK_SECRET`.
- **TypeSafe Signals:** real API, allowed, only when `TYPESAFE_API_KEY` is set locally.
- **Email delivery, DNS, custom domains, cron timing:** local only shows the queued text; check delivery in production after deploy.
- **Hyperdrive:** local runs connect straight to Neon, so pooling and caching are checked in production.
- **Windows Runner:** needs a Windows machine.
