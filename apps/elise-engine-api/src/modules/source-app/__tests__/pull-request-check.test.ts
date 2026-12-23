import { eq } from "drizzle-orm";
import { Effect } from "effect";
import {
  authUser,
  platformMasterPlans,
  scanFiles,
  scanFindings,
  scanFindingTriage,
  scanRunnerJobs,
  scanRepos,
  scans,
  tenantRunners,
  tenantSourceAppInstalls,
  tenantSourcePullScans,
  tenantSourcePulls,
  tenantSourceRepoChecks,
  tenantSubscriptions,
} from "@repo/db-elise";
import { FINDING_NEEDS_NOTE_CODE, type FindingTriageBody } from "@repo/contracts/elise";
import { z } from "zod";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fakeBindings, TEST_DATA_MASTER_KEY, testExecutionContext } from "#/__tests__/fake-bindings";
import { fakeSourceForge } from "#/__tests__/fake-source-forge";
import { giveDataKey } from "#/__tests__/sealed-test-helpers";
import { callAs, tenantRouteApp } from "#/__tests__/tenant-route-harness";
import { asTenant, openTestDb, scanValues, seedTenant, type TestDb } from "#/__tests__/test-db";
import { testDeps } from "#/__tests__/test-deps";
import { realAppDeps } from "#/lib/app-deps";
import { effectInCallback } from "#/lib/effect-query";
import { claimPairingEffect, createRunnerEffect } from "#/modules/runners/queries";
import { tenantScanRepo } from "#/modules/scan-ledger";
import { recheckPullBasesSvc, recheckPullStatusesSvc, syncPullStatusSvc } from "#/modules/source-app/handlers";
import { openKnownPullsEffect } from "#/modules/source-app/queries";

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

type PullBody = {
  action?: string;
  sha?: string;
  base?: string;
  draft?: boolean;
  headRepo?: string | null;
  number?: number;
  currentSha?: string | null;
};

const pullRequest = async ({
  action = "opened",
  sha = "sha-1",
  base = "main",
  draft,
  headRepo = "acme/WIDGETS",
  number = 7,
  currentSha = sha,
}: PullBody = {}) => {
  if (currentSha === null) forge.heads.delete(`${REPO}#${number}`);
  else forge.heads.set(`${REPO}#${number}`, { headSha: currentSha, headRepo, baseRef: base });
  const raw = JSON.stringify({
    action,
    installation: { id: INSTALL },
    repository: { full_name: "Acme/Widgets" },
    pull_request: {
      number,
      head_sha: sha,
      head_ref: "feature/login",
      base_ref: base,
      draft,
    },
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

const reportsBucket = fakeBindings().env.REPORTS;

const syncOf = (scanId: string) =>
  Effect.runPromise(
    syncPullStatusSvc(
      test.http,
      () => forge.gateway,
      { reports: reportsBucket, masterKey: undefined },
      accountId,
      scanId,
    ),
  );

const recheck = () =>
  Effect.runPromise(
    recheckPullStatusesSvc(test.http, () => forge.gateway, { reports: reportsBucket, masterKey: undefined }),
  );

type Removal = { from: number; to: number; after: number };
type FileChange = {
  path: string;
  added?: readonly (readonly [number, number])[];
  changed?: readonly (readonly [number, number])[];
  removed?: readonly Removal[];
};

const keepChangedLines = async (scanId: string, files: FileChange[]) => {
  const body = JSON.stringify({
    base: "b",
    head: "h",
    files: files.map((file) => ({ added: [], changed: [], removed: [], ...file })),
  });
  const r2Key = `accounts/${accountId}/scans/${scanId}/changed-lines.json`;
  await reportsBucket.put(r2Key, body);
  await test.raw.insert(scanFiles).values({
    tenantId: accountId,
    scanId,
    name: "changed-lines.json",
    r2Key,
    sizeBytes: body.length,
    contentType: "application/json",
  });
};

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
  await test.raw.delete(tenantSourcePulls);
  await test.raw.delete(tenantSourceRepoChecks);
  forge.writes.failing = false;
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
    ["a head in another repo", { headRepo: "stranger/widgets" }],
    ["a pull request whose head repo Source does not name", { headRepo: null }],
    ["a draft", { draft: true }],
    ["a pull request nobody asked a Scan for (labeled)", { action: "labeled" }],
  ] as const)("starts nothing for %s", async (_name, change) => {
    await turnOn();

    const { started } = await pullRequest(change);

    expect([started, await pullScans(), forge.statuses.filter((s) => s.state !== "failure")]).toEqual([[], [], []]);
  });

  it("starts nothing for a repo whose check is off", async () => {
    const { started } = await pullRequest();

    expect(started).toEqual([]);
  });

  it("asks Source to deliver again, and marks nothing, when it cannot read where the head is", async () => {
    await turnOn();

    const { res, started } = await pullRequest({ currentSha: null });

    expect([res.ok, started, forge.statuses]).toEqual([false, [], []]);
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

  it("shows failure with fixed public text, never the reason, when the Runner cannot do a diff Scan", async () => {
    await turnOn({ runnerId: otherRunnerId });

    const { started } = await pullRequest();

    const fixed = "Elise could not start the Scan for this pull request";
    expect(started).toEqual([]);
    expect(forge.statusOf(REPO, 7, "sha-1")).toMatchObject({ state: "failure", text: fixed });
    expect(forge.cardOf(REPO, 7)?.markdown).toContain(fixed);
    expect(forge.cardOf(REPO, 7)?.markdown).not.toContain("diff_scan");
  });

  it("starts nothing for an edit that did not change the base of a pull request it never scanned", async () => {
    await turnOn();

    const { started } = await pullRequest({ action: "edited" });

    expect([started, await pullScans()]).toEqual([[], []]);
  });

  it("stops the Scan of a pull request that a push turned into a draft", async () => {
    await turnOn();
    await pullRequest();
    const [old] = await pullScans();

    const { started } = await pullRequest({ action: "synchronize", sha: "sha-2", draft: true });

    expect([started, (await scanRow(old.scanId ?? "")).status]).toEqual([[], "stopped"]);
  });

  it.each([
    ["a claim that was never attached to a Scan and is old", 10 * 60 * 1000, 1],
    ["a claim that is still being started", 1000, 0],
  ] as const)("handles %s", async (_name, ageMs, expected) => {
    await turnOn();
    await test.raw.insert(tenantSourcePullScans).values({
      tenantId: accountId,
      installId: INSTALL,
      repo: REPO,
      prNumber: 7,
      headSha: "sha-1",
      baseRef: "main",
      scanId: null,
      createdAt: new Date(Date.now() - ageMs),
    });

    const { started } = await pullRequest();

    expect(started).toHaveLength(expected);
  });
});

describe("a webhook that arrives out of order", () => {
  const knownHead = async () => (await test.raw.select().from(tenantSourcePulls))[0]?.headSha;

  beforeEach(async () => {
    await test.raw.delete(tenantSourcePulls);
    forge.heads.clear();
  });

  it("leaves the Scan of the real head running when the event of an older head is delivered again", async () => {
    await turnOn();
    await pullRequest();
    await pullRequest({ action: "synchronize", sha: "sha-2" });
    const [, fresh] = await pullScans();

    const { started } = await pullRequest({ action: "synchronize", sha: "sha-1", currentSha: "sha-2" });

    expect([started, await knownHead(), (await scanRow(fresh.scanId ?? "")).status]).toEqual([[], "sha-2", "queued"]);
  });

  it("leaves the Scan of the real head running when the event of an older head arrives late", async () => {
    await turnOn();
    await pullRequest({ sha: "sha-2" });
    const [fresh] = await pullScans();

    const { started } = await pullRequest({ action: "synchronize", sha: "sha-1", currentSha: "sha-2" });

    expect([started, await knownHead(), (await scanRow(fresh.scanId ?? "")).status]).toEqual([[], "sha-2", "queued"]);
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

  it.each(["opened", "synchronize"])("starts nothing for a late %s event of a closed pull request", async (action) => {
    await turnOn();
    await pullRequest();
    await pullRequest({ action: "closed" });

    const late = await pullRequest({ action });

    expect(late.started).toHaveLength(0);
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
    line: 10,
    origin: "new" as const,
  });

  const unproven = (scanId: string, estimatedSeverity: "high" | "low" | null) => ({
    tenantId: accountId,
    scanId,
    findingId: `${scanId}-unproven`,
    fingerprint: "u".repeat(64),
    status: "needs_validation" as const,
    severity: null,
    estimatedSeverity,
    title: "maybe a problem",
    class: "authz",
    file: "src/a.ts",
    line: 10,
    origin: "new" as const,
  });

  const endedScan = async (
    rows: (scanId: string) => (typeof scanFindings.$inferInsert)[],
    diff: FileChange[] | null,
  ) => {
    await turnOn();
    await pullRequest();
    const [pull] = await pullScans();
    const scanId = pull.scanId ?? "";
    await test.raw
      .update(scans)
      .set({ status: "succeeded", partial: false, finishedAt: NOW, commitSha: "sha-1" })
      .where(eq(scans.id, scanId));
    if (diff !== null) await keepChangedLines(scanId, diff);
    const found = rows(scanId);
    if (found.length > 0) await test.raw.insert(scanFindings).values(found);
    await syncOf(scanId);
    return forge.statusOf(REPO, 7, "sha-1");
  };

  const touchesA: FileChange[] = [{ path: "src/a.ts", changed: [[10, 10]] }];

  it.each([
    ["a file the pull request changed, with no line", "src/a.ts", "failure"],
    ["a file the pull request left alone, with no line", "src/other.ts", "success"],
  ] as const)("does not pass a critical finding it cannot place: %s", async (_name, file, state) => {
    const status = await endedScan((scanId) => [{ ...finding(scanId, 1, "critical"), file, line: null }], touchesA);

    expect(status).toMatchObject({ state });
  });

  it.each([
    ["a critical finding the pull request does not touch", [{ path: "src/other.ts", changed: [[1, 1]] }], "success"],
    ["a critical finding on a line the pull request changed", touchesA, "failure"],
    [
      "a critical finding whose guard the pull request removed",
      [{ path: "src/a.ts", removed: [{ from: 9, to: 9, after: 9 }] }],
      "failure",
    ],
    ["a critical finding in a file that was only renamed", [], "success"],
  ] as const)("judges only what the pull request introduced: %s", async (_name, diff, state) => {
    const status = await endedScan((scanId) => [finding(scanId, 1, "critical")], [...diff]);

    expect(status).toMatchObject({ state });
  });

  it.each([
    ["an introduced finding no one proved, estimated high", "high", "failure"],
    ["an introduced finding no one proved, with no estimate", null, "failure"],
    ["an introduced finding no one proved, estimated low", "low", "success"],
  ] as const)("is failure or success for %s", async (_name, estimate, state) => {
    const status = await endedScan((scanId) => [unproven(scanId, estimate)], touchesA);

    expect(status).toMatchObject({ state });
  });

  it("passes an unproven finding the pull request did not touch", async () => {
    const status = await endedScan((scanId) => [unproven(scanId, "high")], [{ path: "src/b.ts", added: [[1, 2]] }]);

    expect(status).toMatchObject({ state: "success" });
  });

  it("fails, and says so, when the Scan kept no list of changed lines", async () => {
    const status = await endedScan(() => [], null);

    expect(status).toMatchObject({ state: "failure", text: expect.stringContaining("which lines") });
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
      .set({ ...ended, finishedAt: ended.status === "running" ? null : NOW, commitSha: "sha-1" })
      .where(eq(scans.id, scanId));
    await keepChangedLines(scanId, touchesA);
    if (severities.length > 0)
      await test.raw
        .insert(scanFindings)
        .values(severities.map((severity, index) => finding(scanId, index + 1, severity)));

    await syncOf(scanId);

    expect(forge.statusOf(REPO, 7, "sha-1")).toMatchObject({ state });
  });
});

describe("a Scan that did not read the pull request's head", () => {
  const readCommit = async (commitSha: string | null) => {
    await turnOn();
    await pullRequest();
    const [pull] = await pullScans();
    const scanId = pull.scanId ?? "";
    await test.raw
      .update(scans)
      .set({ status: "succeeded", partial: false, finishedAt: NOW, commitSha })
      .where(eq(scans.id, scanId));
    await keepChangedLines(scanId, []);
    await syncOf(scanId);
    return forge.statusOf(REPO, 7, "sha-1");
  };

  it.each([
    ["the head", "sha-1", "success"],
    ["the head in capitals", "SHA-1", "success"],
    ["another commit, as when the branch moved", "sha-0", "failure"],
    ["no commit at all", null, "failure"],
  ] as const)("reads %s", async (_name, commitSha, state) => {
    expect(await readCommit(commitSha)).toMatchObject({ state });
  });

  it("says why it failed", async () => {
    expect(await readCommit("sha-0")).toMatchObject({ text: expect.stringContaining("head") });
  });
});

describe("a decision on an introduced Finding", () => {
  const FP = "d".repeat(64);

  beforeAll(async () => {
    await giveDataKey(test, accountId);
  });
  const critical = (scanId: string, status: "confirmed" | "needs_validation" = "confirmed") => ({
    tenantId: accountId,
    scanId,
    findingId: `${scanId}-1`,
    fingerprint: FP,
    status,
    severity: status === "confirmed" ? ("critical" as const) : null,
    title: "problem",
    class: "authz",
    file: "src/a.ts",
    line: 10,
    origin: "new" as const,
  });

  const withIntroduced = async (
    found: { alsoInFullScan?: boolean; status?: "confirmed" | "needs_validation" } = {},
  ) => {
    const { alsoInFullScan = true, status = "confirmed" } = found;
    await turnOn();
    await pullRequest();
    const [pull] = await pullScans();
    const scanId = pull.scanId ?? "";
    await test.raw
      .update(scans)
      .set({ status: "succeeded", partial: false, finishedAt: NOW, commitSha: "sha-1" })
      .where(eq(scans.id, scanId));
    await keepChangedLines(scanId, [{ path: "src/a.ts", changed: [[10, 10]] }]);
    await test.raw.insert(scanFindings).values(critical(scanId, status));
    if (alsoInFullScan) {
      const diffScan = await scanRow(scanId);
      const baseId = `${scanId}-base`;
      await test.raw
        .insert(scans)
        .values(scanValues(accountId, diffScan.repoId ?? "", baseId, "2026-12-01T00:00:00Z", { repo: diffScan.repo }));
      await test.raw.insert(scanFindings).values(critical(baseId));
    }
    await syncOf(scanId);
    return scanId;
  };

  const decide = async (body: Omit<FindingTriageBody, "repo" | "fingerprint">) => {
    const [repo] = await test.raw.select().from(scanRepos).where(eq(scanRepos.tenantId, accountId));
    return callAs(app, accountId, "/findings/triage", {
      method: "PUT",
      userId: OWNER,
      env: { SOURCE_APP_SECRET: "secret", REPORTS: reportsBucket },
      body: { repo: repo.url, fingerprint: FP, ...body },
    });
  };

  const state = () => forge.statusOf(REPO, 7, "sha-1")?.state;

  it("turns the status to success at once for a false positive, and back to failure when it is undone", async () => {
    await withIntroduced();
    const before = state();

    const marked = await decide({ status: "false_positive" });
    const dismissed = state();
    const undone = await decide({ status: "open" });

    expect([before, marked.status, dismissed, undone.status, state()]).toEqual([
      "failure",
      200,
      "success",
      200,
      "failure",
    ]);
  });

  it("turns the status to success for an accepted risk, and to failure again once it expires", async () => {
    await withIntroduced();

    const accepted = await decide({ status: "accepted_risk", note: "behind the VPN", acceptDays: 30 });
    const whileOpen = state();
    await test.raw.update(scanFindingTriage).set({ acceptedUntil: new Date("2026-12-01T00:00:00Z") });
    await Effect.runPromise(
      recheckPullStatusesSvc(test.http, () => forge.gateway, { reports: reportsBucket, masterKey: undefined }),
    );

    expect([accepted.status, whileOpen, state()]).toEqual([200, "success", "failure"]);
  });

  describe("when only the diff Scan found it", () => {
    beforeEach(async () => {
      await test.raw.delete(scanFindingTriage);
      await test.raw.delete(scanFindings).where(eq(scanFindings.fingerprint, FP));
    });

    it("takes a false positive and an accepted risk, and the status follows each", async () => {
      await withIntroduced({ alsoInFullScan: false });

      const dismissed = await decide({ status: "false_positive" });
      const afterDismissal = state();
      await decide({ status: "open" });
      const accepted = await decide({ status: "accepted_risk", note: "behind the VPN", acceptDays: 30 });

      expect([dismissed.status, afterDismissal, accepted.status, state()]).toEqual([200, "success", 200, "success"]);
    });

    it("asks what was checked before it dismisses an unproven one, and then takes the note", async () => {
      await withIntroduced({ alsoInFullScan: false, status: "needs_validation" });

      const bare = await decide({ status: "false_positive" });
      const withNote = await decide({ status: "false_positive", note: "the guard is in the gateway" });

      expect([bare.status, await bare.json(), withNote.status, state()]).toEqual([
        400,
        expect.objectContaining({ error: expect.objectContaining({ code: FINDING_NEEDS_NOTE_CODE }) }),
        200,
        "success",
      ]);
    });
  });

  it("is put right by the daily recheck when the write of an undone decision failed", async () => {
    await withIntroduced();
    await decide({ status: "false_positive" });
    forge.writes.failing = true;
    await decide({ status: "open" });
    const stale = state();
    forge.writes.failing = false;

    await recheck();

    expect([stale, state()]).toEqual(["success", "failure"]);
  });
});

describe("a status that was never written, or a Scan that ended without a webhook", () => {
  const startedScan = async (runner = runnerId) => {
    await turnOn({ runnerId: runner });
    await pullRequest();
    const [pull] = await pullScans();
    return pull.scanId ?? "";
  };

  it("is written by the daily recheck when the end of the Scan could not be reported", async () => {
    const scanId = await startedScan();
    await test.raw.update(scans).set({ status: "failed", finishedAt: NOW }).where(eq(scans.id, scanId));

    await recheck();

    expect(forge.statusOf(REPO, 7, "sha-1")).toMatchObject({ state: "failure" });
  });

  it("fails a Scan that has stopped reporting, with its own words", async () => {
    const scanId = await startedScan();
    await test.raw
      .update(scans)
      .set({ updatedAt: new Date(Date.now() - 2 * 60 * 60 * 1000) })
      .where(eq(scans.id, scanId));

    await recheck();

    expect(forge.statusOf(REPO, 7, "sha-1")).toMatchObject({
      state: "failure",
      text: expect.stringContaining("stopped reporting"),
    });
  });

  it("is written when the Runner of the check is removed", async () => {
    const doomed = await newRunner("doomed-runner", OWNER, ["git", "tanstack", "diff_scan"]);
    const scanId = await startedScan(doomed);
    await test.raw.insert(scanRunnerJobs).values({
      scanId,
      tenantId: accountId,
      runnerId: doomed,
      state: "claimed",
      claimedAt: NOW,
      repoUrl: `https://source.tanstack.com/${REPO}`,
      prompt: "",
      optionsJson: "{}",
      priorsJson: "{}",
    });

    const res = await callAs(app, accountId, `/runners/${doomed}`, {
      method: "DELETE",
      userId: OWNER,
      env: { SOURCE_APP_SECRET: "secret", REPORTS: reportsBucket },
    });

    expect([res.status, (await scanRow(scanId)).status, forge.statusOf(REPO, 7, "sha-1")]).toMatchObject([
      200,
      "stopped",
      { state: "failure", text: expect.stringContaining("stopped") },
    ]);
  });
});

const tickBases = async () => {
  const bindings = fakeBindings();
  const cronDeps = testDeps({
    scanRepo: (_env, db) => tenantScanRepo(db, TEST_DATA_MASTER_KEY),
    monthSpend: realAppDeps.monthSpend,
    holdCredit: realAppDeps.holdCredit,
    releaseCredit: realAppDeps.releaseCredit,
    connectedRunnerSources: realAppDeps.connectedRunnerSources,
  });
  await Effect.runPromise(
    recheckPullBasesSvc(await Effect.runPromise(openKnownPullsEffect(test.http)), (tenantId) => ({
      env: bindings.env,
      deps: cronDeps,
      gateway: forge.gateway,
      accountId: tenantId,
      now: new Date(),
      mailboxOf: (tokenHash) => cronDeps.runnerMailbox(bindings.env, tokenHash),
      tenant: (run) => effectInCallback((callback) => asTenant(test, tenantId, callback), run),
    })),
  );
  return bindings.createdFull;
};

const retarget = (baseRef: string) => forge.heads.set(`${REPO}#7`, { headSha: "sha-1", headRepo: REPO, baseRef });

describe("a pull request that moves to another base, which Source does not announce", () => {
  beforeEach(async () => {
    await test.raw.delete(tenantSourcePulls);
  });

  it("takes the old status away and scans against the new base, once", async () => {
    await turnOn();
    await pullRequest();
    const [old] = await pullScans();
    retarget("release");

    const started = await tickBases();
    const again = await tickBases();

    expect(started[0]?.params).toMatchObject({ kind: "diff", options: { diffBase: "release" } });
    expect([again, (await scanRow(old.scanId ?? "")).status]).toEqual([[], "stopped"]);
    expect(forge.statusOf(REPO, 7, "sha-1")).toMatchObject({ state: "pending" });
  });

  it("scans again when it moves back to a base it was scanned against", async () => {
    await turnOn();
    await pullRequest();
    retarget("release");
    await tickBases();
    retarget("main");

    const started = await tickBases();

    expect(started[0]?.params).toMatchObject({ options: { diffBase: "main" } });
  });

  it("does nothing while the base is the same", async () => {
    await turnOn();
    await pullRequest();

    expect(await tickBases()).toEqual([]);
  });
});

describe("a pull request whose webhook was cut off before its Scan was made", () => {
  beforeEach(async () => {
    await test.raw.delete(tenantSourcePulls);
  });

  const cutOff = async () => {
    await turnOn();
    await pullRequest();
    await test.raw.update(tenantSourcePullScans).set({ scanId: null, createdAt: new Date(0) });
  };

  it("gets its Scan from the cron, once", async () => {
    await cutOff();

    const started = await tickBases();

    expect([started.length, await tickBases()]).toEqual([1, []]);
  });

  it("is left alone when its last webhook is old", async () => {
    await cutOff();
    await test.raw.update(tenantSourcePulls).set({ updatedAt: new Date(0) });

    expect(await tickBases()).toEqual([]);
  });
});

describe("two Runner owners and one check", () => {
  it("refuses a second Runner owner who tries to take over a check that is on, and keeps the first", async () => {
    const { partyId } = await seedTenant(test, "second-owner-party");
    await test.raw
      .insert(authUser)
      .values({ id: "second-owner", name: "Bo", email: "bo@example.com", emailVerified: true, partyId })
      .onConflictDoNothing();
    const secondRunner = await newRunner("second-runner", "second-owner", ["git", "tanstack", "diff_scan"]);
    await turnOn();

    const taken = await turnOn({ runnerId: secondRunner }, "second-owner");

    const [kept] = await test.raw.select().from(tenantSourceRepoChecks);
    expect([taken.status, kept?.runnerId, kept?.ownerUserId]).toEqual([403, runnerId, OWNER]);
  });
});
