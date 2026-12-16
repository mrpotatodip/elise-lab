---
status: accepted
---

# Free for the owner, Team for the people

Agreed 2026-12-16; built in spec #991, live once that release is deployed. It changes the limits of Free in ADR 0030. Nobody pays yet, so a person working alone should be able to use Elise on all their computers for free. A second person who wants to start Scans is the reason to buy Team. Scans run on the customer's own computer and AI login, so a Free Scan costs us under one cent in database time.

## Decision

- Every Account has one **Account owner**: the person who signed up and created it. Only the owner pays: checkout, the Billing portal, a Plan change and a cancel are refused for anyone else, admins included.
- The owner can transfer ownership to any member of the Account. The owner starts the transfer, and the chosen member must accept it. The new owner becomes an admin if they were not one, and the old owner stays an admin. The Subscription belongs to the Account, so it keeps running on the old owner's card until the new owner replaces the card in the Billing portal. The owner cannot leave the Account before transferring ownership. Member removal (#963) must refuse to remove the owner.
- On Free, only the owner starts Scans. The limit is 5 succeeded Scans a UTC day, with no monthly limit. A queued or running Scan holds one of the 5 until it ends. A failed or Stopped Scan does not count. The limit of 10 Scan starts a day is removed.
- Free holds up to 10 listed Repos and 10 Runners. An Account already above either limit, such as one whose Team ended, keeps what it has but cannot add more. The pick of one Repo and one Runner is removed.
- When a Team plan ends, the Account moves to Free and nothing is deleted. Its members still read every Report, Finding and file. Only the owner starts Scans, under the Free limit, and nobody can be invited or join.
- Team stays at $12 a month or $120 a year for up to 20 members, with no Scan limit, 200 Repos and no Runner limit.
- `MAX_ACTIVE_SCANS`, the Runner Scans live at once in one Account, becomes 10 on Team and stays 3 on Free.
- Unchanged from ADR 0030: 3 saved zips on Free, every Finding, fix and Report shown on every Plan, and the operator's pause for new Free Accounts.
- The operator moves Neon to its paid plan once a month's use reaches 60 of the free plan's 100 CU-hours. Running out would stop the database for every Account, paying ones included.

## Considered options

- 10 succeeded Scans a month, or 10 Scan starts a day: rejected for 5 succeeded Scans a day, so a person who fixes and rescans does not run out mid-week.
- Keep 10 starts a day beside the 5 succeeded Scans: rejected for one limit that is easy to explain. The cost is that a Runner whose Scans keep failing can retry all day; the 3 live Scans per Account slow it down, and the operator watches Neon's use.
- Give an ended Team 5 succeeded Scans a month for its admins: rejected. Only the owner scans, so a team cannot pay once, cancel and keep scanning together for free.
- Make the person who paid the owner: rejected for the person who signed up, because a Free Account that never paid still needs an owner, and the payer is not recorded today. Because only the owner can pay, the two are always the same person.
- No limit on Runners: rejected for a published limit of 10, which stops a script from pairing thousands.

## Consequences

- A migration adds the owner to every Account, filled from the person who signed up. Existing paid Accounts and grants get the same.
- The dashboard shows "3 of 5 free Scans left today" and loses the pick screen. Its route is removed after the new dashboard is live; `tenants.free_repo_id` and `free_runner_id` stay until a later cleanup.
- Release order: engine and database, then dashboard, then the site and terms, so the site never promises a rule that is not live.
- Check after 6 weeks: 10 new Accounts finish a Scan, 5 scan again in a later week, and 3 pay for Team. Few finished Scans means the setup needs work, not the price.
