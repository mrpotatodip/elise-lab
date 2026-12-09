ALTER TABLE "chef_adrs" ADD COLUMN "exported_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "chef_sessions" ADD COLUMN "import_error" text;