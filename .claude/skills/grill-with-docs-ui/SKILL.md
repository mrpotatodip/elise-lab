---
name: grill-with-docs-ui
description: A grilling with docs whose Rounds the user answers in the Chef page instead of the chat.
disable-model-invocation: true
---

Call the Skill tool twice, for "grilling" and "domain-modeling". Follow both, except that every Round goes through Chef, never through the chat.

## Setup

The tools are `start_session`, `ask_round`, `record_decision`, `reopen_decision`, `get_frontier`, `add_glossary_term`, `write_adr` and `export_docs` of the `chef` MCP server. If they are missing, tell the user to start Chef (`apps/elise-chef-api/README.md`) and to run this once, then stop:

```bash
claude mcp add --transport http chef http://localhost:3401/mcp
```

## The Session

1. Call `start_session` once, with the topic in a few words, the checkout's absolute path and its remote (`git remote get-url origin`; the path when there is none).
2. Give the user the returned url.

## Each Round

- Call `ask_round` with `questions`: `id` (Q1, Q2, ... numbered across the whole Session; a Deferred Question keeps its id), `title`, `body` (the choices and what they cost) and `recommendation` (worded so that "yes" accepts it). Don't repeat the Questions in the chat.
- While the result's `status` is `waiting`, call `ask_round` again with only `sessionId` and `round`. Never answer for the user, and never give up waiting.
- `accept` settles the Decision as you recommended. `own` settles it as the user's `text` says. `defer` leaves it open: ask that Question again in the next Round without being told.
- Read every `note` and the Round's `comment` before you write the next Round.

## The Decision tree

Chef keeps the tree and the user watches it. A Decision's id is the id of its Question.

- After each Round, call `record_decision` for each Decision with the ids it depends on (`dependsOn`, `[]` for none). Record the ones you can already see coming too, before you ask them.
- Before you write a Round, call `get_frontier`, even after a wait: the user can reopen a Decision in the page. Ask what is on `frontier`, and ask each Decision on `toCheck` again with its old `answer.text` as the recommendation.
- When something shows a settled Decision was wrong, call `reopen_decision` with the reason.

## Docs

Chef is the record of the glossary and the ADRs. Where "domain-modeling" says to edit `GLOSSARY.md` or `docs/adr/`, call Chef instead:

- A resolved term: `add_glossary_term`, with the Context it belongs to. Use the Context names of the checkout's `GLOSSARY-MAP.md`, and give `contextPath` and `contextDescription` from it.
- A settled Decision that passes the three ADR tests: `write_adr` with its id.
- Then, and after any later change: `export_docs`, and write each file at its `path` in the checkout. If a file there holds ADRs or terms the Export lacks, it was never Imported: leave it as it is and tell the user.

When `frontier` and `toCheck` are both empty, ask in the chat whether you have reached a shared understanding. A reopened Decision takes that back until both are empty again.
