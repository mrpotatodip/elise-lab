CREATE TABLE "chef_answers" (
	"question_id" uuid PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"text" text,
	"note" text,
	CONSTRAINT "chef_answers_kind" CHECK ("chef_answers"."kind" in ('accept', 'own', 'defer'))
);
--> statement-breakpoint
CREATE TABLE "chef_codebases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_party_id" uuid NOT NULL,
	"remote" text NOT NULL,
	"path" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chef_questions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"round_id" uuid NOT NULL,
	"key" text NOT NULL,
	"position" integer NOT NULL,
	"title" text NOT NULL,
	"body" text,
	"recommendation" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chef_rounds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"comment" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"submitted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "chef_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_party_id" uuid NOT NULL,
	"codebase_id" uuid NOT NULL,
	"topic" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "chef_answers" ADD CONSTRAINT "chef_answers_question_id_chef_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "public"."chef_questions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chef_codebases" ADD CONSTRAINT "chef_codebases_owner_party_id_parties_id_fk" FOREIGN KEY ("owner_party_id") REFERENCES "public"."parties"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chef_questions" ADD CONSTRAINT "chef_questions_round_id_chef_rounds_id_fk" FOREIGN KEY ("round_id") REFERENCES "public"."chef_rounds"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chef_rounds" ADD CONSTRAINT "chef_rounds_session_id_chef_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."chef_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chef_sessions" ADD CONSTRAINT "chef_sessions_owner_party_id_parties_id_fk" FOREIGN KEY ("owner_party_id") REFERENCES "public"."parties"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chef_sessions" ADD CONSTRAINT "chef_sessions_codebase_id_chef_codebases_id_fk" FOREIGN KEY ("codebase_id") REFERENCES "public"."chef_codebases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_chef_codebases_owner_remote" ON "chef_codebases" USING btree ("owner_party_id","remote");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_chef_questions_round_key" ON "chef_questions" USING btree ("round_id","key");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_chef_rounds_session_number" ON "chef_rounds" USING btree ("session_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_chef_rounds_session_open" ON "chef_rounds" USING btree ("session_id") WHERE "chef_rounds"."submitted_at" is null;--> statement-breakpoint
CREATE INDEX "idx_chef_sessions_codebase" ON "chef_sessions" USING btree ("codebase_id","created_at");