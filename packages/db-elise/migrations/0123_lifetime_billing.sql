CREATE TABLE "tenant_lifetime_purchases" (
	"payment_intent_id" text PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tenant_subscriptions" DROP CONSTRAINT "tenant_subscriptions_billing_interval";--> statement-breakpoint
ALTER TABLE "platform_master_plans" ADD COLUMN "lifetime_price_usd" numeric(10, 2);--> statement-breakpoint
ALTER TABLE "platform_master_plans" ADD COLUMN "stripe_lifetime_price_id" text;--> statement-breakpoint
ALTER TABLE "tenant_lifetime_purchases" ADD CONSTRAINT "tenant_lifetime_purchases_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant_lifetime_purchases" ADD CONSTRAINT "tenant_lifetime_purchases_plan_id_platform_master_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."platform_master_plans"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_tenant_lifetime_purchases_tenant_id" ON "tenant_lifetime_purchases" USING btree ("tenant_id");--> statement-breakpoint
ALTER TABLE "platform_master_plans" ADD CONSTRAINT "platform_master_plans_lifetime_price" CHECK ("platform_master_plans"."lifetime_price_usd" is null or "platform_master_plans"."lifetime_price_usd" >= 0);--> statement-breakpoint
ALTER TABLE "tenant_subscriptions" ADD CONSTRAINT "tenant_subscriptions_billing_interval" CHECK ("tenant_subscriptions"."billing_interval" is null or "tenant_subscriptions"."billing_interval" in ('month', 'year', 'lifetime'));--> statement-breakpoint
-- Same tenant isolation as tenant_subscriptions: a role without BYPASSRLS (elise_app) sees and writes only the rows of the Tenant named by app.tenant_id. The webhook and the count of places taken run as the owner.
ALTER TABLE "tenant_lifetime_purchases" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenant_lifetime_purchases" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "tenant_lifetime_purchases"
  USING ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
-- The display prices of a Lifetime. It goes on sale only when an operator sets stripe_lifetime_price_id.
UPDATE "platform_master_plans" SET "lifetime_price_usd" = 149 WHERE "key" = 'solo';--> statement-breakpoint
UPDATE "platform_master_plans" SET "lifetime_price_usd" = 699 WHERE "key" = 'runner';