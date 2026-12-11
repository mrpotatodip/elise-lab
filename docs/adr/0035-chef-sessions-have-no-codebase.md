---
status: accepted
---

# Chef: a Session has no Codebase; `elise chef pull` writes its docs into a checkout

Agreed 2026-12-10 in a grilling Session; changes ADR 0033. A Chef Session starts as an idea dump: the owner types the idea, Chef derives the title, and the Session belongs to no source tree. When the plan is needed in a checkout, the owner runs `elise chef pull <session>` there.

## What changes from ADR 0033

- A Session has no Codebase, remote or path. The helper no longer reports git checkouts. It runs `claude` in a scratch folder of its own, `<scratch root>/<Session id>` (mode 0700), with Read, Glob and Grep and Chef's tools, and no Write or Edit.
- The Export and Import buttons, `export_docs`, `POST /import` and the agent writing repo files are removed. Chef holds ADRs and glossary terms without file numbers or paths.
- `elise chef pull <session>`, run inside a checkout, writes the Session's ADRs, glossary terms, Spec and Tickets there as files. It numbers ADRs from the checkout's `docs/adr/`, puts glossary terms in the root `GLOSSARY.md` or the named Context, never overwrites a file an earlier Pull wrote, and opens no GitHub issues.

Everything else in ADR 0033 stands: Neon `chef_*` tables, the Worker and Durable Objects, the model running in Claude Code on the owner's plan, and the Spec and Tickets living only in Chef.

## Considered options

- Keep the Codebase optional (tickets #839–#841 as first written): rejected because two kinds of Session mean two sets of rules, and the owner wants to start with the idea, not a checkout.
- Attach an idea Session to a Codebase later: rejected; Pull covers it, and moving a Session between folders would lose Claude's per-folder conversation.
- Cloudflare Artifacts (a Git repo per Session): set aside by the owner on 2026-12-10.

## Consequences

- The agent in a Session cannot read code. A plan that depends on the code is grilled in the terminal with `/grill-with-docs`, not in Chef.
- ADR numbers and the glossary's place are decided when Pulling, not when grilling. A Session's ADRs have no number until then.
- Pulling is one-way: an edit in a pulled file is never sent back to Chef, and a later Pull skips that file rather than overwriting it.
- The helper protocol number goes up; an older `elise` is refused with the existing "too old" text.
- Tickets #839, #840, #841 and #843 build this; #842 (attach later) is closed.
