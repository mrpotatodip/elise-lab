ALTER TABLE "scans" ADD COLUMN "started_by" uuid;--> statement-breakpoint
ALTER TABLE "scans" ADD COLUMN "start_channel" text;--> statement-breakpoint
ALTER TABLE "scans" ADD COLUMN "cli_access_id" uuid;--> statement-breakpoint
ALTER TABLE "scans" ADD COLUMN "start_hint" jsonb;--> statement-breakpoint
ALTER TABLE "scans" ADD CONSTRAINT "scans_started_by_party_persons_party_id_fk" FOREIGN KEY ("started_by") REFERENCES "public"."party_persons"("party_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scans" ADD CONSTRAINT "scans_cli_access_id_tenant_cli_access_id_fk" FOREIGN KEY ("cli_access_id") REFERENCES "public"."tenant_cli_access"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scans" ADD CONSTRAINT "scans_start_channel" CHECK ("scans"."start_channel" is null or "scans"."start_channel" in ('dashboard', 'cli', 'pull_request'));--> statement-breakpoint
ALTER TABLE "scans" ADD CONSTRAINT "scans_start_starter_channel" CHECK ("scans"."started_by" is null or "scans"."start_channel" is not null);--> statement-breakpoint
ALTER TABLE "scans" ADD CONSTRAINT "scans_start_cli_access_channel" CHECK ("scans"."cli_access_id" is null or "scans"."start_channel" = 'cli');--> statement-breakpoint
ALTER TABLE "scans" ADD CONSTRAINT "scans_start_pull_request_starter" CHECK ("scans"."started_by" is null or "scans"."start_channel" is distinct from 'pull_request');