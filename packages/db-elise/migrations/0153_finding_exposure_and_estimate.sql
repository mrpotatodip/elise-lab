ALTER TABLE "scan_findings" ADD COLUMN "needs_login" boolean;--> statement-breakpoint
ALTER TABLE "scan_findings" ADD COLUMN "estimated_severity" text;--> statement-breakpoint
ALTER TABLE "scan_findings" ADD COLUMN "missing_repo_json" text;--> statement-breakpoint
ALTER TABLE "scan_findings" ADD CONSTRAINT "scan_findings_estimate" CHECK ("scan_findings"."estimated_severity" is null or ("scan_findings"."status" = 'needs_validation' and "scan_findings"."estimated_severity" in ('critical', 'high', 'medium', 'low', 'informational')));