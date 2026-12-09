ALTER TABLE "chef_codebases" ADD COLUMN "docs_imported_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "chef_codebases" ADD COLUMN "glossary_map_notes" text DEFAULT '' NOT NULL;--> statement-breakpoint
-- Only an Import writes an ADR with no Session.
UPDATE "chef_codebases" SET "docs_imported_at" = now()
  WHERE "id" IN (SELECT "codebase_id" FROM "chef_adrs" WHERE "session_id" IS NULL);