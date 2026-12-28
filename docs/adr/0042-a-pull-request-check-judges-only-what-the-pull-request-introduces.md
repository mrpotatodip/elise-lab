---
status: accepted
---

# A pull request check judges only what the pull request introduces

Built in spec #1150 for TanStack Source. A person who wanted a pull request checked had to ask for a Scan by hand, and nothing stopped the merge while the answer was missing or bad. A full Scan on every push is too slow and costly on the person's own Claude plan.

## Decision

- An admin installs the Elise app on TanStack Source. One install belongs to one Account. Elise stores install IDs and asks for no access to code: the Runner clones with the person's own git login (ADR 0008).
- A Runner owner turns the check on per Repo and picks one of their Runners. Every automatic Scan is that owner's (ADR 0037). The Budget cap is at most $24.
- A pull request starts a **diff Scan**: the changed code with its callers and callees. Its Findings add nothing to a Branch or History and count toward no Verdict.
- A draft starts nothing. A new head or a new base stops the earlier Scan. Closing the pull request stops it, and a late event never reopens it.
- A fork's pull request is never scanned, not even by hand. The Runner would diff against a base branch name read from the fork's own clone, which the fork's author controls, so the diff could be empty and pass. Its status is failure.
- The status is judged over **introduced Findings** only, with the Verdict's limits (ADR 0003). Elise's code decides what is introduced from the changed line numbers and each Finding's attack path. The Agent is not asked.
- An unproven introduced Finding estimated above low fails the status until a person decides it. A false positive or an unexpired accepted risk updates the status without a new Scan.
- A failed, stopped or partial Scan fails the status. Unread code never passes.
- The card shows the state and counts, never a title, location or code.

## Considered options

- Judge every Finding the Scan saw: rejected, an old problem would block unrelated work.
- Compare against a Scan of the base: rejected, fingerprints do not match reliably between Scans (ADR 0004), and it costs a second Scan.
- Let a Scan of a fork's pull request start by hand: rejected for the reason above, until the Runner can diff against the base Repo.
- Pass a pull request when the changed lines are unknown: rejected, the status fails.

## Consequences

- A change near an old problem can block until a person records a decision.
- A step the Agent leaves out of an attack path means that Finding does not block. A Finding with no location never blocks.
- Source sends no webhook when the base moves, so a cron reads the base every five minutes and a pass can stand that long, or longer while more pull requests are open than one run takes.
- Each recheck does a limited amount of work (#1250). The five-minute base recheck takes 100 pull requests and starts none after 3 minutes, so it is over before the next run. The daily status recheck takes 300 and starts none after 10 minutes. A Worker's cron run ends after 15 minutes and 10,000 outgoing requests. A run takes the longest unchecked first and gives every Account its first pull request before any Account its second. It skips a closed pull request, a check that is off, a removed Runner and a removed install.
- Source cancels a webhook after 10 seconds, so the engine answers within 8 and finishes the work afterwards.
- "Untrusted only", which scans only authors without write access, is not built (#1160): we found no way to read write access from the app.
