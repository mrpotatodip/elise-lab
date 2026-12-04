CREATE TABLE "platform_free_settings" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"paused" boolean DEFAULT false NOT NULL,
	"alert_sent_at" timestamp with time zone,
	CONSTRAINT "platform_free_settings_one_row" CHECK ("platform_free_settings"."id" = 1)
);
--> statement-breakpoint
-- The one row. A tenant request reads it as elise_app; only the owner connection (the daily cron, the operator) writes it.
INSERT INTO "platform_free_settings" ("id") VALUES (1);--> statement-breakpoint
REVOKE INSERT, UPDATE, DELETE ON "platform_free_settings" FROM elise_app;
