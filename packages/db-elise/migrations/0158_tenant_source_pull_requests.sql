CREATE TABLE "tenant_source_pull_scans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"install_id" text NOT NULL,
	"repo" text NOT NULL,
	"pr_number" integer NOT NULL,
	"head_sha" text NOT NULL,
	"base_ref" text NOT NULL,
	"scan_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tenant_source_repo_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"install_id" text NOT NULL,
	"repo" text NOT NULL,
	"runner_id" uuid NOT NULL,
	"owner_user_id" text NOT NULL,
	"budget_cap_usd" numeric(10, 2) DEFAULT '24.00' NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tenant_source_pull_scans" ADD CONSTRAINT "tenant_source_pull_scans_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant_source_pull_scans" ADD CONSTRAINT "tenant_source_pull_scans_scan_tenant_fk" FOREIGN KEY ("scan_id","tenant_id") REFERENCES "public"."scans"("id","tenant_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant_source_repo_checks" ADD CONSTRAINT "tenant_source_repo_checks_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant_source_repo_checks" ADD CONSTRAINT "tenant_source_repo_checks_runner_id_tenant_runners_id_fk" FOREIGN KEY ("runner_id") REFERENCES "public"."tenant_runners"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_tenant_source_pull_scans_head" ON "tenant_source_pull_scans" USING btree ("install_id","repo","pr_number","head_sha","base_ref");--> statement-breakpoint
CREATE INDEX "idx_tenant_source_pull_scans_pull" ON "tenant_source_pull_scans" USING btree ("install_id","repo","pr_number");--> statement-breakpoint
CREATE INDEX "idx_tenant_source_pull_scans_scan_id" ON "tenant_source_pull_scans" USING btree ("scan_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_tenant_source_repo_checks_repo" ON "tenant_source_repo_checks" USING btree ("tenant_id","install_id","repo");--> statement-breakpoint
CREATE INDEX "idx_tenant_source_repo_checks_runner_id" ON "tenant_source_repo_checks" USING btree ("runner_id");--> statement-breakpoint
ALTER TABLE "tenant_source_repo_checks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenant_source_repo_checks" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "tenant_source_repo_checks"
  USING ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "tenant_source_pull_scans" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenant_source_pull_scans" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "tenant_source_pull_scans"
  USING ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);