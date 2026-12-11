CREATE TABLE "chef_helpers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_party_id" uuid NOT NULL,
	"token_id" uuid NOT NULL,
	"name" text NOT NULL,
	"checkouts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"seen_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chef_instructions" (
	"owner_party_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"body" text NOT NULL,
	CONSTRAINT "chef_instructions_owner_party_id_kind_pk" PRIMARY KEY("owner_party_id","kind"),
	CONSTRAINT "chef_instructions_kind" CHECK ("chef_instructions"."kind" in ('grill', 'spec', 'tickets'))
);
--> statement-breakpoint
CREATE TABLE "chef_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_party_id" uuid NOT NULL,
	"name" text NOT NULL,
	"token_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "chef_sessions" ADD COLUMN "helper_id" uuid;--> statement-breakpoint
ALTER TABLE "chef_sessions" ADD COLUMN "agent_error" text;--> statement-breakpoint
ALTER TABLE "chef_helpers" ADD CONSTRAINT "chef_helpers_owner_party_id_parties_id_fk" FOREIGN KEY ("owner_party_id") REFERENCES "public"."parties"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chef_helpers" ADD CONSTRAINT "chef_helpers_token_id_chef_tokens_id_fk" FOREIGN KEY ("token_id") REFERENCES "public"."chef_tokens"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chef_instructions" ADD CONSTRAINT "chef_instructions_owner_party_id_parties_id_fk" FOREIGN KEY ("owner_party_id") REFERENCES "public"."parties"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chef_tokens" ADD CONSTRAINT "chef_tokens_owner_party_id_parties_id_fk" FOREIGN KEY ("owner_party_id") REFERENCES "public"."parties"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_chef_tokens_hash" ON "chef_tokens" USING btree ("token_hash");--> statement-breakpoint
ALTER TABLE "chef_sessions" ADD CONSTRAINT "chef_sessions_helper_id_chef_helpers_id_fk" FOREIGN KEY ("helper_id") REFERENCES "public"."chef_helpers"("id") ON DELETE set null ON UPDATE no action;