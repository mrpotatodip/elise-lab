ALTER TABLE "scan_cross_check_jobs" ADD COLUMN "reason" text;--> statement-breakpoint
ALTER TABLE "scan_cross_check_verdicts" ADD COLUMN "fingerprint_hmac" text;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_scan_cross_check_jobs_active_project" ON "scan_cross_check_jobs" USING btree ("project_id") WHERE "scan_cross_check_jobs"."state" in ('queued', 'claimed');