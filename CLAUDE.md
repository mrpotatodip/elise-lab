# CLAUDE.md

EliseLAB: a pnpm workspace. A Worker clones a public GitHub repo into a Cloudflare sandbox, runs a Claude Code security audit, keeps the report in R2 and records scans in Neon.

## Map

- `apps/elise-engine-api` — the Worker (Hono, Effect, better-auth). Its `CLAUDE.md` loads when you work there
- `apps/elise-frontend-web` — the dashboard (TanStack Start, port 3100). Its `CLAUDE.md` loads when you work there
- `apps/elise-marketing-web` — the public marketing site (Astro, static, port 3200). Its `CLAUDE.md` loads when you work there
- `apps/elise-runner-cli` — the Runner (Rust): the `elise` CLI and its core. Its `CLAUDE.md` loads when you work there
- `packages/db-elise` — Drizzle schema, Neon client, migrations. Rules: `packages/db-elise/README.md`
- `packages/contracts` — Zod schemas shared by API and frontend (`@repo/contracts/elise`)
- `packages/chat-bot*` — chat-bot runtime, API, React UI and durable stream. Kept on purpose: `docs/adr/0001-keep-chat-bot-packages.md`
- `docs/adr/` — every ADR, for all apps (no app has its own ADR folder)

## Commands

```bash
pnpm check:apps                              # tsc, oxlint, vitest and the oxfmt format check for every project: one line on success, the tail of each failure; the pre-commit hook runs the changed ones and checks the staged files' format; a project whose files are unchanged since its check last passed on this machine is skipped (`CHECK_NO_CACHE=1` runs it)
pnpm format                                  # rewrite TS, TSX, JS, MJS and CSS with oxfmt (root `.oxfmtrc.json`); run it again if `pnpm format:check` still lists files
pnpm format:check                            # list the files oxfmt would change, counted per project; writes nothing
pnpm dev                                     # engine (8787), dashboard (3100) and marketing site (3200) together; first run: create `.dev.vars` in each app; `pnpm env:check <app>` names the keys to set and the app's `.env.schema` gives safe local values under `@example` (engine `DATABASE_URL`: `packages/db-elise/.env`); in a worktree, `pnpm worktree:env` links the main checkout's files instead. Up when `curl -s -o /dev/null -w "%{http_code}" localhost:8787/me` prints 401
pnpm --filter elise-engine-api dev:log       # wrangler dev, output teed to apps/elise-engine-api/.dev.log (the dashboard has the same `dev:log`)
pnpm env:check <project>                     # checks a project's local env values against its `.env.schema` (varlock): silent when valid, names the bad keys (values masked) when not; `KEY= pnpm env:check …` simulates a missing key; how to add a var: `docs/standards/env.md`; the secret-read hook refuses `cat`, `head`, `grep` and `cut` on `.dev.vars*` and `.env*` files except `.env.schema`
pnpm screen:check --account <id>             # this checkout's dashboard on port 3110, signed in, on real Neon `dev` data, saving nothing; `--stubs <file.mjs>` fakes any answer. Use it to see or review a dialog, a form error or an empty state
pnpm dev:stop                                # free ports 8787 and 3100 from stale servers
pnpm worktree:new <branch> [base]            # .claude/worktrees/<last part of branch> from origin/main: checks the branch name, no upstream, installs node_modules, links the env files
pnpm worktrees:prune                         # list .claude/worktrees with merged-PR state; `-- --remove` deletes only clean, merged ones
node scripts/check-ratchets.mjs --update     # lock in lower comment and "GitHub" counts (scripts/ratchets.json); raising one needs a rule and a reviewer
node scripts/check-changed.mjs               # the pre-commit check: only the projects with staged changes (`check:apps` runs every project)
pnpm --filter <app> run deploy               # live Worker: ask first. `pnpm deploy` is pnpm's own command. Ships the working tree, so it refuses uncommitted edits under the app or `packages/` (`ALLOW_DIRTY_DEPLOY=1` overrides); `--dry` after `deploy` runs that check and prints the steps
node scripts/deploy-clean.mjs apps/<app> [ref]  # live Worker: ask first. Deploys a committed ref from a temporary worktree, so the working tree never ships; `--dry` prints the steps and removes the worktree. All three apps; both deploy commands take their steps from `scripts/deploy-steps.mjs`. Refuses unless the `check` workflow passed for that commit on GitHub and on Source (`ALLOW_UNBUILT_DEPLOY=1` skips; `--dry` only reports). After a deploy it pushes the `live/*` tag and starts the Source mirror. Prefer it to the override
pnpm -s --filter @repo/db-elise db:query "..." [--table]  # read-only SQL on the live Neon database; `-s` leaves only the rows in the output, and `--table` prints one line per row instead of JSON (use it)
pnpm -s --filter @repo/db-elise db:launch-numbers --own <email|accountId>  # launch counts from the live Neon database, read only; repeat `--own` for each of the operator's own logins or Accounts to leave out
pnpm -s --filter elise-engine-api live:get /repos <accountId>   # GET one route of the app in-process against the live database: read only, no token
pnpm engine:probe /repos                     # the raw JSON the DEPLOYED Worker sends (`--local` for port 8787); needs its SCAN_API_TOKEN secret in the env
pnpm scan:run https://github.com/o/n --ref BRANCH   # start a lite scan on the deployed Worker, wait, print status, cost and findings: costs real money, ask first. Needs the DEPLOYED Worker's SCAN_API_TOKEN in the env: the one in `.dev.vars` is not it, and gives a 401
pnpm --filter @repo/db-elise db:rehearse     # pending migrations in a rolled-back transaction
pnpm --filter @repo/db-elise db:migrate      # live Neon database: ask first
pnpm --filter @repo/db-elise db:exec "..."   # one write statement in a transaction (--dry rolls back): live database, ask first
NEW_PASSWORD=... pnpm --filter @repo/db-elise db:set-password --email x   # live database, ask first
```

## Conventions

- Review rules live in `CODING_STANDARDS.md`; it points to one file per scope under `docs/standards/`.
- `{ data, error }` is the response envelope: success has `error: null`, failure has `data: null`.
- Tests: lint enforces what it can (oxlint on `__tests__/`: an assertion in every test, no `console`, skip, focus, duplicate title, conditional `expect` or snapshot). Write a test only for a product rule, a data query, a parser or a bug that came back; one per behavior, `it.each` for inputs. No throwaway test or print scripts: run `pnpm check:apps`. Rules: `docs/standards/general.md` section 2.
- Oracle tests (`*.oracle.test.ts`, `@tanstack/oracles`) are plain vitest files: `pnpm check:apps` and CI run them with the rest. Where they live, how to write one and the gaps check: `docs/standards/oracles.md`; start a new one with `/oracles-explore`; the other steps have `/oracles-design`, `/oracles-review`, `/oracles-evaluate-review` and `/oracles-setup`.
- Seeing, reviewing or rating a screen locally (what a review covers, engine start without Docker, test logins, `browse` tips): `.claude/skills/dev-audit/config.md`, sections Run, Test logins and Observe.
- Request and response shapes both apps use live in `@repo/contracts/elise`: import them, don't redefine them.
- Is a field or route deployed? Run `pnpm engine:probe <path>`; the dashboard working once proves nothing. Contract changes follow the deploy order in `docs/standards/contracts.md` section 5; read it before any deploy that touches `packages/contracts`.
- `zod` is pinned to `4.4.3` in the root pnpm overrides, so every package shares one copy.
- `#/*` maps to `./src/*` inside an app.
- A project that reads a file in another project (or under `docs/`) without a workspace dependency lists it in `externalReads` in its `package.json`, as a path from the repo root; CI picks the projects to check from those lists, and the pre-commit check fails on an unlisted or missing path.
- CI (`.github/workflows/check.yml`): `pick` chooses the projects, `ubuntu` checks them, `runner-windows` is off for now (it is slow; no CI run tests the Runner on Windows), and `check`, the job `main` requires, fails unless the others passed.
- Branch names start with the project folder: `elise-engine-api/feat/...`; the hook checks them.
- A PR from a worktree under `.claude/worktrees/`: push the branch, `gh pr create --head <branch>` from that folder, then link it. T3's `pull_request_create` pushes the thread's own checkout and fails with "No commits between main and main".

## Agent skills

Issue tracker and triage labels: `docs/agents/issue-tracker.md`, `docs/agents/triage-labels.md`. Domain docs: `GLOSSARY-MAP.md` and `docs/agents/domain.md`.
