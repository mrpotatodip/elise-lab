# Env

## 1. Env: Adding an env var

- **[House]** Every env var a project reads has an entry in that project's `.env.schema` (varlock). The schema holds names, types and notes, never values and never defaults.
- **[House]** To add one:
  1. Add it to the project's `.env.schema` with a description, a type, `@optional` if it may be unset, and `@sensitive` if it is a secret, token, password or database URL.
  2. For the engine, add it to `Bindings` too.
  3. Set it in your `.dev.vars` (a Worker) or `.env` (`packages/db-elise`).
  4. Production: `wrangler secret put` for a secret, `wrangler.jsonc` `vars` for anything else.
  5. Run `pnpm env:check <project>`. It prints nothing when the values are valid and names the bad keys when they are not. Try a missing key without touching a file: `DATABASE_URL= pnpm env:check packages/db-elise`.

## 2. Env: Why a pre-start check

- **[House]** Validation is a pre-start step run by `scripts/env-schema.mjs`, not `varlock-wrangler` or a Vite plugin. `varlock-wrangler deploy` replaces every Worker var and secret with the schema's and deletes any secret not in it, which breaks the production flow. varlock does not read `.dev.vars` and `@import` refuses any file that is not `.env.*`, so `.dev.vars` and `.env` stay the value files. See ADR 0036.
- **[House]** The helper gathers a project's local values (a Worker's `wrangler.jsonc` `vars`, then `.dev.vars` on top; a package's `.env`) and passes them to `varlock load` as process env. A test calls `checkValues(projectDir, values)` from `scripts/env-schema.mjs` instead; it reads no real env file.

## 3. Env: No defaults in a schema

- **[House]** Wrangler and Vite never read `.env.schema`, so a default there would pass the check but never reach the app. Put safe local values (Turnstile test keys, localhost URLs) in `@example="..."`.
