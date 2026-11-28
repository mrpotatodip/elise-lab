import { authUser, scanRepos, scanSignals, tenants } from "@repo/db-elise";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  DemoSchema,
  FileListSchema,
  FindingListSchema,
  REPO_LIMIT_PER_TENANT,
  ScanListSchema,
  ScanStatusSchema,
  UsageSchema,
} from "@repo/contracts/elise";
import { z } from "zod";
import { fakeTypeSafe } from "#/__tests__/fake-typesafe";
import { openTestDb, seedTenant, type TestDb } from "#/__tests__/test-db";
import { callAs, tenantRouteApp } from "#/__tests__/tenant-route-harness";

let test: TestDb;
const typesafe = fakeTypeSafe(0);
const app = tenantRouteApp(() => test, { sessionUserId: async () => "ada", typesafe: () => typesafe.gateway });

beforeAll(async () => {
  test = await openTestDb();
  const { partyId } = await seedTenant(test, "ada-home");
  await test.raw.insert(authUser).values({ id: "ada", name: "Ada Rossi", email: "ada@example.com", partyId });
});

afterAll(async () => {
  await test.close();
});

let accounts = 0;
const newAccount = async () => (await seedTenant(test, `real-${(accounts += 1)}`)).tenantId;

const read = async <S extends z.ZodType>(schema: S, accountId: string, path: string, method = "GET") =>
  schema.parse(
    z.object({ data: z.unknown() }).parse(await (await callAs(app, accountId, path, { method })).json()).data,
  );

const openDemo = (accountId: string) => read(DemoSchema, accountId, "/repos/demo", "POST");

const repoUrlOf = async (repoId: string) => {
  const [repo] = await test.raw.select({ url: scanRepos.url }).from(scanRepos).where(eq(scanRepos.id, repoId));
  return repo.url;
};

const findingsAt = async (accountId: string, repoId: string) =>
  (await read(FindingListSchema, accountId, `/findings?repo=${encodeURIComponent(await repoUrlOf(repoId))}`)).findings;

// -----
// Every number the engine answers over all of an Account's
// Repos.
// -----
const numbersOf = async (accountId: string) => {
  const usage = await read(UsageSchema, accountId, "/usage");
  const files = await read(FileListSchema, accountId, "/files");
  return {
    usage: [usage.scans, usage.spentUsd, usage.reservedUsd, usage.tokens],
    scans: (await read(ScanListSchema, accountId, "/scans")).scans,
    succeeded: (await read(ScanListSchema, accountId, "/scans?status=succeeded")).scans,
    findings: (await read(FindingListSchema, accountId, "/findings")).findings,
    files: [files.files, files.counts],
  };
};

const addRepo = (accountId: string, name: string) =>
  callAs(app, accountId, "/repos", { method: "POST", body: { repo: `https://github.com/acme/${name}` } });

const fillRepos = (accountId: string, count: number) =>
  test.raw.execute(sql`
    insert into scan_repos (tenant_id, provider, host, canonical, url)
    select ${accountId}::uuid, 'github', 'github.com', 'acme/r' || n, 'https://github.com/acme/r' || n
    from generate_series(1, ${count}::int) n
  `);

describe("the Demo Repo and the real numbers", () => {
  it("adds nothing to usage, the Scans list, the Findings or the Files", async () => {
    const account = await newAccount();
    const before = await numbersOf(account);
    const { scanId } = await openDemo(account);
    const demoScan = await read(ScanStatusSchema, account, `/scans/${scanId}`);
    // -----
    // Usage counts one month: read it in the month of the stored
    // Scan.
    // -----
    vi.setSystemTime(new Date(demoScan.createdAt));
    const after = await numbersOf(account);
    vi.useRealTimers();
    expect(after).toEqual(before);
  });

  it("still shows its own Scan, Findings and Files when asked for by Repo", async () => {
    const account = await newAccount();
    const { repoId, scanId } = await openDemo(account);
    const scans = await read(ScanListSchema, account, `/scans?repoId=${repoId}`);
    const files = await read(FileListSchema, account, `/files?repoId=${repoId}`);
    expect(scans.scans.map((scan) => scan.scanId)).toEqual([scanId]);
    expect(files.files.length).toBeGreaterThan(0);
    expect((await findingsAt(account, repoId)).length).toBeGreaterThan(0);
  });

  it("takes no Repo slot, also when the Account is at its limit", async () => {
    const account = await newAccount();
    await fillRepos(account, REPO_LIMIT_PER_TENANT - 1);
    const { repoId } = await openDemo(account);
    expect((await addRepo(account, "last")).status).toBe(200);
    expect((await addRepo(account, "one-too-many")).status).toBe(409);
    expect((await callAs(app, account, `/repos/${repoId}`, { method: "DELETE" })).status).toBe(200);
    expect((await callAs(app, account, `/repos/${repoId}/restore`, { method: "POST" })).status).toBe(200);
  });

  it("asks no model about an accepted risk on it, and makes no Signal", async () => {
    const account = await newAccount();
    await test.raw.update(tenants).set({ signalsEnabled: true }).where(eq(tenants.id, account));
    const { repoId } = await openDemo(account);
    const [finding] = await findingsAt(account, repoId);
    const response = await callAs(app, account, "/findings/signals/weak-reason", {
      method: "POST",
      body: { repo: finding.repo, fingerprint: finding.fingerprint, note: "it is fine" },
    });
    expect(response.status).toBe(200);
    expect(typesafe.calls).toEqual([]);
    expect(await test.raw.select().from(scanSignals).where(eq(scanSignals.tenantId, account))).toEqual([]);
  });
});
