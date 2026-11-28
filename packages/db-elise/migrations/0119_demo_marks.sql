ALTER TABLE "scan_repos" ADD COLUMN "is_demo" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "scans" ADD COLUMN "is_demo" boolean DEFAULT false NOT NULL;