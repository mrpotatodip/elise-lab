ALTER TABLE "scans" ADD COLUMN "verify_only" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "scans" ADD COLUMN "fix_check_answers" jsonb;