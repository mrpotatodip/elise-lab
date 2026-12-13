---
name: implement-spec-ui
description: Build a Spec and its Tickets held in Chef.
disable-model-invocation: true
---

Build a Chef Spec the way `/implement-spec` builds a GitHub one: read [`../implement-spec/SKILL.md`](../implement-spec/SKILL.md) and follow it, with Chef as the issue tracker and the changes below.

## Chef

The user gives a Session's url or id (the id is the url's last part). The tools are `get_spec`, `list_tickets`, `start_ticket` and `finish_ticket` of the `chef` MCP server; without them, set Chef up as `/grill-with-docs-ui` says and stop. A subagent may lack the MCP server, so you make every Chef call and pass on what it returns.

## What differs

- **Read.** `get_spec` gives the Spec and its Decisions, each with the user's Answer, note and Round comment. `list_tickets` gives the Tickets. If `understood` is false or a Ticket is `affected`, tell the user and wait.
- **Frontier.** The Tickets marked `ready`. Build them at the same time, up to the limit `/implement-spec` sets, and call `list_tickets` again after each one is done.
- **Implementers.** `start_ticket` with the branch before you start one. Give it the Ticket's description and acceptance criteria, and each of the Ticket's Decisions in full (title, Answer, note, comment). It reports each criterion as met or not.
- **Review.** Before a Ticket is merged, and again in the final review of the pull request, check the diff against each of the Ticket's Decisions as well as its criteria. A diff that goes against a Decision is a finding.
- **Report.** `finish_ticket` with every criterion: `in_review` when the implementer reports, `done` once it is merged into the integration branch and holds up in review. An unmet criterion leaves the Ticket not done: fix it or tell the user. When the pull request exists, `finish_ticket` again with `pullRequest` for each Ticket.

The goal is every Ticket `done` and one pull request that agrees with the Decisions.
