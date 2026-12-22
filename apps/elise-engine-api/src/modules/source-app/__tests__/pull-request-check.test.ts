import { eq } from "drizzle-orm";
import { Effect } from "effect";
import {
  authUser,
  platformMasterPlans,
  scanFindings,
  scans,
  tenantRunners,
  tenantSourceAppInstalls,
  tenantSourcePullScans,
  tenantSourceRepoChecks,
  tenantSubscriptions,
} from "@repo/db-elise";
import { z } from "zod";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fakeBindings, testExecutionContext } from "#/__tests__/fake-bindings";
import { fakeSourceForge } from "#/__tests__/fake-source-forge";
import { callAs, tenantRouteApp } from "#/__tests__/tenant-route-harness";
import { openTestDb, seedTenant, type TestDb } from "#/__tests__/test-db";
import { realAppDeps } from "#/lib/app-deps";
import { claimPairingEffect, createRunnerEffect } from "#/modules/runners/queries";
import { syncPullStatusSvc } from "#/modules/source-app/handlers";

const WEBHOOK_SECRET = "source-webhook-secret";
const REPO = "acme/widgets";
const INSTALL = "inst-pr";
const OWNER = "runner-owner-login";
const STRANGER = "someone-without-a-runner";
const NOW = new Date("2026-12-23T09:00:00Z");
const hex = (bytes: ArrayBuffer) =>
  [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");

const sign = async (body: string) => {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(WEBHOOK_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return `sha256=${hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)))}`;
};

let test: TestDb;
let accountId: string;
let runnerId: string;
let otherRunnerId: string;
let counter = 0;
const forge = fakeSourceForge();
const deps = {
  sourceApp: () => forge.gateway,
  connectedRunnerSources: realAppDeps.connectedRunnerSources,
};
const app = tenantRouteApp(() => test, deps);
const memberApp = tenantRouteApp(() => test, { ...deps, userHasPower: async () => false });

const CheckResponse = z.object({
  data: z
    .object({ id: z.string(), repo: z.string(), runnerId: z.string(), budgetCapUsd: z.number(), enabled: z.boolean() })
    .nullable(),
});
const ReposResponse = z.object({
  data: z.object({
    repos: z.array(z.object({ repo: z.string(), check: z.object({ enabled: z.boolean() }).nullable() })),
  }),
});

type CheckBody = { installId?: string; repo?: string; runnerId?: string; budgetCapUsd?: number };

const turnOn = (body: CheckBody = {}, as = OWNER, using = app) =>
  callAs(using, accountId, "/source-app/checks", {
    method: "PUT",
    userId: as,
    body: { installId: INSTALL, repo: REPO, runnerId, ...body },
  });

const checkIdOf = async () => (await test.raw.select().from(tenantSourceRepoChecks))[0]?.id ?? "";

type PullBody = { action?: string; sha?: string; base?: string; draft?: boolean; fork?: boolean; number?: number };

const pullRequest = async ({
  action = "opened",
  sha = "sha-1",
  base = "main",
  draft,
  fork,
  number = 7,
}: PullBody = {}) => {
  const raw = JSON.stringify({
    action,
    installation: { id: INSTALL },
    repository: { full_name: "Acme/Widgets" },
    pull_request: { number, head_sha: sha, head_ref: "feature/login", base_ref: base, draft, fork },
  });
  const bindings = fakeBindings({ SOURCE_APP_WEBHOOK_SECRET: WEBHOOK_SECRET });
  const headers = new Headers({
    "content-type": "application/json",
    "x-source-event": "pull_request",
    "x-source-delivery": `delivery-${(counter += 1)}`,
    "x-source-signature-256": await sign(raw),
  });
  const res = await app.fetch(
    new Request("http://localhost/source-app/webhook", { method: "POST", headers, body: raw }),
    bindings.env,
    testExecutionContext,
  );
  return { res, started: bindings.createdFull };
};

const pullScans = async () =>
  (await test.raw.select().from(tenantSourcePullScans).where(eq(tenantSourcePullScans.tenantId, accountId))).filter(
    (row) => row.scanId !== null,
  );
const scanRow = async (scanId: string) => (await test.raw.select().from(scans).where(eq(scans.id, scanId)))[0];

const syncOf = (scanId: string) =>
  Effect.runPromise(syncPullStatusSvc(test.http, () => forge.gateway, accountId, scanId));

const newRunner = async (name: string, owner: string, sources: string[]) => {
  const created = await Effect.runPromise(
    createRunnerEffect(test.http, {
      tenantId: accountId,
      actorUserId: owner,
      name,
      codeHash: `${name}-code`,
      expiresAt: new Date("2026-12-23T10:00:00Z"),
    }),
  );
  await Effect.runPromise(
    claimPairingEffect(test.http, { codeHash: `${name}-code`, tokenHash: `${name}-token`, now: NOW }),
  );
  await test.raw.update(tenantRunners).set({ jobSources: sources }).where(eq(tenantRunners.id, created.id));
  return created.id;
};

beforeAll(async () => {
  test = await openTestDb();
  const seeded = await seedTenant(test, "pr-check");
  accountId = seeded.tenantId;
  const [pro] = await test.raw.select().from(platformMasterPlans).where(eq(platformMasterPlans.key, "pro"));
  await test.raw
    .insert(tenantSubscriptions)
    .values({ tenantId: accountId, planId: pro.id, status: "active", source: "grant" });
  await test.raw
    .insert(authUser)
    .values({ id: OWNER, name: "Ada", email: "ada@example.com", emailVerified: true, partyId: seeded.partyId });
  runnerId = await newRunner("pr-runner", OWNER, ["git", "tanstack", "diff_scan"]);
  otherRunnerId = await newRunner("old-runner", OWNER, ["git", "tanstack"]);
  await test.raw.insert(tenantSourceAppInstalls).values({ tenantId: accountId, installId: INSTALL });
  forge.install(INSTALL, [REPO, "acme/gadgets"]);
});

beforeEach(async () => {
  await test.raw.delete(tenantSourcePullScans);
  await test.raw.delete(tenantSourceRepoChecks);
  await test.raw.update(scans).set({ status: "failed", finishedAt: NOW, step: null }).where(eq(scans.status, "queued"));
  forge.statuses.length = 0;
});

afterAll(async () => {
  await test.close();
});

describe("turning the pull request check on", () => {
  it("lets the Runner's owner turn it on for a repo of the install, at the Scan cap of $24", async () => {
    const res = await turnOn();
    const listed = ReposResponse.parse(
      await (await callAs(app, accountId, `/source-app/installs/${INSTALL}/included-repos`, { userId: OWNER })).json(),
    );

    expect([res.status, CheckResponse.parse(await res.json()).data]).toMatchObject([
      200,
      { repo: REPO, runnerId, budgetCapUsd: 24, enabled: true },
    ]);
    expect(listed.data.repos).toEqual([
      { repo: REPO, check: expect.objectContaining({ enabled: true }) },
      { repo: "acme/gadgets", check: null },
    ]);
  });

  it.each([
    ["a person who does not own the Runner", { as: STRANGER }, 403],
    ["a repo the install does not include", { body: { repo: "acme/secret" } }, 400],
    ["a Budget cap above $24", { body: { budgetCapUsd: 25 } }, 400],
    ["an install of another Account", { body: { installId: "inst-of-someone-else" } }, 404],
  ] as const)("refuses %s, and saves nothing", async (_name, change, status) => {
    const res = await turnOn("body" in change ? change.body : {}, "as" in change ? change.as : OWNER);

    expect([res.status, await test.raw.select().from(tenantSourceRepoChecks)]).toEqual([status, []]);
  });

  it("lets the owner lower the Budget cap, and gives it to every Scan of the repo", async () => {
    await turnOn({ budgetCapUsd: 6 });

    const { started } = await pullRequest();

    expect(started[0]?.params).toMatchObject({ options: { maxBudgetUsd: 6 } });
  });
});

describe("turning the pull request check off", () => {
  it.each([
    ["the Runner's owner", OWNER, app, 200, false],
    ["an Account admin who is not the owner", STRANGER, app, 200, false],
    ["a member who is neither", STRANGER, memberApp, 403, true],
  ] as const)("is %s's call: %s", async (_name, as, using, status, stillOn) => {
    await turnOn();
    const res = await callAs(using, accountId, `/source-app/checks/${await checkIdOf()}`, {
      method: "DELETE",
      userId: as,
    });

    const [kept] = await test.raw.select().from(tenantSourceRepoChecks);
    expect([res.status, kept?.enabled]).toEqual([status, stillOn]);
  });

  it("is done by revoking the Runner, and no pull request starts a Scan after it", async () => {
    await turnOn();
    await test.raw.update(tenantRunners).set({ revokedAt: NOW }).where(eq(tenantRunners.id, runnerId));
    const listed = ReposResponse.parse(
      await (await callAs(app, accountId, `/source-app/installs/${INSTALL}/included-repos`, { userId: OWNER })).json(),
    );

    const { started } = await pullRequest();

    expect([listed.data.repos[0]?.check?.enabled, started]).toEqual([false, []]);
    await test.raw.update(tenantRunners).set({ revokedAt: null }).where(eq(tenantRunners.id, runnerId));
  });
});

describe("a pull request starts a diff Scan", () => {
  it("queues a diff Scan of the head against the base on the owner's Runner, and shows pending for that commit", async () => {
    await turnOn();

    const { res, started } = await pullRequest();

    const [pull] = await pullScans();
    expect(res.status).toBe(200);
    expect(started[0]?.params).toMatchObject({
      kind: "diff",
      runnerId,
      ref: "feature/login",
      options: { diffBase: "main", maxBudgetUsd: 24 },
    });
    expect(await scanRow(pull.scanId ?? "")).toMatchObject({ kind: "diff", status: "queued" });
    expect(forge.statusOf(REPO, 7, "sha-1")).toMatchObject({ state: "pending" });
  });

  it("starts one Scan when the same webhook is delivered twice, and never retries a Scan that failed", async () => {
    await turnOn();

    const first = await pullRequest();
    const second = await pullRequest();
    await test.raw.update(scans).set({ status: "failed", finishedAt: NOW }).where(eq(scans.kind, "diff"));
    const third = await pullRequest({ action: "edited" });

    expect([first.started.length, second.started.length, third.started.length]).toEqual([1, 0, 0]);
    expect(await pullScans()).toHaveLength(1);
  });

  it.each([
    ["a fork", { fork: true }],
    ["a draft", { draft: true }],
    ["a pull request nobody asked a Scan for (labeled)", { action: "labeled" }],
  ] as const)("starts nothing for %s", async (_name, change) => {
    await turnOn();

    const { started } = await pullRequest(change);

    expect([started, await pullScans(), forge.statuses]).toEqual([[], [], []]);
  });

  it("starts nothing for a repo whose check is off", async () => {
    const { started } = await pullRequest();

    expect(started).toEqual([]);
  });

  it("starts a Scan when a draft is marked ready", async () => {
    await turnOn();

    const { started } = await pullRequest({ action: "ready_for_review" });

    expect(started).toHaveLength(1);
  });

  it("runs the Scans of two pull requests of one repo side by side", async () => {
    await turnOn();

    const one = await pullRequest({ number: 1 });
    const two = await pullRequest({ number: 2 });

    expect([one.started.length, two.started.length]).toEqual([1, 1]);
  });

  it("shows failure with the reason when the Runner cannot do a diff Scan", async () => {
    await turnOn({ runnerId: otherRunnerId });

    const { started } = await pullRequest();

    expect(started).toEqual([]);
    expect(forge.statusOf(REPO, 7, "sha-1")).toMatchObject({
      state: "failure",
      text: expect.stringContaining("Elise could not start the Scan"),
    });
  });
});

describe("a pull request changes while its Scan runs", () => {
  it("stops the running Scan on a new commit and scans only the newest, with no status for the replaced commit after pending", async () => {
    await turnOn();
    await pullRequest();
    const [old] = await pullScans();

    const { started } = await pullRequest({ action: "synchronize", sha: "sha-2" });
    await syncOf(old.scanId ?? "");

    const [, fresh] = await pullScans();
    expect(started).toHaveLength(1);
    expect((await scanRow(old.scanId ?? "")).status).toBe("stopped");
    expect((await scanRow(fresh.scanId ?? "")).status).toBe("queued");
    expect(forge.statuses.map(({ sha, state }) => [sha, state])).toEqual([
      ["sha-1", "pending"],
      ["sha-2", "pending"],
    ]);
  });

  it("starts a new Scan against the new base, and stops the one against the old base", async () => {
    await turnOn();
    await pullRequest();
    const [old] = await pullScans();

    const { started } = await pullRequest({ action: "edited", base: "release" });

    expect(started[0]?.params).toMatchObject({ options: { diffBase: "release" } });
    expect((await scanRow(old.scanId ?? "")).status).toBe("stopped");
  });

  it("stops the Scan when the pull request is closed, and starts a fresh one if it is reopened", async () => {
    await turnOn();
    await pullRequest();
    const [old] = await pullScans();

    await pullRequest({ action: "closed" });
    const reopened = await pullRequest({ action: "reopened" });

    expect((await scanRow(old.scanId ?? "")).status).toBe("stopped");
    expect(reopened.started).toHaveLength(1);
  });
});

describe("the status of a pull request once its Scan ends", () => {
  const finding = (scanId: string, index: number, severity: "critical" | "medium" | "low") => ({
    tenantId: accountId,
    scanId,
    findingId: `${scanId}-${index}`,
    fingerprint: `${index}`.repeat(64).slice(0, 64),
    status: "confirmed" as const,
    severity,
    title: `problem ${index}`,
    class: "authz",
    file: "src/a.ts",
    origin: "new" as const,
  });

  it.each([
    ["a complete Scan with nothing over the limits", { status: "succeeded", partial: false }, [], "success"],
    ["low findings only", { status: "succeeded", partial: false }, ["low", "low"], "success"],
    [
      "3 medium findings, the limit",
      { status: "succeeded", partial: false },
      ["medium", "medium", "medium"],
      "success",
    ],
    ["4 medium findings", { status: "succeeded", partial: false }, ["medium", "medium", "medium", "medium"], "failure"],
    ["a critical finding", { status: "succeeded", partial: false }, ["critical"], "failure"],
    ["a Scan that ran only partly", { status: "succeeded", partial: true }, [], "failure"],
    ["a Scan that failed", { status: "failed", partial: null }, [], "failure"],
    ["a Scan that was stopped", { status: "stopped", partial: null }, [], "failure"],
    ["a Scan still running", { status: "running", partial: null }, [], "pending"],
  ] as const)("is %s: %s", async (_name, ended, severities, state) => {
    await turnOn();
    await pullRequest();
    const [pull] = await pullScans();
    const scanId = pull.scanId ?? "";
    await test.raw
      .update(scans)
      .set({ ...ended, finishedAt: ended.status === "running" ? null : NOW })
      .where(eq(scans.id, scanId));
    if (severities.length > 0)
      await test.raw
        .insert(scanFindings)
        .values(severities.map((severity, index) => finding(scanId, index + 1, severity)));

    await syncOf(scanId);

    expect(forge.statusOf(REPO, 7, "sha-1")).toMatchObject({ state });
  });
});
