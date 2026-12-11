# elise-chef-web

Chef's page (TanStack Start on Workers, port 3400). Rules: `docs/standards/react.md` and `docs/standards/worker-frontend.md`. Words: `apps/elise-chef-api/GLOSSARY.md`. Cloudflare Access is its only sign-in, so it must not be deployed before that is in front of it. Set `CHEF_ACCESS_TEAM_DOMAIN` and `CHEF_ACCESS_AUD` there too: the Worker then checks Access's token on every request it handles (`src/lib/access.ts`). With both empty it refuses every request, except under `vite dev` (`import.meta.env.DEV`), where it checks nothing.

- Look and feel is the dashboard's (`apps/elise-frontend-web`): `src/styles/globals.css` holds its Default and Midnight tokens (the system's colour scheme picks one; no theme picker, no skies), `components/ui/` holds copies of its components (`button`, `card`, `badge`, `input`, `textarea`, `select`, `tabs`, `dialog`, `checkbox`, `empty`, `alert`, `skeleton`, `breadcrumb`, `tooltip`, `label`, `separator`, `field-error`, `sonner`) and `modules/shell/` a copy of its frame, sidebar, top bar and page header. They are copies, not imports: change both when the dashboard's change.
- It calls the api only through the `CHEF_API` service binding: server functions in `src/modules/<name>/api/`, and `src/server.ts` for the Session's WebSocket.
- Shapes come from `@repo/contracts/chef` (Effect Schema). Don't redefine them.
- Text an agent wrote is shown with `components/ui/markdown.tsx`: no raw HTML, no images, links only to `http`, `https` and `mailto`.
- A form takes an Effect schema as `validators.onSubmit` (`schemas/`, through `Schema.standardSchemaV1`) and shows each error under its field (`lib/form-field.ts`, `components/ui/field-error.tsx`). A failure from the server is a toast (`sonner`, `<Toaster />` in `routes/__root.tsx`): each mutation has `onError: toastFailure`, and the text is fixed per failure code (`lib/failure-text.ts`), never the server's own message.
- The "agent connected" line (`HelperStatus`) belongs to the home page and to Sessions the Helper runs, not to a Session started by hand. It also says which job kinds a connected Helper's `elise` is too old for.
- A Session page reads one query. The WebSocket only says "changed", and `useSessionLine` then reloads that query.
- No component tests (spec #815): check a screen in the browser.
- After a change to `wrangler.jsonc`, run `pnpm cf-typegen`.
