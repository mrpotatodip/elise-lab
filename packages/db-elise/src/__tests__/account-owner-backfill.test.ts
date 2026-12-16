import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parties, partyMasterTypes, partyPersons, partyRoles, tenants } from "../schema";
import { ensureTenantRoles, findTenantRole } from "../tenant-roles";
import { createTestDb } from "../test-db";

const MIGRATIONS = fileURLToPath(new URL("../../migrations", import.meta.url));
const MIGRATION = "0147_account_owner";

type TestDb = Awaited<ReturnType<typeof createTestDb>>;

let test: TestDb;
beforeEach(async () => {
  test = await createTestDb(MIGRATIONS);
});
afterEach(async () => {
  await test.close();
});

const backfill = async () => {
  for (const statement of readFileSync(`${MIGRATIONS}/${MIGRATION}.sql`, "utf8").split("--> statement-breakpoint")) {
    if (/^\s*UPDATE/im.test(statement)) await test.db.execute(sql.raw(statement));
  }
};

describe(`${MIGRATION}`, () => {
  it("gives every Account without an owner the person who signed up", async () => {
    const [type] = await test.db.select().from(partyMasterTypes).where(eq(partyMasterTypes.key, "person"));
    const [party] = await test.db.insert(parties).values({ masterTypeId: type.id }).returning();
    await test.db.insert(partyPersons).values({ partyId: party.id, firstName: "Ada", lastName: "Rossi" });
    const [tenant] = await test.db
      .insert(tenants)
      .values({ partyId: party.id, name: "old", slug: "old", timezone: "UTC" })
      .returning();
    expect(tenant.ownerPartyId).toBeNull();

    await backfill();

    const [after] = await test.db.select().from(tenants).where(eq(tenants.id, tenant.id));
    expect(after.ownerPartyId).toBe(party.id);
  });

  it("gives an organization's Account its earliest admin who is a person, before an earlier member", async () => {
    const person = async (first: string) => {
      const [type] = await test.db.select().from(partyMasterTypes).where(eq(partyMasterTypes.key, "person"));
      const [party] = await test.db.insert(parties).values({ masterTypeId: type.id }).returning();
      await test.db.insert(partyPersons).values({ partyId: party.id, firstName: first, lastName: "Rossi" });
      return party.id;
    };
    const [orgType] = await test.db.select().from(partyMasterTypes).where(eq(partyMasterTypes.key, "organization"));
    const [org] = await test.db.insert(parties).values({ masterTypeId: orgType.id }).returning();
    const [tenant] = await test.db
      .insert(tenants)
      .values({ partyId: org.id, name: "org", slug: "org", timezone: "UTC" })
      .returning();
    await ensureTenantRoles(test.db, tenant.id);
    const role = await findTenantRole(test.db, tenant.id, "tenant_admin");
    const memberRole = await findTenantRole(test.db, tenant.id, "workspace_member");
    const first = await person("First");
    const second = await person("Second");
    const member = await person("Member");
    const at = (iso: string) => new Date(iso);
    await test.db.insert(partyRoles).values([
      {
        partyId: member,
        tenantId: tenant.id,
        roleId: memberRole!.id,
        roleScope: "tenant",
        createdAt: at("2026-10-01T00:00:00Z"),
      },
      {
        partyId: second,
        tenantId: tenant.id,
        roleId: role!.id,
        roleScope: "tenant",
        createdAt: at("2026-10-05T00:00:00Z"),
      },
      {
        partyId: first,
        tenantId: tenant.id,
        roleId: role!.id,
        roleScope: "tenant",
        createdAt: at("2026-10-04T00:00:00Z"),
      },
    ]);

    await backfill();

    const [after] = await test.db.select().from(tenants).where(eq(tenants.id, tenant.id));
    expect(after.ownerPartyId).toBe(first);
  });
});
