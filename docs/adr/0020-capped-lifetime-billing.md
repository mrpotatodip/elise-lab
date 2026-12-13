---
status: accepted
---

# Lifetime is a capped Billing interval, not a Plan

Changed 2026-12-13 (ADR 0030): Business is now Team at $12 a month, so its $699 lifetime price is off the row and no Plan has one. The code stays; a sale needs a new price.

Changed 2026-12-04 (ADR 0030): Solo, to be relabelled Starter with 3 members, gets no Lifetime, because $149 is only about 25 months of its price. Business Lifetime stays off sale while monthly and yearly are tested. The rest of this record is as agreed 2026-11-30.

Agreed 2026-11-30; the engine is built (#549), and it is not on sale until a Plan has its Stripe lifetime price ID. We want money up front and an easy first purchase while nobody pays yet, so Solo ($149) and Business ($699, 20 members) can be bought once. Lifetime is a third Billing interval on those two Plans, at most 100 active across both. It covers the Plan's normal dashboard features with a member cap that never goes down, and never AI usage, hosted scans or a future paid add-on, because we must not owe a cost that repeats. The promise cannot be taken back from people who bought it, so no sale happens before Anthropic has answered whether the Runner may use a customer's subscription, one real card payment and refund has worked, and a lawyer has checked the lifetime terms.

## Considered options

- Lifetime at $149 for 50 members: rejected, because it costs about 4 months of the $35 monthly price and holds more people than that price, so nobody would subscribe.
- A separate lifetime Plan for each size: rejected, because it duplicates Plans that give the same thing.

## Consequences

- A full refund is allowed for 14 days and frees the place. Two payments racing for the last place are both honoured.
- A full refund, or a dispute that holds the money or was lost, revokes a Lifetime. An inquiry (`warning_*`) and a won or prevented dispute do not. The webhook hears this from refund and dispute events. Each one names the PaymentIntent, and the engine reads that payment fresh from Stripe before it decides.
- Places are counted when a Lifetime checkout opens, not when it is paid. The checkout stays payable for one hour (`STRIPE_LIFETIME_SESSION_SECONDS`), so only checkouts opened in the last hour can still pay after their count. That keeps any overshoot of the 100 small.
- A lifetime holder has no in-app Plan change; the Solo to Business upgrade ($550) is done by hand.
- Lifetime is not transferable to another Account.
- If we shut the product down we give 90 days' notice. A purchase less than 24 months old gets back the unused share of 24 months (18/24 after 6 months). A lawyer checks the wording.
