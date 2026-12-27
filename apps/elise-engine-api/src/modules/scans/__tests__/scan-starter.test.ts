import { eq } from "drizzle-orm";
import { Effect } from "effect";
import {
  authUser,
  partyPersons,
  platformMasterPlans,
  scanRunnerJobs,
  scans,
  tenantCliAccess,
  tenantRunners,
  tenantSubscriptions,
} from "@repo/db-elise";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { callAs, tenantRouteApp } from "#/__tests__/tenant-route-harness";
import { openTestDb, scanValues, seedRepo, seedTenant, type TestDb } from "#/__tests__/test-db";
import { pgErrorConstraint } from "#/lib/pg-error";
import { liveScanStateSql } from "#/modules/scan-lifecycle";

const NOW = new Date("2026-12-27T09:00:00Z");
const REPO = "https://github.com/octocat/Hello-World";

let test: TestDb;
let tenantId: string;
let adaId: string;
let adaParty: string;
let bobParty: string;
let adaRunnerId: string;
let adaAccessId: string;
let counter = 0;

const app = tenantRouteApp(() => test, {
  connectedRunnerSources: () => Effect.succeed(["git"]),
  cliAccess: async (_c, token) =>
    token === "elc_ada"
      ? { id: adaAccessId, userId: adaId, accountId: tenantId, scope: "start", mayRecordDecisions: false }
      : null,
});

const QueuedSchema = z.object({ data: z.object({ scanId: z.string() }) });
const AnswerSchema = z.object({
  data: z.object({
    startedBy: z.object({ name: z.string().nullable() }).nullable().optional(),
    startChannel: z.string().nullable().optional(),
    runner: z.object({ ownerName: z.string().nullable().optional() }).nullable().optional(),
  }),
});
const ListSchema = z.object({ data: z.object({ scans: z.array(z.object({ scanId: z.string() }).loose()) }) });

const newUser = async (slug: string, firstName: string, lastName: string) => {
  const party = await seedTenant(test, slug);
  await test.raw.update(partyPersons).set({ firstName, lastName }).where(eq(partyPersons.partyId, party.partyId));
  const id = crypto.randomUUID();
  await test.raw
    .insert(authUser)
    .values({ id, name: slug, email: `${slug}@example.com`, emailVerified: true, partyId: party.partyId });
  return { id, partyId: party.partyId };
};

const HINT_HEADER = "x-elise-start-hint";
const HINT = { cliVersion: "0.29.0", terminal: false, json: true, agent: "claude-code" };

const failedScan = async () => {
  const repoId = await seedRepo(test, tenantId, `https://github.com/octocat/resume-${(counter += 1)}`);
  const first = `starter-first-${counter}`;
  await test.raw.insert(scans).values(
    scanValues(tenantId, repoId, first, NOW.toISOString(), {
      status: "failed",
      skill: "full",
      profile: "standard",
      maxBudgetUsd: "7.00",
      ref: "main",
      error: "the agent crashed",
      startChannel: "pull_request",
    }),
  );
  await test.raw.insert(scanRunnerJobs).values({
    scanId: first,
    tenantId,
    runnerId: adaRunnerId,
    state: "failed",
    repoUrl: REPO,
    ref: "main",
    prompt: "p",
    optionsJson: JSON.stringify({
      skill: "full",
      model: "claude-sonnet-5-5",
      effort: "high",
      profile: "standard",
      maxBudgetUsd: 7,
    }),
    priorsJson: "",
  });
  return first;
};

type As = { userId?: string; bearer?: string; headers?: Record<string, string> };

const startScan = async (as: As) => {
  const res = await callAs(app, tenantId, "/scans", {
    method: "POST",
    body: { repo: REPO, runner_id: adaRunnerId },
    ...as,
  });
  expect(res.status).toBe(201);
  return QueuedSchema.parse(await res.json()).data.scanId;
};

const rowOf = async (scanId: string) => (await test.raw.select().from(scans).where(eq(scans.id, scanId)))[0];

const answerOf = async (scanId: string) =>
  AnswerSchema.parse(await (await callAs(app, tenantId, `/scans/${scanId}`, {})).json()).data;

beforeAll(async () => {
  test = await openTestDb();
  ({ tenantId } = await seedTenant(test, "starter-account"));
  const [pro] = await test.raw.select().from(platformMasterPlans).where(eq(platformMasterPlans.key, "pro"));
  await test.raw.insert(tenantSubscriptions).values({ tenantId, planId: pro.id, status: "active", source: "grant" });
  const ada = await newUser("ada", "Ana", "Cruz");
  const bob = await newUser("bob", "Bo", "Brandt");
  adaId = ada.id;
  adaParty = ada.partyId;
  bobParty = bob.partyId;
  const [runner] = await test.raw
    .insert(tenantRunners)
    .values({ tenantId, name: "ada-laptop", createdBy: adaParty, tokenHash: "ada-runner", pairedAt: NOW })
    .returning();
  adaRunnerId = runner.id;
  const [access] = await test.raw
    .insert(tenantCliAccess)
    .values({
      tenantId,
      personId: adaParty,
      name: "ada cli",
      scope: "start",
      tokenHash: "ada-cli-hash",
      approvedAt: NOW,
    })
    .returning();
  adaAccessId = access.id;
});

afterEach(async () => {
  await test.raw.update(scans).set({ status: "failed", finishedAt: NOW }).where(liveScanStateSql());
});

afterAll(async () => {
  await test.close();
});

describe("what a new Scan keeps about its start", () => {
  it("keeps the signed-in caller on the dashboard channel, with no CLI access", async () => {
    const scanId = await startScan({ userId: adaId });

    expect(await rowOf(scanId)).toMatchObject({
      startedBy: adaParty,
      startChannel: "dashboard",
      cliAccessId: null,
      startHint: null,
    });
  });

  it("keeps the person of a CLI access on the cli channel, with that access", async () => {
    const scanId = await startScan({ bearer: "elc_ada" });

    expect(await rowOf(scanId)).toMatchObject({ startedBy: adaParty, startChannel: "cli", cliAccessId: adaAccessId });
  });

  it("keeps no starter and no channel for the shared API token", async () => {
    const scanId = await startScan({});

    expect(await rowOf(scanId)).toMatchObject({ startedBy: null, startChannel: null, cliAccessId: null });
  });

  it("ignores a body field or header that names the starter or the channel", async () => {
    const res = await callAs(app, tenantId, "/scans", {
      method: "POST",
      body: {
        repo: REPO,
        runner_id: adaRunnerId,
        started_by: bobParty,
        startedBy: bobParty,
        start_channel: "pull_request",
        startChannel: "pull_request",
        cli_access_id: adaAccessId,
      },
      userId: adaId,
    });
    const scanId = QueuedSchema.parse(await res.json()).data.scanId;

    expect(await rowOf(scanId)).toMatchObject({ startedBy: adaParty, startChannel: "dashboard", cliAccessId: null });
  });

  it("carries the member who resumes, not the first starter, and copies nothing from a pull request Scan", async () => {
    const first = await failedScan();

    const res = await callAs(app, tenantId, `/scans/${first}/resume`, { method: "POST", userId: adaId });
    const resumed = QueuedSchema.parse(await res.json()).data.scanId;

    expect(await rowOf(resumed)).toMatchObject({ startedBy: adaParty, startChannel: "dashboard" });
  });

  it("keeps the hint of a CLI start and of a CLI resume", async () => {
    const started = await startScan({ bearer: "elc_ada", headers: { [HINT_HEADER]: JSON.stringify(HINT) } });
    await test.raw.update(scans).set({ status: "failed", finishedAt: NOW }).where(liveScanStateSql());
    const resumeRes = await callAs(app, tenantId, `/scans/${await failedScan()}/resume`, {
      method: "POST",
      bearer: "elc_ada",
      headers: { [HINT_HEADER]: JSON.stringify(HINT) },
    });

    expect((await rowOf(started)).startHint).toEqual(HINT);
    expect((await rowOf(QueuedSchema.parse(await resumeRes.json()).data.scanId)).startHint).toEqual(HINT);
  });

  it("ignores a hint from the dashboard and from the shared API token", async () => {
    const headers = { [HINT_HEADER]: JSON.stringify(HINT) };
    const dashboard = await startScan({ userId: adaId, headers });
    await test.raw.update(scans).set({ status: "failed", finishedAt: NOW }).where(liveScanStateSql());
    const shared = await startScan({ headers });

    expect((await rowOf(dashboard)).startHint).toBeNull();
    expect((await rowOf(shared)).startHint).toBeNull();
  });

  it.each([
    { name: "not JSON", header: "claude-code" },
    { name: "too long", header: JSON.stringify({ ...HINT, agent: "a".repeat(400) }) },
    { name: "carrying another field", header: JSON.stringify({ ...HINT, email: "ada@example.com" }) },
    { name: "missing a field", header: JSON.stringify({ cliVersion: "0.29.0", terminal: true }) },
    { name: "of the wrong type", header: JSON.stringify({ ...HINT, terminal: "yes" }) },
    { name: "with an agent name that is not a plain name", header: JSON.stringify({ ...HINT, agent: "Claude Code!" }) },
  ])("starts the Scan and stores no hint when the hint is $name", async ({ header }) => {
    const scanId = await startScan({ bearer: "elc_ada", headers: { [HINT_HEADER]: header } });

    expect(await rowOf(scanId)).toMatchObject({ startChannel: "cli", startHint: null });
  });

  it("leaves the four columns as they were when the result of the Scan is written", async () => {
    const scanId = await startScan({ bearer: "elc_ada" });
    await test.raw
      .update(scans)
      .set({ startHint: { cliVersion: "0.28.0", terminal: false, json: true, agent: "unknown" } })
      .where(eq(scans.id, scanId));
    const before = await rowOf(scanId);

    const res = await callAs(app, tenantId, `/scans/${scanId}/stop`, { method: "POST", userId: adaId });
    const after = await rowOf(scanId);

    expect(res.status).toBeLessThan(300);
    expect(after).toMatchObject({
      startedBy: before.startedBy,
      startChannel: before.startChannel,
      cliAccessId: before.cliAccessId,
      startHint: before.startHint,
    });
    expect(after.status).toBe("stopped");
  });
});

describe("what the engine answers about the start", () => {
  it("names the starter, the channel and the Runner owner, in the list and on the single Scan", async () => {
    const scanId = await startScan({ userId: adaId });
    await test.raw.insert(scanRunnerJobs).values({
      scanId,
      tenantId,
      runnerId: adaRunnerId,
      state: "queued",
      repoUrl: REPO,
      ref: "main",
      prompt: "p",
      optionsJson: "{}",
      priorsJson: "",
    });

    const single = await answerOf(scanId);
    const list = ListSchema.parse(await (await callAs(app, tenantId, "/scans", {})).json());

    expect(single).toEqual({
      startedBy: { name: "Ana Cruz" },
      startChannel: "dashboard",
      runner: { ownerName: "Ana Cruz" },
    });
    expect(list.data.scans.find((scan) => scan.scanId === scanId)).toMatchObject({
      startedBy: { name: "Ana Cruz" },
      startChannel: "dashboard",
      runner: { ownerName: "Ana Cruz" },
    });
  });

  it("answers null for a Scan from before the start was kept", async () => {
    const repoId = await seedRepo(test, tenantId, `https://github.com/octocat/old-${(counter += 1)}`);
    const id = `starter-old-${counter}`;
    await test.raw.insert(scans).values(scanValues(tenantId, repoId, id, NOW.toISOString()));

    expect(await answerOf(id)).toMatchObject({ startedBy: null, startChannel: null });
  });

  it("answers a name of null for a starter and a Runner owner whose first and last name are empty", async () => {
    const nameless = await newUser("nameless", "", "");
    const [runner] = await test.raw
      .insert(tenantRunners)
      .values({ tenantId, name: "nameless-laptop", createdBy: nameless.partyId, tokenHash: "nameless-runner" })
      .returning();
    const scanId = await startScan({ userId: nameless.id });
    await test.raw.insert(scanRunnerJobs).values({
      scanId,
      tenantId,
      runnerId: runner.id,
      state: "queued",
      repoUrl: REPO,
      ref: "main",
      prompt: "p",
      optionsJson: "{}",
      priorsJson: "",
    });

    expect(await answerOf(scanId)).toEqual({
      startedBy: { name: null },
      startChannel: "dashboard",
      runner: { ownerName: null },
    });
  });

  it("never reads the starter of another Account's Scan", async () => {
    const { tenantId: otherTenantId } = await seedTenant(test, "starter-other-account");
    const repoId = await seedRepo(test, otherTenantId, `https://github.com/octocat/theirs-${(counter += 1)}`);
    const id = `starter-theirs-${counter}`;
    await test.raw
      .insert(scans)
      .values(
        scanValues(otherTenantId, repoId, id, NOW.toISOString(), { startedBy: adaParty, startChannel: "dashboard" }),
      );

    const single = await callAs(app, tenantId, `/scans/${id}`, {});
    const list = await (await callAs(app, tenantId, "/scans", {})).text();

    expect(single.status).toBe(404);
    expect(await single.text()).not.toContain("Ana Cruz");
    expect(list).not.toContain(id);
  });

  it("answers a name of null for a starter whose name is gone, and holds no email, access or hint", async () => {
    const scanId = await startScan({ bearer: "elc_ada" });
    await test.raw
      .update(scans)
      .set({ startedBy: null, startHint: { cliVersion: "0.28.0", terminal: true, json: false, agent: "unknown" } })
      .where(eq(scans.id, scanId));

    const text = await (await callAs(app, tenantId, `/scans/${scanId}`, {})).text();

    expect(AnswerSchema.parse(JSON.parse(text)).data).toMatchObject({ startedBy: { name: null }, startChannel: "cli" });
    expect(text).not.toMatch(/example\.com|cliAccess|cli_access|startHint|cliVersion|0\.28\.0/);
  });
});

describe("what the database refuses", () => {
  const insert = async (over: Partial<typeof scans.$inferInsert>) => {
    const repoId = await seedRepo(test, tenantId, `https://github.com/octocat/refuse-${(counter += 1)}`);
    return test.raw
      .insert(scans)
      .values(scanValues(tenantId, repoId, `starter-refuse-${counter}`, NOW.toISOString(), over))
      .then(
        () => undefined,
        (cause: unknown) => pgErrorConstraint(cause),
      );
  };

  it.each([
    {
      name: "a starter without a Start channel",
      over: (): Partial<typeof scans.$inferInsert> => ({ startedBy: adaParty }),
      constraint: "scans_start_starter_channel",
    },
    {
      name: "a CLI access on a channel that is not cli",
      over: (): Partial<typeof scans.$inferInsert> => ({ startChannel: "dashboard", cliAccessId: adaAccessId }),
      constraint: "scans_start_cli_access_channel",
    },
    {
      name: "a starter on a pull request",
      over: (): Partial<typeof scans.$inferInsert> => ({ startedBy: adaParty, startChannel: "pull_request" }),
      constraint: "scans_start_pull_request_starter",
    },
  ])("refuses $name", async ({ over, constraint }) => {
    expect(await insert(over())).toBe(constraint);
  });
});
