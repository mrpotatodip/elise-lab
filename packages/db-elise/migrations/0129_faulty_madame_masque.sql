ALTER TABLE "scans" ADD COLUMN "fix_check_of" text;--> statement-breakpoint
ALTER TABLE "scans" ADD COLUMN "fix_check_problems" jsonb;--> statement-breakpoint
ALTER TABLE "scans" ADD CONSTRAINT "scans_fix_check_tenant_fk" FOREIGN KEY ("fix_check_of","tenant_id") REFERENCES "public"."scans"("id","tenant_id") ON DELETE no action ON UPDATE no action;