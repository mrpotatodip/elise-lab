import { Effect } from "effect";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { authUser, tenantRunners } from "@repo/db-elise";
import { RunnersSchema } from "@repo/contracts/elise";
import { fakeBindings, testExecutionContext } from "#/__tests__/fake-bindings";
import { memoryRunnerMailboxes } from "#/__tests__/memory-runner-mailbox";
import { asTenant, openTestDb, seedTenant, type TestDb } from "#/__tests__/test-db";
import { callAs, tenantRouteApp } from "#/__tests__/tenant-route-harness";
import { runnerIdentitySvc } from "#/modules/runners/handlers";
import { hashRunnerToken } from "#/modules/runners/utils";

const ACTOR = "actor";
const NOW = Date.parse("2026-12-04T09:00:00.000Z");

const ListEnvelope = z.object({ data: RunnersSchema });

let test: TestDb;
let tenantId: string;
let otherTenantId: string;
let partyId: string;
let mailboxes = memoryRunnerMailboxes();
let counter = 0;
let tenantTurns = 0;
let beforeTenantTurn: (turn: number) => Promise<void> = async () => undefined;

const app = tenantRouteApp(() => test, {
  sessionUserId: async () => ACTOR,
  runnerIdentity: (_c, token) => Effect.runPromise(runnerIdentitySvc(test.http, token)),
  runnerMailbox: (env, tokenHash) => mailboxes.mailbox(env, tokenHash),
  withTenant: async (_c, accountId, run) => {
    tenantTurns += 1;
    await beforeTenantTurn(tenantTurns);
    return asTenant(test, accountId, run);
  },
});

const pairedRunner = async (over: { lastSeenAt?: Date } = {}) => {
  counter += 1;
  const token = `elr_mailbox-${counter}`;
  const tokenHash = await hashRunnerToken(token);
  const [row] = await test.raw
    .insert(tenantRunners)
    .values({ tenantId, name: `box-${counter}`, createdBy: partyId, tokenHash, ...over })
    .returning();
  return { id: row.id, token, tokenHash };
};

const sendsTraceForNoScan = (token: string) => {
  const { env } = fakeBindings();
  return app.fetch(
    new Request("http://localhost/runners/jobs/no-such-scan/trace", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ entries: [] }),
    }),
    env,
    testExecutionContext,
  );
};

const listed = async (runnerId: string) => {
  const res = await callAs(app, tenantId, "/runners");
  return ListEnvelope.parse(await res.json()).data.find((runner) => runner.id === runnerId);
};

const remove = (runnerId: string, accountId = tenantId) =>
  callAs(app, accountId, `/runners/${runnerId}`, { method: "DELETE" });

beforeAll(async () => {
  test = await openTestDb();
  const seeded = await seedTenant(test, "mailbox");
  tenantId = seeded.tenantId;
  partyId = seeded.partyId;
  otherTenantId = (await seedTenant(test, "mailbox-other")).tenantId;
  await test.raw.insert(authUser).values({ id: ACTOR, name: "Ada", email: "ada@example.com", partyId });
});

afterAll(async () => {
  await test.close();
});

beforeEach(() => {
  mailboxes = memoryRunnerMailboxes();
  tenantTurns = 0;
  beforeTenantTurn = async () => undefined;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("when a Runner was last seen", () => {
  it.each([
    { after: 59_000, expected: "2026-12-04T09:00:00.000Z" },
    { after: 60_000, expected: "2026-12-04T09:01:00.000Z" },
  ])("is saved at most once a minute: a call $after ms later lists $expected", async ({ after, expected }) => {
    const runner = await pairedRunner();

    await sendsTraceForNoScan(runner.token);
    vi.setSystemTime(NOW + after);
    await sendsTraceForNoScan(runner.token);

    expect((await listed(runner.id))?.lastSeenAt).toBe(expected);
  });

  it("is the time on record until the mailbox has one", async () => {
    const runner = await pairedRunner({ lastSeenAt: new Date("2026-12-01T08:00:00.000Z") });
    const before = (await listed(runner.id))?.lastSeenAt;

    await sendsTraceForNoScan(runner.token);

    expect([before, (await listed(runner.id))?.lastSeenAt]).toEqual([
      "2026-12-01T08:00:00.000Z",
      "2026-12-04T09:00:00.000Z",
    ]);
  });

  it("is not written to the database by a Runner's request", async () => {
    const runner = await pairedRunner();

    await sendsTraceForNoScan(runner.token);

    const [row] = await test.raw.select().from(tenantRunners).where(eq(tenantRunners.id, runner.id));
    expect(row?.lastSeenAt).toBeNull();
  });

  it("does not fail the Runner's request when the mailbox cannot save it", async () => {
    const runner = await pairedRunner();
    mailboxes.breakDown();

    const res = await sendsTraceForNoScan(runner.token);

    expect(res.status).toBe(404);
  });
});

describe("removing a Runner", () => {
  it("closes its mailbox, which then keeps nothing", async () => {
    const runner = await pairedRunner();
    await sendsTraceForNoScan(runner.token);

    const res = await remove(runner.id);
    const mailbox = mailboxes.mailbox(fakeBindings().env, runner.tokenHash);
    await mailbox.seen(NOW + 120_000);

    expect(res.status).toBe(200);
    expect(mailboxes.isClosed(runner.tokenHash)).toBe(true);
    expect(await mailbox.lastSeenAt()).toBeNull();
  });

  it("shows an error and keeps the Runner when the mailbox cannot close, and works on a second try", async () => {
    const runner = await pairedRunner();
    mailboxes.breakDown();
    const failed = await remove(runner.id);
    mailboxes.recover();
    const stillThere = await listed(runner.id);

    const retried = await remove(runner.id);

    expect([failed.status, stillThere?.state, retried.status]).toEqual([502, "connected", 200]);
    expect(await listed(runner.id)).toBeUndefined();
  });

  it("closes the mailbox of a Runner that finished pairing while it was being removed", async () => {
    const [pairing] = await test.raw
      .insert(tenantRunners)
      .values({
        tenantId,
        name: "pairing-box",
        createdBy: partyId,
        pairingCodeHash: "pairing-code",
        pairingExpiresAt: new Date(NOW + 60_000),
      })
      .returning();
    const tokenHash = await hashRunnerToken("elr_late");
    beforeTenantTurn = async (turn) => {
      if (turn !== 2) return;
      await test.raw.update(tenantRunners).set({ tokenHash }).where(eq(tenantRunners.id, pairing.id));
      await mailboxes.mailbox(fakeBindings().env, tokenHash).noteRead(0, ["git"]);
    };

    const res = await remove(pairing.id);

    expect([res.status, mailboxes.isClosed(tokenHash)]).toEqual([200, true]);
  });

  it("leaves the Runner online when the database cannot remove it", async () => {
    const runner = await pairedRunner();
    beforeTenantTurn = async (turn) => {
      if (turn === 2) throw new Error("database unreachable");
    };

    const res = await remove(runner.id);
    await sendsTraceForNoScan(runner.token);

    expect(res.status).toBe(500);
    expect(mailboxes.isClosed(runner.tokenHash)).toBe(false);
    expect(await mailboxes.mailbox(fakeBindings().env, runner.tokenHash).lastSeenAt()).toBe(NOW);
  });

  it("leaves the mailbox of another account's Runner open", async () => {
    const runner = await pairedRunner();

    const res = await remove(runner.id, otherTenantId);

    expect(res.status).toBe(404);
    expect(mailboxes.isClosed(runner.tokenHash)).toBe(false);
  });
});
