# elise-frontend-web

Scan dashboard. Commands and layout: `README.md`. Look and tokens: `DESIGN.md`; what each screen shows: `DESIGN-SCREENS.md`. Rules: `docs/standards/react.md` and `docs/standards/worker-frontend.md`.

- A route file in `src/routes/_app/` only wires the loader and header; its imports lead to the screen's module (`/files` renders `modules/file`, `/scans` renders `modules/scan`). Search with `rg`, and quote globs: zsh stops on an unmatched `--include=*.ts`.
- Route files carry `$` in their names (`$repoId.tsx`). Single-quote the path in any shell command, and change them with the Edit tool: a `$` in a patch or script path has dropped route files from a commit.
- The browser never calls the engine (no CORS). Server functions do, through `src/lib/engine-client.ts`. New engine calls go in `src/modules/<module>/api/`.
- Sign-in is the engine's (`/auth`, `/sign-up`). The session token lives only in the httpOnly `elise_session` cookie (`modules/auth/server/session.ts`). Every server function that reads user data starts with that session check.
- Scans run under the first account from the engine's `/me`. Take the account from the session, never from input.
- `modules/scan/schemas/finding-schemas.ts` mirrors the `findings.json` shapes in `apps/elise-engine-api/skills/*`. Change both together. Request and response shapes live in `@repo/contracts/elise`: import them.
- TanStack Source app (`src/modules/source-app`, spec #1150): `/source-app/setup` is the setup URL registered on Source (it redeems `?code` on a click, never on load); `/settings/integrations/tanstack-source` lists the Account's installs. `/settings/integrations` is the menu item: a new integration adds a row there, not a sidebar item. `SOURCE_APP_SLUG` (optional) builds the install link. `/source-app/pull?install&repo&pr` is where the pull request card's buttons lead (#1159): it shows the pull request and its Scan, and starts or repeats the Scan only for the Runner owner.
- Verdict, Branch and History behaviour (1 scan per commit, scans of a pasted commit write no History, one Verdict per commit): `docs/adr/0003-ship-verdict.md` and `docs/adr/0004-repo-branches.md`. Read them before changing a Verdict or Branch screen.
- Screens have no component tests: test `utils/` and schemas with vitest, and verify a screen with the `chrome-review` skill (`docs/standards/general.md` section 2).
- `pnpm check` never renders a page. After a visible change, confirm it with the `chrome-review` skill. Read its "Page up" step first: a "browser is already running" lock is cleared with `pkill -f chrome-devtools-mcp`, and needs no question to the user.
- `pnpm check` is `tsc`, oxlint and vitest. `vite build` does not typecheck. The oxlint `anti-slop` rules are strict (a `// SAFETY:` comment above every `as`, no `unknown` parameters).
- Dev runs on port 3100 with `--strictPort`. If it fails to start, a stale server holds the port: `pnpm dev:stop`.
