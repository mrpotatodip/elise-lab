ALTER TABLE "scan_findings" ADD COLUMN "evidence_files_json" text;--> statement-breakpoint
-- A finding with a plain file gets it as the one entry. A sealed file cannot be wrapped in SQL: those rows stay null and the engine reads their file column.
UPDATE "scan_findings" SET "evidence_files_json" = json_build_array("file")::text WHERE "file" IS NOT NULL AND "file" NOT LIKE 'sealed:v1:%';
