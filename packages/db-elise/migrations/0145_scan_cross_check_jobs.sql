CREATE TABLE "scan_cross_check_jobs" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"runner_id" uuid NOT NULL,
	"state" text DEFAULT 'queued' NOT NULL,
	"payload_json" text NOT NULL,
	"claimed_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "scan_cross_check_jobs_state" CHECK ("scan_cross_check_jobs"."state" in ('queued', 'claimed', 'succeeded', 'failed', 'cancelled'))
);
--> statement-breakpoint
ALTER TABLE "scan_cross_check_jobs" ADD CONSTRAINT "scan_cross_check_jobs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scan_cross_check_jobs" ADD CONSTRAINT "scan_cross_check_jobs_project_id_tenant_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."tenant_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scan_cross_check_jobs" ADD CONSTRAINT "scan_cross_check_jobs_runner_id_tenant_runners_id_fk" FOREIGN KEY ("runner_id") REFERENCES "public"."tenant_runners"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_scan_cross_check_jobs_runner_state" ON "scan_cross_check_jobs" USING btree ("runner_id","state");--> statement-breakpoint
-- Same tenant isolation as scan_runner_jobs: a role without BYPASSRLS (elise_app) sees and writes only the rows of the Tenant named by app.tenant_id.
ALTER TABLE "scan_cross_check_jobs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "scan_cross_check_jobs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "scan_cross_check_jobs"
  USING ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);