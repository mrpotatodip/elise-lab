ALTER TABLE "chef_sessions" ADD COLUMN "path" text;--> statement-breakpoint
UPDATE "chef_sessions" SET "path" = "chef_codebases"."path" FROM "chef_codebases" WHERE "chef_codebases"."id" = "chef_sessions"."codebase_id";--> statement-breakpoint
ALTER TABLE "chef_sessions" ALTER COLUMN "path" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "chef_sessions" ADD COLUMN "unconfirmed_answers" text;--> statement-breakpoint
ALTER TABLE "chef_tokens" ADD COLUMN "scope" text DEFAULT 'mcp' NOT NULL;--> statement-breakpoint
ALTER TABLE "chef_sessions" ADD CONSTRAINT "chef_sessions_action_kind" CHECK ("chef_sessions"."action_kind" in ('make_spec', 'make_tickets', 'keep_going'));--> statement-breakpoint
ALTER TABLE "chef_tokens" ADD CONSTRAINT "chef_tokens_scope" CHECK ("chef_tokens"."scope" in ('mcp', 'helper'));--> statement-breakpoint
REVOKE ALL ON "chef_adrs", "chef_answers", "chef_codebases", "chef_contexts", "chef_decision_dependencies", "chef_decisions", "chef_glossary_terms", "chef_helpers", "chef_instructions", "chef_questions", "chef_rounds", "chef_sessions", "chef_spec_revisions", "chef_ticket_criteria", "chef_ticket_decisions", "chef_ticket_dependencies", "chef_tickets", "chef_tokens" FROM elise_app;