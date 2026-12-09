# elise-chef-web

Chef's page (TanStack Start on Workers, port 3400). Rules: `docs/standards/react.md` and `docs/standards/worker-frontend.md`. Words: `apps/elise-chef-api/GLOSSARY.md`. Cloudflare Access is its only sign-in, so it must not be deployed before that is in front of it. Set `CHEF_ACCESS_TEAM_DOMAIN` and `CHEF_ACCESS_AUD` there too: the Worker then checks Access's token on every request it handles (`src/lib/access.ts`). With both empty, as locally, it checks nothing.

- It calls the api only through the `CHEF_API` service binding: server functions in `src/modules/<name>/api/`, and `src/server.ts` for the Session's WebSocket.
- Shapes come from `@repo/contracts/chef` (Effect Schema). Don't redefine them.
- A Session page reads one query. The WebSocket only says "changed", and `useSessionLine` then reloads that query.
- No component tests (spec #815): check a screen in the browser.
- After a change to `wrangler.jsonc`, run `pnpm cf-typegen`.
