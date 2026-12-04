import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  authUser,
  ensureTenantRoles,
  findTenantRole,
  partyRoles,
  platformMasterPlans,
  tenants,
  tenantSubscriptions,
} from "@repo/db-elise";
import { TENANT_ADMIN_ROLE_KEY } from "@repo/contracts/elise";
import { openTestDb, seedTenant, type TestDb } from "#/__tests__/test-db";
import { acceptInviteEffect, createInviteEffect } from "#/modules/team/queries";
import type { NewInvite } from "#/modules/team/types";

let test: TestDb;

const NOW = new Date("2026-11-08T00:00:00Z");

type Account = { tenantId: string; userId: string };

const account = async (slug: string, planKey: string | null): Promise<Account> => {
  const seeded = await seedTenant(test, slug);
  await ensureTenantRoles(test.raw, seeded.tenantId);
  const role = await findTenantRole(test.raw, seeded.tenantId, TENANT_ADMIN_ROLE_KEY);
  if (!role) throw new Error("tenant_admin role missing");
  const userId = `${slug}-admin`;
  await test.raw
    .insert(authUser)
    .values({ id: userId, name: "Ada Rossi", email: `${slug}@example.com`, partyId: seeded.partyId });
  await test.raw
    .insert(partyRoles)
    .values({ partyId: seeded.partyId, tenantId: seeded.tenantId, roleId: role.id, roleScope: "tenant" });
  if (planKey) {
    const [plan] = await test.raw.select().from(platformMasterPlans).where(eq(platformMasterPlans.key, planKey));
    await test.raw
      .insert(tenantSubscriptions)
      .values({ tenantId: seeded.tenantId, planId: plan.id, status: "active", source: "grant" });
  }
  return { tenantId: seeded.tenantId, userId };
};

const invite = (from: Account, email: string): NewInvite => ({
  env: { FREE_PLAN: "false" },
  tenantId: from.tenantId,
  actorUserId: from.userId,
  email,
  roleKey: "workspace_member",
  groupIds: [],
  tokenHash: crypto.randomUUID(),
  now: NOW,
  expiresAt: new Date("2026-11-15T00:00:00Z"),
});

const attempt = (from: Account, email: string) =>
  Effect.runPromise(
    createInviteEffect(test.pool, invite(from, email)).pipe(
      Effect.match({ onSuccess: () => "invited", onFailure: (failure) => failure.message }),
    ),
  );

beforeAll(async () => {
  test = await openTestDb();
  await test.raw.update(platformMasterPlans).set({ maxMembers: 3 }).where(eq(platformMasterPlans.key, "team"));
});

afterAll(async () => {
  await test.close();
});

describe("createInviteEffect and the plan's member cap", () => {
  it("holds 3 people on a current Starter subscription", async () => {
    const small = await account("small", "solo");

    expect([
      await attempt(small, "one@example.com"),
      await attempt(small, "two@example.com"),
      await attempt(small, "three@example.com"),
    ]).toEqual(["invited", "invited", expect.stringContaining("holds 3 people")]);
  });

  it("counts the invites still waiting with the people in the account", async () => {
    const team = await account("team", "team");

    expect([
      await attempt(team, "one@example.com"),
      await attempt(team, "two@example.com"),
      await attempt(team, "three@example.com"),
    ]).toEqual(["invited", "invited", expect.stringContaining("holds 3 people")]);
  });

  it("names the enabled plan that holds more people when a full account is refused", async () => {
    const starter = await account("starter", "starter");

    expect([await attempt(starter, "one@example.com"), await attempt(starter, "two@example.com")]).toEqual([
      "invited",
      expect.stringContaining("Business holds up to 20 people."),
    ]);
  });

  it.each([
    ["trial-on", "2026-11-09T00:00:00Z", "holds 1 person"],
    ["trial-over", "2026-11-07T00:00:00Z", "invited"],
  ])("caps an account on a running Trial at one person (%s)", async (slug, trialEndsAt, outcome) => {
    const trial = await account(slug, null);
    await test.raw
      .update(tenants)
      .set({ trialEndsAt: new Date(trialEndsAt) })
      .where(eq(tenants.id, trial.tenantId));

    expect(await attempt(trial, "second@example.com")).toContain(outcome);
  });

  it.each([
    ["joins-during", "2026-11-09T00:00:00Z", "holds 1 person"],
    ["joins-after", "2026-11-07T00:00:00Z", "joined"],
  ])(
    "lets an invite made before the Trial be accepted only within its cap (%s)",
    async (slug, trialEndsAt, outcome) => {
      const trial = await account(slug, null);
      const pending = invite(trial, `${slug}-second@example.com`);
      await Effect.runPromise(createInviteEffect(test.pool, pending));
      await test.raw
        .update(tenants)
        .set({ trialEndsAt: new Date(trialEndsAt) })
        .where(eq(tenants.id, trial.tenantId));

      const accepted = await Effect.runPromise(
        acceptInviteEffect(test.pool, {
          env: { FREE_PLAN: "false" },
          tokenHash: pending.tokenHash,
          now: NOW,
          signedInUserId: undefined,
          newLogin: { firstName: "Bo", lastName: "Chen", passwordHash: "hash" },
        }).pipe(Effect.match({ onSuccess: () => "joined", onFailure: (failure) => String(failure.message) })),
      );

      expect(accepted).toContain(outcome);
    },
  );

  it("has no cap for an account with no plan", async () => {
    const free = await account("free", null);

    expect(await attempt(free, "anyone@example.com")).toBe("invited");
  });
});
