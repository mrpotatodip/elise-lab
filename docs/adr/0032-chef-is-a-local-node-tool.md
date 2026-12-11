---
status: superseded by ADR-0033
---

# Chef is a local Node tool in the monorepo, never deployed

Agreed 2026-12-09 in a grilling Session. Chef is where the owner answers the Rounds of a `/grill-with-docs-ui` Session in a browser. It lives in this monorepo as two apps: `apps/elise-chef-web` (TanStack Start, port 3400) and `apps/elise-chef-api` (Node, Effect `@effect/platform` HttpApi, port 3401). It runs only on the owner's machine via `pnpm chef` and is never deployed. The api is Node and not a Cloudflare Worker because it reads, writes and watches `.grill/` files on the local disk. Claude Code stays in charge of the Session: it writes each Round to a file, waits on `answers.json`, and runs `/to-spec` at Shared understanding. Chef never calls a model itself. The contract (round file, answers file, HttpApi definition) is Effect Schema in `@repo/contracts/chef`.

## Considered options

- Chef in its own repo, usable from any project: rejected so that it can use the workspace packages and follow the same checks. It can still grill another repo by pointing the api at that folder.
- TanStack Start server routes and no separate api: rejected for an Effect HttpApi server that owns the files, the watcher and the live updates, and that gives the page a typed client from the same definition.
- The page calls the Claude API and runs the interview itself: rejected, because Claude Code already has the repo, the skills, the glossaries and the subagents that look up facts.
- Hono for the api: rejected for Effect, which matches the engine (3.21).

## Consequences

- Chef's code is public with the rest of the repo. Session records stay private in a gitignored `.grill/` folder in each repo.
- `@repo/contracts` gains an `effect` dependency next to zod.
- The deploy scripts and Worker rules don't apply to the two Chef apps.
