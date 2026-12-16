import { and, eq, like } from "drizzle-orm";
import { Effect } from "effect";
import { z } from "zod";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ensureTenantRoles, findTenantRole } from "@repo/db-elise";
import {
  accessAuditLog,
  authUser,
  parties,
  partyMasterTypes,
  partyPersons,
  partyRoles,
  platformMasterPlans,
  tenantOwnerTransfers,
  tenants,
  tenantSubscriptions,
} from "@repo/db-elise/schema";
import { fakeStripe } from "#/__tests__/fake-stripe";
import { callAs, tenantRouteApp } from "#/__tests__/tenant-route-harness";
import { openTestDb, seedTenant, type TestDb } from "#/__tests__/test-db";
import type { AppTxDbType } from "#/lib/db-connection";
import { cancelOwnerTransferEffect, startOwnerTransferEffect } from "#/modules/team/queries";

const DASHBOARD = "https://dashboard.example.test";
const ErrorSchema = z.object({ error: z.object({ code: z.string().optional() }).nullable() });

let test: TestDb;
let accountId: string;
let seen = new Set<string>();
const partyOf = { ada: "", bob: "", cy: "", dee: "" };
const stripe = fakeStripe();
const app = tenantRouteApp(() => test, { stripe: () => stripe.gateway });

type Who = keyof typeof partyOf;
const roleOf = {
  ada: "tenant_admin",
  bob: "workspace_member",
  cy: "tenant_admin",
  dee: "workspace_member",
} as const;

const send = (userId: Who, path: string, method: string, body?: { partyId: string }) =>
  callAs(app, accountId, `/team/owner-transfer${path}`, { method, userId, body, env: { DASHBOARD_URL: DASHBOARD } });
const startTo = (from: Who, to: Who) => send(from, "", "POST", { partyId: partyOf[to] });

const ownerOf = async () =>
  (await test.raw.select({ owner: tenants.ownerPartyId }).from(tenants).where(eq(tenants.id, accountId)))[0].owner;
const roleKeyOf = async (who: Who) => {
  const [row] = await test.raw
    .select({ roleId: partyRoles.roleId })
    .from(partyRoles)
    .where(and(eq(partyRoles.tenantId, accountId), eq(partyRoles.partyId, partyOf[who])));
  const admin = await findTenantRole(test.raw, accountId, "tenant_admin");
  return row.roleId === admin?.id ? "tenant_admin" : "other";
};
const transfers = () =>
  test.raw.select().from(tenantOwnerTransfers).where(eq(tenantOwnerTransfers.tenantId, accountId));
const audit = async () =>
  (await test.raw.select().from(accessAuditLog).where(like(accessAuditLog.action, "team.owner_transfer.%")))
    .filter((row) => !seen.has(row.id))
    .map((row) => [row.action, row.actorPartyId, row.subjectId])
    .toSorted();
const codeOf = async (response: Response) => ErrorSchema.parse(await response.json()).error?.code;

beforeAll(async () => {
  test = await openTestDb();
  const seeded = await seedTenant(test, "acme");
  accountId = seeded.tenantId;
  partyOf.ada = seeded.partyId;
  await ensureTenantRoles(test.raw, accountId);
  const [personType] = await test.raw.select().from(partyMasterTypes).where(eq(partyMasterTypes.key, "person"));
  for (const who of ["bob", "cy", "dee"] as const) {
    const [party] = await test.raw.insert(parties).values({ masterTypeId: personType.id }).returning();
    await test.raw.insert(partyPersons).values({ partyId: party.id, firstName: who, lastName: "Test" });
    partyOf[who] = party.id;
  }
  for (const who of ["ada", "bob", "cy", "dee"] as const) {
    await test.raw
      .insert(authUser)
      .values({ id: who, name: who, email: `${who}@example.com`, emailVerified: true, partyId: partyOf[who] });
  }
  await test.raw
    .update(platformMasterPlans)
    .set({ stripePriceId: "price_runner_test" })
    .where(eq(platformMasterPlans.key, "runner"));
});

afterAll(async () => {
  await test.close();
});

beforeEach(async () => {
  await test.raw.delete(tenantOwnerTransfers);
  seen = new Set((await test.raw.select({ id: accessAuditLog.id }).from(accessAuditLog)).map((row) => row.id));
  await test.raw.delete(tenantSubscriptions);
  await test.raw.update(tenants).set({ ownerPartyId: partyOf.ada }).where(eq(tenants.id, accountId));
  await test.raw.delete(partyRoles).where(eq(partyRoles.tenantId, accountId));
  for (const who of ["ada", "bob", "cy", "dee"] as const) {
    const role = await findTenantRole(test.raw, accountId, roleOf[who]);
    if (!role) throw new Error(`${roleOf[who]} role missing`);
    await test.raw
      .insert(partyRoles)
      .values({ partyId: partyOf[who], tenantId: accountId, roleId: role.id, roleScope: "tenant" });
  }
  stripe.checkouts.length = 0;
});

describe("the owner starts a transfer", () => {
  it("makes one waiting transfer for the named member, due in 7 days, and writes an audit row", async () => {
    const response = await startTo("ada", "bob");
    const [row] = await transfers();
    expect([
      response.status,
      row.toPartyId,
      row.fromPartyId,
      row.resolution,
      Math.round((row.expiresAt.getTime() - Date.now()) / 86_400_000),
      await ownerOf(),
      await audit(),
    ]).toEqual([
      201,
      partyOf.bob,
      partyOf.ada,
      null,
      7,
      partyOf.ada,
      [["team.owner_transfer.started", partyOf.ada, partyOf.bob]],
    ]);
  });

  it("is refused for an admin who is not the owner", async () => {
    const response = await startTo("cy", "bob");
    expect([response.status, await codeOf(response), (await transfers()).length]).toEqual([
      403,
      "ACCOUNT_OWNER_ONLY",
      0,
    ]);
  });

  it("is refused for a person who is not a member, and for the owner themself", async () => {
    const stranger = (await seedTenant(test, "elsewhere")).partyId;
    const toStranger = await send("ada", "", "POST", { partyId: stranger });
    const toSelf = await startTo("ada", "ada");
    expect([toStranger.status, toSelf.status, (await transfers()).length]).toEqual([404, 400, 0]);
  });

  it("replaces the waiting transfer with a new one and records the replacement", async () => {
    await startTo("ada", "bob");
    await startTo("ada", "dee");
    const rows = await transfers();
    expect(rows.map((row) => [row.toPartyId, row.resolution]).toSorted()).toEqual(
      [
        [partyOf.bob, "replaced"],
        [partyOf.dee, null],
      ].toSorted(),
    );
    expect((await audit()).map(([action]) => action)).toEqual([
      "team.owner_transfer.replaced",
      "team.owner_transfer.started",
      "team.owner_transfer.started",
    ]);
  });
});

describe("the owner cancels a transfer", () => {
  it("stops it, writes an audit row, and the member can no longer accept", async () => {
    await startTo("ada", "bob");
    const cancelled = await send("ada", "", "DELETE");
    const accepted = await send("bob", "/accept", "POST");
    expect([cancelled.status, accepted.status, await ownerOf(), (await transfers())[0].resolution]).toEqual([
      200,
      404,
      partyOf.ada,
      "cancelled",
    ]);
    expect(await audit()).toContainEqual(["team.owner_transfer.cancelled", partyOf.ada, partyOf.bob]);
  });

  it("is refused for an admin who is not the owner", async () => {
    await startTo("ada", "bob");
    const response = await send("cy", "", "DELETE");
    expect([response.status, (await transfers())[0].resolution]).toEqual([403, null]);
  });
});

describe("the named member declines", () => {
  it("stops the transfer and writes an audit row", async () => {
    await startTo("ada", "bob");
    const response = await send("bob", "/decline", "POST");
    expect([response.status, await ownerOf(), (await transfers())[0].resolution]).toEqual([
      200,
      partyOf.ada,
      "declined",
    ]);
    expect(await audit()).toContainEqual(["team.owner_transfer.declined", partyOf.bob, partyOf.bob]);
  });

  it.each(["accept", "decline"])("lets nobody else %s it", async (step) => {
    await startTo("ada", "bob");
    const response = await send("dee", `/${step}`, "POST");
    expect([response.status, await ownerOf(), (await transfers())[0].resolution]).toEqual([404, partyOf.ada, null]);
  });
});

describe("a transfer that waited too long", () => {
  it("cannot be accepted, and a new transfer records the expiry", async () => {
    await startTo("ada", "bob");
    await test.raw.update(tenantOwnerTransfers).set({ expiresAt: new Date(Date.now() - 1000) });
    const response = await send("bob", "/accept", "POST");
    expect([response.status, await ownerOf()]).toEqual([404, partyOf.ada]);
    await startTo("ada", "dee");
    expect((await transfers()).map((row) => [row.toPartyId, row.resolution]).toSorted()).toEqual(
      [
        [partyOf.bob, "expired"],
        [partyOf.dee, null],
      ].toSorted(),
    );
    expect(await audit()).toContainEqual(["team.owner_transfer.expired", partyOf.ada, partyOf.bob]);
  });
});

describe("ownership that moved while a request was on its way", () => {
  const moveToCy = () => test.raw.update(tenants).set({ ownerPartyId: partyOf.cy }).where(eq(tenants.id, accountId));
  const afterOwnershipMoved = (): AppTxDbType =>
    Object.create(test.pool, {
      transaction: {
        value: async (run: Parameters<typeof test.pool.transaction>[0]) => {
          await moveToCy();
          return test.pool.transaction(run);
        },
      },
    });

  it.each([
    {
      step: "start",
      run: (db: AppTxDbType) =>
        startOwnerTransferEffect(db, {
          tenantId: accountId,
          actorUserId: "ada",
          toPartyId: partyOf.dee,
          now: new Date(),
          expiresAt: new Date(Date.now() + 86_400_000),
        }),
    },
    {
      step: "cancel",
      run: (db: AppTxDbType) =>
        cancelOwnerTransferEffect(db, { tenantId: accountId, actorUserId: "ada", now: new Date() }),
    },
  ])("refuses the old owner's $step and leaves the waiting transfer alone", async ({ run }) => {
    await startTo("ada", "bob");
    const failure = await Effect.runPromise(Effect.flip(run(afterOwnershipMoved())));
    expect([failure._tag, (await transfers()).map((row) => [row.toPartyId, row.resolution])]).toEqual([
      "Forbidden",
      [[partyOf.bob, null]],
    ]);
  });

  it("cannot be taken by accepting a transfer the old owner started", async () => {
    await startTo("ada", "bob");
    await moveToCy();
    const response = await send("bob", "/accept", "POST");
    expect([response.status, await ownerOf()]).toEqual([404, partyOf.cy]);
  });
});

describe("the named member accepts", () => {
  it.each([
    { name: "a member becomes owner and admin", who: "bob" as const },
    { name: "an admin becomes owner and stays admin", who: "cy" as const },
  ])("$name; the old owner keeps their Role", async ({ who }) => {
    await startTo("ada", who);
    const response = await send(who, "/accept", "POST");
    const [row] = await transfers();
    expect([
      response.status,
      await ownerOf(),
      await roleKeyOf(who),
      await roleKeyOf("ada"),
      row.resolution,
      await audit(),
    ]).toEqual([
      200,
      partyOf[who],
      "tenant_admin",
      "tenant_admin",
      "accepted",
      [
        ["team.owner_transfer.accepted", partyOf[who], partyOf[who]],
        ["team.owner_transfer.started", partyOf.ada, partyOf[who]],
      ].toSorted(),
    ]);
  });

  it("lets the new owner pay and refuses the old owner, with the Stripe customer untouched", async () => {
    await startTo("ada", "bob");
    await send("bob", "/accept", "POST");
    const oldOwner = await callAs(app, accountId, "/usage/plan/checkout", {
      method: "POST",
      userId: "ada",
      env: { DASHBOARD_URL: DASHBOARD },
    });
    const newOwner = await callAs(app, accountId, "/usage/plan/checkout", {
      method: "POST",
      userId: "bob",
      env: { DASHBOARD_URL: DASHBOARD },
    });
    expect([oldOwner.status, await codeOf(oldOwner), newOwner.status, stripe.checkouts.length]).toEqual([
      403,
      "ACCOUNT_OWNER_ONLY",
      200,
      1,
    ]);
  });
});

describe("reading the waiting transfer", () => {
  const ReadSchema = z.object({
    data: z.object({ ownerTransfer: z.object({ toPartyId: z.string(), forCaller: z.boolean() }).nullish() }),
  });
  const read = async (who: Who, path: "/team" | "/team/owner-transfer") => {
    const response = await callAs(app, accountId, path, { userId: who });
    const transfer = ReadSchema.parse(await response.json()).data.ownerTransfer;
    return transfer ? [transfer.toPartyId, transfer.forCaller] : null;
  };

  it("shows it on the Team read to the owner and a named admin, and to no other admin", async () => {
    await startTo("ada", "cy");
    const owner = await read("ada", "/team");
    const named = await read("cy", "/team");
    await startTo("ada", "bob");
    expect([owner, named, await read("cy", "/team")]).toEqual([[partyOf.cy, false], [partyOf.cy, true], null]);
  });

  it("shows it to a named member who cannot read the Team, and to no other member", async () => {
    await startTo("ada", "bob");
    expect([
      await read("bob", "/team/owner-transfer"),
      await read("ada", "/team/owner-transfer"),
      await read("dee", "/team/owner-transfer"),
      await read("cy", "/team/owner-transfer"),
    ]).toEqual([[partyOf.bob, true], [partyOf.bob, false], null, null]);
  });

  it("shows nothing once the transfer expired", async () => {
    await startTo("ada", "bob");
    await test.raw.update(tenantOwnerTransfers).set({ expiresAt: new Date(Date.now() - 1000) });
    expect([await read("ada", "/team"), await read("bob", "/team/owner-transfer")]).toEqual([null, null]);
  });
});
