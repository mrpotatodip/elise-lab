CREATE TABLE "scan_cross_check_verdicts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"repo_id" uuid NOT NULL,
	"fingerprint" text NOT NULL,
	"verdict" text NOT NULL,
	"citations_json" text NOT NULL,
	"note" text,
	"commits_json" jsonb NOT NULL,
	"judged_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "scan_cross_check_verdicts_verdict" CHECK ("scan_cross_check_verdicts"."verdict" in ('confirmed', 'mitigated', 'unverified'))
);
--> statement-breakpoint
ALTER TABLE "scan_cross_check_verdicts" ADD CONSTRAINT "scan_cross_check_verdicts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scan_cross_check_verdicts" ADD CONSTRAINT "scan_cross_check_verdicts_repo_tenant_fk" FOREIGN KEY ("repo_id","tenant_id") REFERENCES "public"."scan_repos"("id","tenant_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_scan_cross_check_verdicts_finding" ON "scan_cross_check_verdicts" USING btree ("tenant_id","repo_id","fingerprint");--> statement-breakpoint
-- Same tenant isolation as scan_signals: a role without BYPASSRLS (elise_app) sees and writes only the rows of the Tenant named by app.tenant_id.
ALTER TABLE "scan_cross_check_verdicts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "scan_cross_check_verdicts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "scan_cross_check_verdicts"
  USING ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);