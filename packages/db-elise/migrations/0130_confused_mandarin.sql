ALTER TABLE "tenant_cli_access" ADD COLUMN "may_record_decisions" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_cli_access" ALTER COLUMN "may_record_decisions" SET DEFAULT false;--> statement-breakpoint
ALTER TABLE "platform_runner_device_logins" ADD COLUMN "cli_may_record_decisions" boolean DEFAULT false NOT NULL;
