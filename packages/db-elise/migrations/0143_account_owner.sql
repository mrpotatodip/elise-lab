ALTER TABLE "tenants" ADD COLUMN "owner_party_id" uuid;--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_owner_party_id_party_persons_party_id_fk" FOREIGN KEY ("owner_party_id") REFERENCES "public"."party_persons"("party_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
-- The person who signed up created the Account: tenants.party_id is that person. Paid Accounts and grants get the same owner.
UPDATE "tenants" SET "owner_party_id" = "party_id" WHERE "owner_party_id" IS NULL AND EXISTS (SELECT 1 FROM "party_persons" WHERE "party_persons"."party_id" = "tenants"."party_id");--> statement-breakpoint
-- An Account whose own party is an organization (the operator's) gets its earliest member who is a person.
UPDATE "tenants" SET "owner_party_id" = (SELECT "party_roles"."party_id" FROM "party_roles" INNER JOIN "party_persons" ON "party_persons"."party_id" = "party_roles"."party_id" WHERE "party_roles"."tenant_id" = "tenants"."id" ORDER BY "party_roles"."created_at" ASC, "party_roles"."id" ASC LIMIT 1) WHERE "owner_party_id" IS NULL;
