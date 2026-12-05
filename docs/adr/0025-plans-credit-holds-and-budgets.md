# Plans, credit holds and budgets

How the engine decides whether an Account may start a Scan, what a Scan takes from the credit balance, and how a Stripe event changes a Plan. Terms: `apps/elise-engine-api/GLOSSARY.md` (Account, Plan, Subscription, Trial, Included credit, Key source, Budget cap, Monthly budget, Budget allowance, Runner, Stopped Scan, Lifetime). Profiles and Budget caps are in ADR 0006, Lifetime payments in ADR 0020, the `withTenant` transaction in ADR 0027 and audit rows in ADR 0023.

## The credit ledger

**The balance is a sum.** `tenant_credit_ledger` only grows. The balance is the sum of its signed rows: grants and top-ups add, holds and charges take away. A live Scan's hold is part of the sum, so the balance never offers credit that a live Scan may still spend.

**Every write that depends on the balance locks the Account row first.** The hold, the settle and the renewal read the balance with `FOR UPDATE` on the `tenants` row. Two Scans, or a Scan and a renewal, cannot both read the same balance and both act on it.

**A Scan holds once.** Its hold is its Budget cap times the Plan's markup. A second hold for the same Scan finds the first one and takes nothing. A unique index on the Scan and the entry kind backs this.

**A Scan settles once, in one row.** The settle row gives the hold back and takes the charge in one amount. A second settle for the same Scan writes nothing. A Scan with no hold takes nothing.

**A top-up and a renewal are keyed by their Stripe ID.** A repeated webhook finds the key and adds nothing. A top-up is never held back by the carry cap.

**A renewal never pushes the balance past the Plan's carry cap, and never takes credit away.** It adds the grant or the room left under the cap, whichever is smaller, and never less than zero. A Plan with no cap gets the whole grant.

**A renewal that the cap leaves nothing for still writes a zero grant.** The row holds the invoice's key. Without it, a webhook repeated after the customer spent some credit would find room under the cap and add credit no payment covered.

**The engine sends each Profile's hold.** `GET /usage/credit` returns the hold next to each cap. The markup is not in the contracts, so the dashboard cannot work the hold out itself.

## Who may start a Scan

**The Plan decides the key.** A Plan whose Key source is `platform` runs on the platform's key and holds credit. A Plan whose Key source is `account` needs the Account's own key (`OWN_KEY_REQUIRED`) and holds none. A Runner Scan uses neither key. An Account with no Plan uses its own key when it has one; #605 decides whether that rule stays.

**A Scan on the platform's key needs a Plan, whatever `BILLING_ENFORCED` says.** That is the Scan that costs EliseLAB money. `BILLING_ENFORCED` is a wider rule that also covers own-key Scans, and it is off; #605 decides it.

**A Runner Scan needs a Plan or a Trial.** An Account with neither starts its Trial with its first Runner Scan.

**A Plan with no hosted Scans refuses a cloud Scan.** The check reads the Plan's `hosted_scans_allowed`, not its Key source. Business runs on the Account's own key, so a check on the Key source alone would let a cloud Scan through on that key.

**A past-due Plan keeps working for 7 days** (`BILLING_PAST_DUE_GRACE_MS`). The days count from `past_due_since`, which the webhook sets the first time Stripe reports `past_due` and keeps until the status changes. An `unpaid` Plan is refused with `PAYMENT_FAILED`. A `canceled` or `incomplete` Plan counts as no Plan: refused with `NO_ACTIVE_PLAN` when billing is enforced, allowed when it is not. The grace ends at exactly 7 days: a Plan past due for 7 days is already refused.

**The month is the UTC calendar month.** Every Account rolls over at the same moment: the Plan's Scan allowance, the Monthly budget and the month's spend.

## The Trial

**The Trial's limits are those of the `TRIAL_PLAN_KEY` Plan row**, read whether or not that Plan is on sale.

**A Subscription of any status wins over the Trial,** running or used up. Buying a Plan replaces the Trial.

**A Trial reads as `active` even after it ends.** `scanBlockOf` alone judges its end date, and an ended Trial is refused whatever `BILLING_ENFORCED` says. A Trial ends at the exact instant of its end date: at that instant it is already ended.

**Two Scan requests at once start one Trial.** The start is one conditional `UPDATE`: it sets the end date only when none is set and the Account has no Subscription.

## Seats

**Seats are people plus waiting invites.** A waiting invite is one not accepted, not revoked and not expired. The Plan page, the invite limit, Checkout and a Plan change all count the same way.

**An invite is refused when the seats already fill the Plan.** Checkout and a Plan change are refused when the seats are more than the target Plan holds. A running Trial holds what its Plan row holds. An Account with no Plan and no running Trial has no cap.

## The Monthly budget

**The Monthly budget is checked only once an admin has set one.** On a platform-key Plan it counts in credit dollars, the cost times the markup. A Scan on the Account's own key pays for itself, so only a budget set on purpose can stop it.

**A live Scan's Budget cap counts as spent.** A live Scan may still spend up to its cap, so a new Scan is checked against the month's spend, plus the cap of each live Scan of the Account, plus its own cap.

**A budget is at most the Budget allowance and at least what the month has committed.** Committed is the month's spend plus the caps of live Scans, so a change never leaves the Account below money it already owes. Clearing the budget goes back to the default (the Plan's Included credit, or `MONTHLY_BUDGET_USD` with no Plan), which must pass the same two bounds. An allowance lowered later also caps a budget set before it.

**A budget change writes its Audit trail row in the same transaction** (ADR 0023).

## Starting a Scan: the hold

**The checks read the balance without the lock, and the hold takes it under the lock.** A Scan that passed the checks can still lose the race to another Scan of the same Account. Its hold is refused with `INSUFFICIENT_CREDIT` and it never starts.

**The Scan row and its hold commit in one transaction.** `POST /scans` runs the checks, the row and the hold in one `withTenant` transaction. A refusal after the row is written leaves no row and no hold.

**The Workflow starts after that commit.** It reads the Scan row and its hold on its own connection, so it cannot start before they exist. A resumed Scan follows the same order.

**A Scan whose Workflow will not start is abandoned.** A second transaction marks it failed and gives its hold back with no charge. No Workflow will ever settle it, so nothing else would release the hold.

## Runner Scans are never billed

**A Runner Scan takes no credit.** It holds nothing and settles nothing, and its Key source is `account`, because it runs on the person's own Claude.

**A Runner Scan's cost is an estimate for the person to read.** It is the agent's own figure at API prices, with no markup. The month's spend and the Plan's Scan allowance leave Runner Scans out, so they never use up the allowance or the Monthly budget.

## Ending a Scan: the settle

**The Workflow settles a platform-key Scan when it ends.** A Scan on the Account's own key is not settled. An Account with no Plan at that moment is not settled either.

**The markup is the Plan's at settle time.** A Plan changed while a Scan ran charges the new markup.

**A failed Scan that the meter never read is free.** It spent nothing, so its whole hold comes back.

**A succeeded Scan with no cost is not settled.** Its hold stays and the error is logged. Charging it nothing would give the work away, so the meter has to be fixed.

**The Stop settles a Stopped Scan** with the cost metered up to the stop. The Workflow leaves a Stopped Scan alone, so it cannot settle it first with a lower cost.

**Any other Scan settles on the end state stored on its row.** A Scan recorded as succeeded is never settled as failed because a later step threw. A row that has not ended takes the Workflow's status, or failed when the Stop settles it.

**A settle failure in the Workflow is logged, never thrown.** The Scan's result stands, and its hold stays on the ledger, where it can be found.

## Subscriptions from Stripe

**The webhook reads the subscription fresh from Stripe.** It takes the subscription's ID from the event and reads its status, price and period from Stripe, so a late or repeated event writes the state Stripe holds now.

**A live Subscription stays the Account's Plan.** A stored row that is `active`, `past_due` or `unpaid` is not replaced by an event for a different Stripe subscription. A `canceled` event for a different subscription never replaces the stored row.
