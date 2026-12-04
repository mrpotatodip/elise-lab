-- The Plan with key solo is now Starter and holds 3 people. Its key, prices and Stripe price IDs stay, and current subscribers get the new cap through the row. It has no Lifetime: with no lifetime price on the row, none is offered or sold.
UPDATE "platform_master_plans" SET "label" = 'Starter', "max_members" = 3, "lifetime_price_usd" = NULL, "updated_at" = now() WHERE "key" = 'solo';--> statement-breakpoint
-- The older Plan with key starter frees the name. It stays off sale, and an Account that holds it keeps it.
UPDATE "platform_master_plans" SET "label" = 'Duo', "enabled" = false, "updated_at" = now() WHERE "key" = 'starter';
