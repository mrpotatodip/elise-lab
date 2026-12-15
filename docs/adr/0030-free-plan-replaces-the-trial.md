---
status: accepted
---

# The Free Plan replaces the Trial

Changed 2026-12-16, not built yet: ADR 0041 replaces the limits of Free. Only the Account owner starts Scans, 5 succeeded a day, with 10 Repos and 10 Runners.

Changed 2026-12-13: Free runs 5 succeeded Scans a month, not 3; its other limits stay. One paid Plan is sold beside it, Team (key `runner`, Business before), at $12 a month or $120 a year for up to 20 members, because two offers are easier to explain than three. Starter (`solo`) is no longer sold, and an Account that holds it keeps it. Scans run on the customer's own computer and AI login, so our cost for a Team Account is a few dollars a month at most. A Free Account costs us mostly its Runner's requests for work, not its Scans. The rest of this record is as agreed 2026-12-04.

Agreed 2026-12-04; not built yet. Nobody pays yet, so finished Scans and word of mouth matter more than early payments. A person who gets busy during a 7-day Trial may never come back. Scans run on the person's own computer and AI login, so a free Account costs us little. An Account that is not paying and has no grant is therefore on Free, which does not expire: 1 member, 1 Repo, 1 Runner and 3 succeeded Scans a month, with every Finding, fix and Report shown.

## Considered options

- Keep the 7-day Trial, alone or beside Free: rejected, because one free offer is easier to explain. The cost is that nobody can try unlimited Scans before paying.
- Stop at 100 Free Accounts: rejected, because it could turn people away on the best launch day. The operator gets one email when 100 Free Accounts have finished a Scan, and can pause new ones. An Account that has finished a Scan stays on Free.
- Hide some Findings or fixes: rejected, because a useful Report is the best reason to recommend Elise.

## Consequences

- Nothing is deleted when a paid Subscription ends. An unpaid Account becomes Free only after Stripe ends its Subscription.
- The Plan `solo` is relabelled Starter and holds 3 members at the same price. The older `starter` Plan gets another label.
- An idle Runner must not wake the database, so a free Account with a Runner left on costs almost nothing.
- Release order: engine and database, then dashboard, then site and terms, then the Runner. The marketing site is not deployed before Free works live: migrations 0125 to 0127 applied, engine and dashboard deployed, and `FREE_PLAN` on.
- Free is announced only after Anthropic has answered whether the Runner may use a customer's subscription (#548), 3 strangers have finished a Scan without help, 8 of the last 10 real Scans succeeded and the new terms are reviewed.
