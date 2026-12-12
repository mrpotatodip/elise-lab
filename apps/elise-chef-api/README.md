# elise-chef-api

Chef's Worker (spec #815, ADR 0033): MCP tools for the coding agent, an Effect HttpApi for the page, one Durable Object per Session and one per Helper. Words: `GLOSSARY.md`. Rules: `docs/standards/effect.md`, `docs/standards/contracts.md`, `docs/standards/database.md`. Not a product app, and not deployed: ask the owner first.

## Layout

- `src/index.ts`: the Worker. The default export is public and serves only `/mcp`, `/helper/line` and `/import`, each behind a Chef token: `/helper/line` takes only a `helper` token, `/mcp` and `/import` take either kind (the Helper's `claude` uses the Helper's). `ChefPageEntrypoint` serves the page routes and the Session's WebSocket, and only `elise-chef-web`'s service binding reaches it. Never add a page route to the default export: it has no sign-in.
- `src/app.ts`: `createChefApp(deps)` gives `{ mcp, page, importDocs, helperLine, helperMessage }`. `src/chef-env.ts` builds the deps from the Worker's bindings. Each request builds its own Effect web handler, so nothing is shared between two requests of a Worker.
- `src/mcp/mcp-tools.ts`: the MCP tools (`@effect/ai` `McpServer`). A new tool is a `Tool.make`, added to `chefToolkit`, with its handler in `chefToolHandlers`.
- `src/page/page-api.ts`: the page routes. Answers are `{ data, error }`.
- `src/modules/<name>/`: `*-services.ts` (the rules) and `*-queries.ts` (the database). Both return Effects.
- `src/modules/doc/utils/doc-files.ts`: the ADR, glossary and glossary map files of an Export (`export_docs`). `doc-parse.ts` next to it is the Import, its inverse: change both together.
- `src/line/`: the open lines. `deps.lines.changed(sessionId)` wakes a waiting `ask_round` and tells the page to read the Session again. `ChefHelperObject` holds a Mac's WebSocket; `deps.helpers.send` is the only way to that Mac.

## Actions, Spec and Tickets

A button (Make spec, Make tickets, Keep going) is `POST /sessions/:id/actions` and reaches only a waiting agent; nothing is queued (`modules/action/action-services.ts`).

- A Session the Helper runs: a connected Helper with no job running is the waiting agent, and the Action is a job with its own instructions. The Helper reports `job_done` or `job_failed`, and on each new connection the jobs it still runs.
- An agent started by hand: it waits only inside `wait_for_action`. The page offers the Action and takes it back when no call picks it up within `pickupMs`.

The owner can also add a Ticket by hand on a Session's page (`POST /sessions/:id/tickets`, `addTicketSvc`): no agent, nothing queued. It takes the next number, starts `open`, is marked `byHand`, and is refused with no Spec, an unknown Ticket to wait for, a loop or an unknown Decision. An agent that rewrites an open Ticket under the same number with `write_tickets` overwrites a by-hand one too.

Reopening a Decision takes the Shared understanding back, and in a Helper Session with no open Round starts the agent again. With that Mac off it only reopens: nothing is queued, and the next button's job names the reopened Decisions. A Spec revision keeps the Decisions it was written from; a started Ticket is "affected" when the latest revision answers one of its Decisions differently from the revision its text was written for. `/implement-spec-ui` builds the Tickets.

## Helper jobs

New Session in the page, and each submitted Round of such a Session, is a job (`modules/helper/helper-messages.ts`; the shape both sides test is `packages/contracts/fixtures/chef-helper/job.json`). A job carries the instructions (`modules/instructions/instructions-text.ts`, replaced per owner by a `chef_instructions` row, which the page's Instructions screen writes and removes), a message, the Session's checkout path, the Contexts' glossary paths and whether to resume. Chef sends none for a checkout the Mac no longer reports. Answers stay on the Session until a job ends well, and the next button's job carries them again. The Chef Session id is also the Claude session id. For such a Session `ask_round` answers `asked` and the agent ends its turn. A job is never queued: with no Helper connected, New Session and submit are refused.

The Helper's first message on a line is `{"type":"hello","protocol":N}` (`CHEF_PROTOCOL` in `core/src/chef/mod.rs`; shape and fixture `packages/contracts/fixtures/chef-helper/hello.json`). `ChefHelperObject` keeps N with the line; a Helper that sends none counts as protocol 1. `CHEF_JOB_NEEDS` in `@repo/contracts/chef` gives the lowest protocol each job kind needs: a Helper below it is refused that kind at once with "Your elise is too old for ...", nothing sent or queued, and the page shows the same text while the Helper is connected. Raise `CHEF_PROTOCOL` and add the kind to `CHEF_JOB_NEEDS` together.

The Helper is `apps/elise-runner-cli/core/src/chef/`. On the Mac, with a helper token copied: `pbpaste | elise chef login --url <Chef's address> [--dir <folder of checkouts>]`, then `elise chef run`, or `elise chef install` for a launch agent (`~/Library/Logs/elise-chef.log`). Without `--dir` it looks in `~/Dev`, `~/Developer`, `~/Projects`, `~/Code` and `~/src`.

The Helper's `claude` reads the checkout and writes only an Export's files in it: `docs/adr/NNNN-*.md`, `GLOSSARY-MAP.md`, the root `GLOSSARY.md` and the glossaries the job names, never a `CLAUDE.md` (`core/src/chef/claude.rs`). So a Context created during a job gets its glossary file written by a later job. Instructions replaced by a `chef_instructions` row have to say what to do with `export_docs`.

## Import

Chef writes no term or ADR, and gives no Export, until the Codebase's files are Imported, once. No MCP tool Imports: an agent could send part of the files and mark the Codebase Imported.

- "Import docs" in the Docs tab of a Session asks a connected Helper that reports the checkout. The Helper's own code, not `claude`, reads the files (`core/src/chef/docs.rs`). With none connected it is refused, never queued.
- Without a Helper, with Chef running, in your own terminal: `CHEF_TOKEN=<chef token> node apps/elise-chef-api/scripts/import-docs.mjs <checkout> [Chef's address]`. It posts to `/import`.

Both read every `docs/adr/NNNN-*.md`, `GLOSSARY-MAP.md` and the glossaries it lists (or the root `GLOSSARY.md`), and send nothing when a file leads outside the checkout's markdown, is over 256 KB, or they are over 768 KB together. Both test against `packages/contracts/fixtures/chef-import/checkout.json`: change them together. For a checkout with no docs, press "This Codebase has no docs".

An ADR keeps its number when its Decision writes it again. Until an Export has returned it, a new title renames its file; after that, a new title writes a new ADR with the next number and marks the old one `status: superseded by ADR-NNNN`, so no file is ever deleted.

An Import is refused whole when a file would not Export back unchanged, such as ADR frontmatter other than `status`, a term above the first `##` heading, or a glossary map with one Context. ADRs in a Context's own `docs/adr/` are not read.

## Run it

`.env.schema` in this folder names the three values (`docs/standards/env.md`). `pnpm db:target dev` writes `DATABASE_URL` into `.dev.vars` once that file exists. Then `pnpm --filter elise-chef-api dev` (port 3401) and `pnpm --filter elise-chef-web dev` (port 3400). By hand in Claude Code: make a "Coding agent" token on the page's Tokens screen, once run `claude mcp add --transport http chef http://localhost:3401/mcp --header "Authorization: Bearer <token>"`, then `/grill-with-docs-ui`.

## Tests

`src/__tests__/chef-session.ts` opens Chef on PGlite and gives `tool()` (MCP), `submit()` and `readSession()` (the page). Test behavior through those only.
