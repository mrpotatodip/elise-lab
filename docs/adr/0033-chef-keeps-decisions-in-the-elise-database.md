---
status: accepted
---

> Changed by ADR 0035 (2026-12-10): a Session has no Codebase, the helper runs in a scratch folder, and Export and Import give way to `elise chef pull`. Read the Codebase, Export and Import parts below with that in mind.

# Chef: hosted planning, Claude Code on the owner's Mac through `elise chef`

Agreed 2026-12-09 in a grilling Session; replaces ADR 0032. Chef is the owner's own planning tool. The owner answers a Session's Rounds in a web page, and Chef keeps the Sessions, Rounds, Answers, Decisions, ADRs, glossary terms, the Spec and its Tickets. Chef lives in this monorepo and keeps its records in the EliseLAB Neon database, in tables named `chef_*` (a new table group). It never changes how EliseLAB works: EliseLAB's own specs stay GitHub issues.

## The shape

- **`apps/elise-chef-api`** is a Cloudflare Worker: an Effect HttpApi, an MCP endpoint and two kinds of Durable Object. One per Session holds the open lines to the page; one per Helper holds the line to that Mac, so a job can be handed over before a Session's object exists.
- **`apps/elise-chef-web`** is TanStack Start on Workers, behind Cloudflare Access. Only the owner signs in.
- **`elise chef`**, a hidden command in the Elise CLI (`apps/elise-runner-cli`), is the helper on the owner's Mac:
  - `elise chef login` stores a Chef token in its own keychain entry.
  - `elise chef install` adds a launch agent.
  - `elise chef run` keeps a WebSocket to Chef that reconnects on its own. When the owner starts a Session or presses a button, it starts `claude` in the chosen checkout. Each Session has one Claude session, continued with `--resume` for each Round.
- **The model runs in Claude Code on the owner's plan.** Chef never calls a model and holds no model key.
- **Agents started by hand** reach the same tools over MCP with a Chef token.

## Records

- Chef holds ADRs and glossary terms. A Codebase's `docs/adr/` and `GLOSSARY.md` files are Exports that the agent writes; each Codebase's existing files are Imported once.
- The Spec and its Tickets live only in Chef, not as GitHub issues. Coding agents read them and report Ticket status over MCP.
- Chef holds no GitHub credential.

## Considered options

- Files under `.grill/` and a local file watcher (ADR 0032): rejected because it works only for Claude Code started by hand, which is too much friction.
- Chef calls the model itself (TanStack AI and an API key): rejected because it means a second AI bill and shallower code lookups than an agent in a real checkout.
- A separate Node helper using Sandcastle, or Kody-style `connect`: rejected in favour of the Elise CLI, which is already installed, signed in, and already starts `claude` with the owner's login.
- A separate repo and database for Chef: rejected by the owner.
- GitHub issues for the Spec and Tickets: rejected so that Chef keeps the whole plan in one place and needs no GitHub access.

## Consequences

- Sessions run only while the owner's Mac is on and `elise chef run` is connected; otherwise the page says no agent is connected and its buttons are greyed out.
- Chef code ships hidden in Runner releases and follows the Runner's rules: `/code-review` before merge, and a release to update it.
- Chef tables have an owner and no `tenant_id`, so ADR 0027's row-level security does not apply. A Chef migration is a live EliseLAB migration: rehearse it, then ask first.
- An edit made straight in an Exported file is overwritten by the next Export.
- A Ticket is done only when an agent reports it; Chef does not watch GitHub.
