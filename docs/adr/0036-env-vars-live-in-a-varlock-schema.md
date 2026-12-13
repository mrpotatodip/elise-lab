---
status: accepted
---

# Env vars live in a varlock schema, checked before a project starts

Agreed 2026-12-12 in spec #918, after trying varlock 1.26.0 against this repo. Each project that reads env vars gets a `.env.schema` that says, per key, its type, whether it is required and whether it is sensitive. The schema holds names, types and notes only; this repo is public.

## Decisions

- **No `varlock-wrangler`, no varlock Vite plugin.** `varlock-wrangler deploy` replaces every Worker var and secret with the schema's and deletes any secret not in it, which breaks the production secret flow (`wrangler secret put`). varlock does not read `.dev.vars`, and `@import` refuses any file that is not `.env.*`. So `.dev.vars` stays the value file for Workers, `.env` stays the value file for `packages/db-elise`, and validation is a pre-start step.
- **One helper, `scripts/env-schema.mjs`.** It gathers a project's local values (a Worker's `wrangler.jsonc` `vars`, then `.dev.vars` on top; a package's `.env`) and passes them to `varlock load` as process env. It prints nothing on success and names the bad keys on failure. `checkValues(projectDir, values)` runs the same check on given values only, so tests never read a real env file.
- **No defaults in a schema.** Wrangler and Vite never read `.env.schema`, so a default there would pass the check but never reach the app. Safe local values (Turnstile test keys, localhost URLs) go in `@example="..."`.

## Consequences

- Production secrets and the deploy steps do not change.
- A new env var needs a schema entry; `docs/standards/env.md` has the steps.
