CREATE TABLE "chef_decision_dependencies" (
	"decision_id" uuid NOT NULL,
	"depends_on_id" uuid NOT NULL,
	CONSTRAINT "chef_decision_dependencies_decision_id_depends_on_id_pk" PRIMARY KEY("decision_id","depends_on_id")
);
--> statement-breakpoint
CREATE TABLE "chef_decisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"key" text NOT NULL,
	"title" text NOT NULL,
	"state" text DEFAULT 'open' NOT NULL,
	"answer_question_id" uuid,
	"reopen_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chef_decisions_state" CHECK ("chef_decisions"."state" in ('open', 'deferred', 'settled', 'to_check'))
);
--> statement-breakpoint
ALTER TABLE "chef_decision_dependencies" ADD CONSTRAINT "chef_decision_dependencies_decision_id_chef_decisions_id_fk" FOREIGN KEY ("decision_id") REFERENCES "public"."chef_decisions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chef_decision_dependencies" ADD CONSTRAINT "chef_decision_dependencies_depends_on_id_chef_decisions_id_fk" FOREIGN KEY ("depends_on_id") REFERENCES "public"."chef_decisions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chef_decisions" ADD CONSTRAINT "chef_decisions_session_id_chef_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."chef_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chef_decisions" ADD CONSTRAINT "chef_decisions_answer_question_id_chef_questions_id_fk" FOREIGN KEY ("answer_question_id") REFERENCES "public"."chef_questions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_chef_decisions_session_key" ON "chef_decisions" USING btree ("session_id","key");