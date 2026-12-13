CREATE TABLE "chef_spec_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"decisions" jsonb NOT NULL,
	"written_at" timestamp with time zone NOT NULL,
	"tickets_written" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chef_ticket_criteria" (
	"ticket_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"text" text NOT NULL,
	"met" boolean,
	CONSTRAINT "chef_ticket_criteria_ticket_id_number_pk" PRIMARY KEY("ticket_id","number")
);
--> statement-breakpoint
CREATE TABLE "chef_ticket_decisions" (
	"ticket_id" uuid NOT NULL,
	"decision_id" uuid NOT NULL,
	CONSTRAINT "chef_ticket_decisions_ticket_id_decision_id_pk" PRIMARY KEY("ticket_id","decision_id")
);
--> statement-breakpoint
CREATE TABLE "chef_ticket_dependencies" (
	"ticket_id" uuid NOT NULL,
	"depends_on_id" uuid NOT NULL,
	CONSTRAINT "chef_ticket_dependencies_ticket_id_depends_on_id_pk" PRIMARY KEY("ticket_id","depends_on_id")
);
--> statement-breakpoint
CREATE TABLE "chef_tickets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"revision" integer NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"branch" text,
	"pull_request" text,
	CONSTRAINT "chef_tickets_status" CHECK ("chef_tickets"."status" in ('open', 'in_progress', 'in_review', 'done'))
);
--> statement-breakpoint
ALTER TABLE "chef_sessions" ADD COLUMN "understood_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "chef_sessions" ADD COLUMN "jobs_running" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "chef_sessions" ADD COLUMN "listening_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "chef_sessions" ADD COLUMN "action_id" uuid;--> statement-breakpoint
ALTER TABLE "chef_sessions" ADD COLUMN "action_kind" text;--> statement-breakpoint
ALTER TABLE "chef_sessions" ADD COLUMN "action_note" text;--> statement-breakpoint
ALTER TABLE "chef_spec_revisions" ADD CONSTRAINT "chef_spec_revisions_session_id_chef_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."chef_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chef_ticket_criteria" ADD CONSTRAINT "chef_ticket_criteria_ticket_id_chef_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."chef_tickets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chef_ticket_decisions" ADD CONSTRAINT "chef_ticket_decisions_ticket_id_chef_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."chef_tickets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chef_ticket_decisions" ADD CONSTRAINT "chef_ticket_decisions_decision_id_chef_decisions_id_fk" FOREIGN KEY ("decision_id") REFERENCES "public"."chef_decisions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chef_ticket_dependencies" ADD CONSTRAINT "chef_ticket_dependencies_ticket_id_chef_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."chef_tickets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chef_ticket_dependencies" ADD CONSTRAINT "chef_ticket_dependencies_depends_on_id_chef_tickets_id_fk" FOREIGN KEY ("depends_on_id") REFERENCES "public"."chef_tickets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chef_tickets" ADD CONSTRAINT "chef_tickets_session_id_chef_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."chef_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_chef_spec_revisions_session_number" ON "chef_spec_revisions" USING btree ("session_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_chef_tickets_session_number" ON "chef_tickets" USING btree ("session_id","number");