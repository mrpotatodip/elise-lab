ALTER TABLE "scans" ADD COLUMN "kind" text DEFAULT 'full' NOT NULL;--> statement-breakpoint
ALTER TABLE "scans" ADD CONSTRAINT "scans_kind" CHECK ("scans"."kind" in ('full', 'diff'));