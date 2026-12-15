CREATE TABLE "tenant_owner_transfers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"from_party_id" uuid NOT NULL,
	"to_party_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"resolution" text,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tenant_owner_transfers_resolution" CHECK ("tenant_owner_transfers"."resolution" is null or "tenant_owner_transfers"."resolution" in ('accepted', 'declined', 'cancelled', 'replaced', 'expired'))
);
--> statement-breakpoint
ALTER TABLE "tenant_owner_transfers" ADD CONSTRAINT "tenant_owner_transfers_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant_owner_transfers" ADD CONSTRAINT "tenant_owner_transfers_from_party_id_party_persons_party_id_fk" FOREIGN KEY ("from_party_id") REFERENCES "public"."party_persons"("party_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant_owner_transfers" ADD CONSTRAINT "tenant_owner_transfers_to_party_id_party_persons_party_id_fk" FOREIGN KEY ("to_party_id") REFERENCES "public"."party_persons"("party_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_tenant_owner_transfers_waiting" ON "tenant_owner_transfers" USING btree ("tenant_id") WHERE "tenant_owner_transfers"."resolution" is null;--> statement-breakpoint
CREATE INDEX "idx_tenant_owner_transfers_tenant_id" ON "tenant_owner_transfers" USING btree ("tenant_id");--> statement-breakpoint
-- Row-level security like every Tenant table (see 0085): a role without BYPASSRLS sees only the rows of app.tenant_id.
ALTER TABLE "tenant_owner_transfers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenant_owner_transfers" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "tenant_owner_transfers"
  USING ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);