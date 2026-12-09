# elise-chef-api

Chef's Worker (spec #815, ADR 0033): MCP tools for the coding agent, an Effect HttpApi for the page, one Durable Object per Session. Words: `GLOSSARY.md`. Rules: `docs/standards/effect.md`, `docs/standards/contracts.md`, `docs/standards/database.md`. Not a product app, and not deployed: ask the owner first.

## Layout

- `src/index.ts`: the Worker. The default export serves only `/mcp`. `ChefPageEntrypoint` serves the page routes and the Session's WebSocket, and only `elise-chef-web`'s service binding reaches it. Never add a page route to the default export: it has no sign-in.
- `src/app.ts`: `createChefApp(deps)` gives `{ mcp, page }`. Each request builds its own Effect web handler, so nothing is shared between two requests of a Worker.
- `src/mcp/mcp-tools.ts`: the MCP tools (`@effect/ai` `McpServer`). A new tool is a `Tool.make`, added to `chefToolkit`, with its handler in `chefToolHandlers`.
- `src/page/page-api.ts`: the page routes. Answers are `{ data, error }`.
- `src/modules/<name>/`: `*-services.ts` (the rules) and `*-queries.ts` (the database). Both return Effects.
- `src/modules/doc/utils/doc-files.ts`: the ADR, glossary and glossary map files of an Export (`export_docs`). Import has to read exactly what it writes.
- `src/line/`: the open lines of a Session. `deps.lines.changed(sessionId)` wakes a waiting `ask_round` and tells the page to read the Session again.

## Run it

`.dev.vars.example` names the three values. `pnpm db:target dev` writes `DATABASE_URL` into `.dev.vars` once that file exists. Then `pnpm --filter elise-chef-api dev` (port 3401) and `pnpm --filter elise-chef-web dev` (port 3400). In Claude Code, once: `claude mcp add --transport http chef http://localhost:3401/mcp`, then `/grill-with-docs-ui`.

## Tests

`src/__tests__/chef-session.ts` opens Chef on PGlite and gives `tool()` (MCP), `submit()` and `readSession()` (the page). Test behavior through those only.
