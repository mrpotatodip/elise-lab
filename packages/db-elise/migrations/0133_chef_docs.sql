CREATE TABLE "chef_adrs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"codebase_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"status" text,
	"body" text NOT NULL,
	"context_id" uuid,
	"decision_id" uuid,
	"session_id" uuid
);
--> statement-breakpoint
CREATE TABLE "chef_contexts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"codebase_id" uuid NOT NULL,
	"name" text NOT NULL,
	"path" text NOT NULL,
	"title" text NOT NULL,
	"intro" text DEFAULT '' NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"position" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chef_glossary_terms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"context_id" uuid NOT NULL,
	"session_id" uuid,
	"term" text NOT NULL,
	"definition" text NOT NULL,
	"avoid" text,
	"heading" text NOT NULL,
	"preface" text DEFAULT '' NOT NULL,
	"position" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "chef_adrs" ADD CONSTRAINT "chef_adrs_codebase_id_chef_codebases_id_fk" FOREIGN KEY ("codebase_id") REFERENCES "public"."chef_codebases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chef_adrs" ADD CONSTRAINT "chef_adrs_context_id_chef_contexts_id_fk" FOREIGN KEY ("context_id") REFERENCES "public"."chef_contexts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chef_adrs" ADD CONSTRAINT "chef_adrs_decision_id_chef_decisions_id_fk" FOREIGN KEY ("decision_id") REFERENCES "public"."chef_decisions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chef_adrs" ADD CONSTRAINT "chef_adrs_session_id_chef_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."chef_sessions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chef_contexts" ADD CONSTRAINT "chef_contexts_codebase_id_chef_codebases_id_fk" FOREIGN KEY ("codebase_id") REFERENCES "public"."chef_codebases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chef_glossary_terms" ADD CONSTRAINT "chef_glossary_terms_context_id_chef_contexts_id_fk" FOREIGN KEY ("context_id") REFERENCES "public"."chef_contexts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chef_glossary_terms" ADD CONSTRAINT "chef_glossary_terms_session_id_chef_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."chef_sessions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_chef_adrs_codebase_number" ON "chef_adrs" USING btree ("codebase_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_chef_adrs_decision" ON "chef_adrs" USING btree ("decision_id");--> statement-breakpoint
CREATE INDEX "idx_chef_adrs_session" ON "chef_adrs" USING btree ("session_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_chef_contexts_codebase_name" ON "chef_contexts" USING btree ("codebase_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_chef_contexts_codebase_path" ON "chef_contexts" USING btree ("codebase_id","path");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_chef_glossary_terms_context_term" ON "chef_glossary_terms" USING btree ("context_id","term");--> statement-breakpoint
CREATE INDEX "idx_chef_glossary_terms_session" ON "chef_glossary_terms" USING btree ("session_id");