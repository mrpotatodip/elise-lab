import { eq } from "drizzle-orm";
import { Effect } from "effect";
import {
  authUser,
  platformMasterPlans,
  scanFiles,
  scanFindings,
  scans,
  tenantRunners,
  tenantSourceAppInstalls,
  tenantSourcePullScans,
  tenantSourcePulls,
  tenantSourceRepoChecks,
  tenantSubscriptions,
} from "@repo/db-elise";
import { z } from "zod";
import { SourcePullSchema } from "@repo/contracts/elise";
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
const INSTALL = "inst-card";
const OWNER = "card-runner-owner";
const STRANGER = "card-stranger";
const NOW = new Date("2026-12-23T09:00:00Z");
const DASHBOARD = "https://elise.test";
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
let counter = 0;
const forge = fakeSourceForge();
const deps = {
  sourceApp: () => forge.gateway,
  connectedRunnerSources: realAppDeps.connectedRunnerSources,
};
const app = tenantRouteApp(() => test, deps);

const PageResponse = z.object({ data: SourcePullSchema.nullable() });

const turnOn = () =>
  callAs(app, accountId, "/source-app/checks", {
    method: "PUT",
    userId: OWNER,
    body: { installId: INSTALL, repo: REPO, runnerId },
  });

type PullBody = {
  action?: string;
  sha?: string;
  headRepo?: string | null;
  headRef?: string;
  number?: number;
};

const pullRequest = async ({
  action = "opened",
  sha = "sha-1",
  headRepo = "acme/widgets",
  headRef = "feature/login",
  number = 7,
}: PullBody = {}) => {
  forge.heads.set(`${REPO}#${number}`, { headSha: sha, headRepo, baseRef: "main" });
  const raw = JSON.stringify({
    action,
    installation: { id: INSTALL },
    repository: { full_name: "acme/widgets" },
    pull_request: {
      number,
      head_sha: sha,
      head_ref: headRef,
      base_ref: "main",
    },
  });
  const bindings = fakeBindings({ SOURCE_APP_WEBHOOK_SECRET: WEBHOOK_SECRET });
  const headers = new Headers({
    "content-type": "application/json",
    "x-source-event": "pull_request",
    "x-source-delivery": `card-delivery-${(counter += 1)}`,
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

const keepChangedLines = async (scanId: string, path: string, changed: [number, number]) => {
  const body = JSON.stringify({ base: "b", head: "h", files: [{ path, added: [], changed: [changed], removed: [] }] });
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

const finding = (scanId: string, index: number, severity: "critical" | "high" | "medium") => ({
  tenantId: accountId,
  scanId,
  findingId: `${scanId}-${index}`,
  fingerprint: `${index}`.repeat(64).slice(0, 64),
  status: "confirmed" as const,
  severity,
  title: `SECRET-TITLE-${index}`,
  class: "authz",
  file: "src/secret-location.ts",
  line: 10,
  origin: "new" as const,
});

const unproven = (scanId: string) => ({
  tenantId: accountId,
  scanId,
  findingId: `${scanId}-unproven`,
  fingerprint: "u".repeat(64),
  status: "needs_validation" as const,
  severity: null,
  estimatedSeverity: "high" as const,
  title: "SECRET-TITLE-unproven",
  class: "authz",
  file: "src/secret-location.ts",
  line: 10,
  origin: "new" as const,
});

const endScan = async (
  scanId: string,
  ended: { status: "succeeded" | "failed" | "stopped"; partial: boolean | null },
) => {
  await test.raw
    .update(scans)
    .set({ ...ended, finishedAt: NOW, commitSha: "sha-1" })
    .where(eq(scans.id, scanId));
};

beforeAll(async () => {
  test = await openTestDb();
  const seeded = await seedTenant(test, "pr-card");
  accountId = seeded.tenantId;
  const [pro] = await test.raw.select().from(platformMasterPlans).where(eq(platformMasterPlans.key, "pro"));
  await test.raw
    .insert(tenantSubscriptions)
    .values({ tenantId: accountId, planId: pro.id, status: "active", source: "grant" });
  await test.raw
    .insert(authUser)
    .values({ id: OWNER, name: "Ada", email: "ada-card@example.com", emailVerified: true, partyId: seeded.partyId });
  const created = await Effect.runPromise(
    createRunnerEffect(test.http, {
      tenantId: accountId,
      actorUserId: OWNER,
      name: "card-runner",
      codeHash: "card-runner-code",
      expiresAt: new Date("2026-12-23T10:00:00Z"),
    }),
  );
  await Effect.runPromise(
    claimPairingEffect(test.http, { codeHash: "card-runner-code", tokenHash: "card-runner-token", now: NOW }),
  );
  await test.raw
    .update(tenantRunners)
    .set({ jobSources: ["git", "tanstack", "diff_scan"] })
    .where(eq(tenantRunners.id, created.id));
  runnerId = created.id;
  await test.raw.insert(tenantSourceAppInstalls).values({ tenantId: accountId, installId: INSTALL });
  forge.install(INSTALL, [REPO]);
});

beforeEach(async () => {
  await test.raw.delete(tenantSourcePullScans);
  await test.raw.delete(tenantSourcePulls);
  await test.raw.delete(tenantSourceRepoChecks);
  await test.raw.update(scans).set({ status: "failed", finishedAt: NOW, step: null }).where(eq(scans.status, "queued"));
  forge.statuses.length = 0;
  forge.cards.length = 0;
});

afterAll(async () => {
  await test.close();
});

describe("the card of a pull request", () => {
  it("shows the counts introduced by the pull request, and never a title, a location or code", async () => {
    await turnOn();
    await pullRequest();
    const [pull] = await pullScans();
    const scanId = pull.scanId ?? "";
    await endScan(scanId, { status: "succeeded", partial: false });
    await keepChangedLines(scanId, "src/secret-location.ts", [10, 10]);
    await test.raw
      .insert(scanFindings)
      .values([
        finding(scanId, 1, "critical"),
        finding(scanId, 2, "high"),
        finding(scanId, 3, "high"),
        unproven(scanId),
      ]);

    await syncOf(scanId);

    const card = forge.cardOf(REPO, 7);
    expect(card?.markdown).toContain("1 critical");
    expect(card?.markdown).toContain("2 high");
    expect(card?.markdown).toContain("1 unproven");
    expect(JSON.stringify(card)).not.toMatch(/SECRET|secret-location|authz/);
  });

  it("says it waits for the Scan while it runs, and links to the Scan and to the Elise page", async () => {
    await turnOn();

    await pullRequest();

    const [pull] = await pullScans();
    expect(forge.cardOf(REPO, 7)).toMatchObject({
      key: "elise-check",
      markdown: expect.stringContaining("Elise is scanning this pull request"),
      buttons: [
        { label: "Open Scan", url: `${DASHBOARD}/scans/${pull.scanId}` },
        {
          label: "Scan again",
          url: `${DASHBOARD}/source-app/pull?install=${INSTALL}&repo=acme%2Fwidgets&pr=7`,
        },
      ],
    });
  });

  it.each([
    ["failed", { status: "failed", partial: null }, "failed"],
    ["stopped", { status: "stopped", partial: null }, "stopped"],
    ["ran only partly", { status: "succeeded", partial: true }, "only partly"],
  ] as const)("says what went wrong when the Scan %s, and lists no finding", async (_name, ended, words) => {
    await turnOn();
    await pullRequest();
    const [pull] = await pullScans();
    const scanId = pull.scanId ?? "";
    await endScan(scanId, ended);
    await keepChangedLines(scanId, "src/secret-location.ts", [10, 10]);
    await test.raw.insert(scanFindings).values([finding(scanId, 1, "critical")]);

    await syncOf(scanId);

    const card = forge.cardOf(REPO, 7);
    expect(card?.markdown).toContain(words);
    expect(card?.markdown).not.toContain("Introduced by this pull request");
    expect(JSON.stringify(card)).not.toMatch(/SECRET|secret-location/);
  });
});

const PAGE = `/source-app/pulls/${INSTALL}/acme/widgets/7`;

const onPage = async (path: string, userId: string, method = "GET") => {
  const bindings = fakeBindings({ REPORTS: reportsBucket });
  const headers = new Headers({ "x-account-id": accountId, "x-test-user": userId });
  const res = await app.fetch(
    new Request(`http://localhost${path}`, { method, headers }),
    bindings.env,
    testExecutionContext,
  );
  return { res, started: bindings.createdFull };
};

const pageOf = async (userId: string) => {
  const { res } = await onPage(PAGE, userId);
  return { status: res.status, body: PageResponse.safeParse(await res.json()) };
};

describe("the Elise page behind the card's buttons", () => {
  it("shows the Runner owner the pull request and its Scan, and lets only the owner start one", async () => {
    await turnOn();
    await pullRequest();

    const owner = await pageOf(OWNER);
    const stranger = await pageOf(STRANGER);

    expect(owner.body.data?.data).toMatchObject({
      repo: REPO,
      prNumber: 7,
      headSha: "sha-1",
      sameRepo: true,
      canStart: true,
      scan: { status: "queued" },
    });
    expect(stranger.body.data?.data).toMatchObject({ canStart: false });
  });

  it.each([
    ["a critical finding", "critical", "failure"],
    ["one medium finding", "medium", "success"],
  ] as const)("gives the same answer as the status on Source: %s", async (_name, severity, state) => {
    await turnOn();
    await pullRequest();
    const [pull] = await pullScans();
    const scanId = pull.scanId ?? "";
    const running = await pageOf(OWNER);
    await endScan(scanId, { status: "succeeded", partial: false });
    await keepChangedLines(scanId, "src/secret-location.ts", [10, 10]);
    await test.raw.insert(scanFindings).values([finding(scanId, 1, severity)]);
    await syncOf(scanId);

    const page = await pageOf(OWNER);

    const status = forge.statusOf(REPO, 7, "sha-1");
    expect(running.body.data?.data?.result).toMatchObject({ state: "pending" });
    expect(page.body.data?.data?.result).toEqual({ state, text: status?.text });
    expect(status).toMatchObject({ state });
  });

  it("gives no answer when the newest Scan read an older head", async () => {
    await turnOn();
    await pullRequest();
    const [pull] = await pullScans();
    await endScan(pull.scanId ?? "", { status: "succeeded", partial: false });
    await test.raw.update(tenantSourcePulls).set({ headSha: "sha-2" });

    const page = await pageOf(OWNER);

    expect(page.body.data?.data).toMatchObject({ headSha: "sha-2", scan: { status: "succeeded" }, result: null });
  });

  it("starts nothing for a signed-in person who does not own the check's Runner", async () => {
    await turnOn();
    await pullRequest();

    const { res, started } = await onPage(`${PAGE}/scan`, STRANGER, "POST");

    expect([res.status, started, await pullScans()]).toMatchObject([403, [], [expect.anything()]]);
  });

  it("lets the owner scan the same commit again, and the card and status follow the new Scan", async () => {
    await turnOn();
    await pullRequest();
    const [first] = await pullScans();
    await endScan(first.scanId ?? "", { status: "failed", partial: null });

    const { res, started } = await onPage(`${PAGE}/scan`, OWNER, "POST");

    const [second, ...others] = await pullScans();
    expect([res.status, started.length, others]).toEqual([200, 1, []]);
    expect(second.scanId).not.toBe(first.scanId);
    expect(forge.cardOf(REPO, 7)?.buttons[0]).toMatchObject({ url: `${DASHBOARD}/scans/${second.scanId}` });
    expect(forge.statusOf(REPO, 7, "sha-1")).toMatchObject({ state: "pending" });
  });

  it("records the member who presses start on the page as the starter, on the dashboard channel", async () => {
    await turnOn();
    await pullRequest();
    const [first] = await pullScans();
    await endScan(first.scanId ?? "", { status: "failed", partial: null });
    const [owner] = await test.raw.select({ partyId: authUser.partyId }).from(authUser).where(eq(authUser.id, OWNER));

    await onPage(`${PAGE}/scan`, OWNER, "POST");

    const [second] = await pullScans();
    const startOf = async (scanId: string) =>
      (await test.raw.select().from(scans).where(eq(scans.id, scanId)))
        .map(({ startedBy, startChannel }) => ({ startedBy, startChannel }))
        .at(0);
    expect([await startOf(first.scanId ?? ""), await startOf(second.scanId ?? "")]).toEqual([
      { startedBy: null, startChannel: "pull_request" },
      { startedBy: owner.partyId, startChannel: "dashboard" },
    ]);
  });

  it("knows a fork's pull request, starts no Scan for it, and says on the card that forks are not scanned", async () => {
    await turnOn();

    const { started } = await pullRequest({ headRepo: "stranger/widgets" });

    const page = await pageOf(OWNER);
    expect([started, await pullScans()]).toEqual([[], []]);
    expect(page.body.data?.data).toMatchObject({ sameRepo: false, headRepo: "stranger/widgets", scan: null });
    expect(forge.cardOf(REPO, 7)).toMatchObject({
      markdown: expect.stringContaining("does not scan pull requests from forks"),
      buttons: [],
    });
  });

  it("refuses a fork's Scan, also for the owner, because the fork's own base branch cannot be trusted", async () => {
    await turnOn();
    await pullRequest({ headRepo: "stranger/widgets", headRef: "evil" });

    const { res, started } = await onPage(`${PAGE}/scan`, OWNER, "POST");
    const page = await pageOf(OWNER);

    expect([res.status, started, await pullScans()]).toEqual([400, [], []]);
    expect(page.body.data?.data).toMatchObject({ sameRepo: false, canStart: false });
  });

  it("fails the status of a fork's pull request and never passes it", async () => {
    await turnOn();

    await pullRequest({ headRepo: "stranger/widgets", sha: "fork-sha" });

    expect(forge.statusOf(REPO, 7, "fork-sha")).toMatchObject({ state: "failure" });
  });

  it("forgets a pull request that closed", async () => {
    await turnOn();
    await pullRequest();

    const before = (await pageOf(OWNER)).status;
    await pullRequest({ action: "closed" });

    expect([before, (await pageOf(OWNER)).status]).toEqual([200, 404]);
  });
});
