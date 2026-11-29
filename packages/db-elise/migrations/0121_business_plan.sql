UPDATE "platform_master_plans" SET "label" = 'Business', "max_members" = 20 WHERE "key" = 'runner';--> statement-breakpoint
UPDATE "platform_master_plans" SET "enabled" = false WHERE "key" = 'starter';
