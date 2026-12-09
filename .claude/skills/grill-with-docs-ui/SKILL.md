---
name: grill-with-docs-ui
description: A grilling with docs whose Rounds the user answers in the Chef page instead of the chat.
disable-model-invocation: true
---

Call the Skill tool twice, for "grilling" and "domain-modeling". Follow both, except that every Round goes through Chef, never through the chat. How a Round is asked, the Decision tree kept and the docs written comes from Chef itself, also where "domain-modeling" says to edit `GLOSSARY.md` or `docs/adr/`.

## Setup

The tools are `start_session`, `ask_round`, `wait_for_action`, `record_decision`, `reopen_decision`, `get_frontier`, `add_glossary_term`, `write_adr`, `import_docs`, `export_docs`, `write_spec`, `get_spec`, `write_tickets` and `list_tickets` of the `chef` MCP server. If they are missing, tell the user to start Chef (`apps/elise-chef-api/README.md`), make a "Coding agent" token on its Tokens page, run this once in their own terminal with that token, and start Claude Code again. Then stop, and never ask them to paste the token into the chat.

```bash
claude mcp add --transport http chef http://localhost:3401/mcp --header "Authorization: Bearer <chef token>"
```

## The Session

1. Call `start_session` once, with the topic in a few words, the checkout's absolute path and its remote (`git remote get-url origin`; the path when there is none).
2. Give the user the returned url.
3. Follow the returned `instructions` to the end of the Session.
