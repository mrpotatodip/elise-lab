-- The disabled row with key team frees the name Team. It stays off sale.
UPDATE "platform_master_plans" SET "label" = 'Hosted Team', "updated_at" = now() WHERE "key" = 'team';--> statement-breakpoint
-- The Plan with key runner is now Team: $12 a month or $120 a year for 20 people, with no Lifetime. A Stripe price cannot change its amount, so the old $35 price IDs are cleared here. Until the operator puts the new IDs on the row, a checkout is refused.
UPDATE "platform_master_plans" SET "label" = 'Team', "monthly_price_usd" = 12.00, "yearly_price_usd" = 120.00, "lifetime_price_usd" = NULL, "stripe_price_id" = NULL, "stripe_yearly_price_id" = NULL, "stripe_lifetime_price_id" = NULL, "updated_at" = now() WHERE "key" = 'runner';--> statement-breakpoint
-- Starter (key solo) is no longer sold. Its prices and Stripe price IDs stay, so an Account that holds it keeps it and the webhook still knows it.
UPDATE "platform_master_plans" SET "enabled" = false, "updated_at" = now() WHERE "key" = 'solo';
