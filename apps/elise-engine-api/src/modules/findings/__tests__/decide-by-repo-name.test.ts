import { authUser } from "@repo/db-elise";
import { scanFindings, scanRepos, scans, tenants } from "@repo/db-elise/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CheckAcceptedRiskBody, FindingTriageBody } from "@repo/contracts/elise";
import { fakeBindings, TEST_TOKEN, testExecutionContext } from "#/__tests__/fake-bindings";
import { fakeTypeSafe } from "#/__tests__/fake-typesafe";
import { openTestDb, scanValues, seedTenant, type TestDb } from "#/__tests__/test-db";
import { tenantRouteApp } from "#/__tests__/tenant-route-harness";

let test: TestDb;
let tenantId: string;
let otherTenantId: string;

const fp = (letter: string) => letter.repeat(64);

const REPOS = [
  {
    provider: "github",
    host: "github.com",
    canonical: "acme/app",
    url: "https://github.com/acme/App",
    letter: "a",
  },
  {
    provider: "gitlab",
    host: "gitlab.com",
    canonical: "acme/app",
    url: "https://gitlab.com/acme/App",
    letter: "b",
  },
  {
    provider: "gitlab-sh",
    host: "git.example.com",
    canonical: "acme/app",
    url: "https://git.example.com/acme/App",
    letter: "c",
  },
  { provider: "upload", host: null, canonical: "my-app", url: "My-App", letter: "d" },
] as const;

const THEIRS = { provider: "upload", host: null, canonical: "their-app", url: "their-app", letter: "e" } as const;

const app = tenantRouteApp(() => test, {
  sessionUserId: async () => "ada",
  userHasPower: async () => true,
  typesafe: () => fakeTypeSafe(0.1).gateway,
});

const call = (method: "POST" | "PUT", path: string, body: CheckAcceptedRiskBody | FindingTriageBody) => {
  const { env } = fakeBindings();
  const headers = new Headers({
    authorization: `Bearer ${TEST_TOKEN}`,
    "x-account-id": tenantId,
    "content-type": "application/json",
  });
  return app.fetch(
    new Request(`http://localhost${path}`, { method, headers, body: JSON.stringify(body) }),
    env,
    testExecutionContext,
  );
};

const triage = (repo: string, letter: string) =>
  call("PUT", "/findings/triage", { repo, fingerprint: fp(letter), status: "false_positive", note: "fixture" });

const weakReason = (repo: string, letter: string) =>
  call("POST", "/findings/signals/weak-reason", { repo, fingerprint: fp(letter), note: "we will fix it later" });

const seed = async (accountId: string, { letter, ...repo }: (typeof REPOS)[number] | typeof THEIRS) => {
  const [{ id: repoId }] = await test.raw
    .insert(scanRepos)
    .values({ tenantId: accountId, ...repo })
    .returning({ id: scanRepos.id });
  const scanId = `scan-${letter}`;
  await test.raw
    .insert(scans)
    .values(scanValues(accountId, repoId, scanId, "2026-11-01T00:00:00Z", { status: "succeeded", repo: repo.url }));
  await test.raw.insert(scanFindings).values({
    tenantId: accountId,
    scanId,
    findingId: `F-${letter}`,
    fingerprint: fp(letter),
    status: "confirmed",
    severity: "high",
    title: "Missing authz on export",
    class: "authz",
  });
};

beforeAll(async () => {
  test = await openTestDb();
  const seeded = await seedTenant(test, "acme");
  tenantId = seeded.tenantId;
  otherTenantId = (await seedTenant(test, "other")).tenantId;
  await test.raw
    .insert(authUser)
    .values({ id: "ada", name: "Ada Rossi", email: "ada@example.com", partyId: seeded.partyId });
  for (const repo of REPOS) await seed(tenantId, repo);
  await seed(otherTenantId, THEIRS);
  await test.raw.update(tenants).set({ signalsEnabled: true });
});

afterAll(async () => {
  await test.close();
});

describe("deciding on a Finding by the Repo name a client sends", () => {
  it.each(REPOS)("saves a decision on a $provider Repo", async ({ url, letter }) => {
    const res = await triage(url, letter);

    expect([res.status, await res.json()]).toMatchObject([200, { data: { status: "false_positive" } }]);
  });

  it.each(REPOS)("checks the reason for a Finding of a $provider Repo", async ({ url, letter }) => {
    const res = await weakReason(url, letter);

    expect([res.status, await res.json()]).toMatchObject([200, { data: { signal: { fingerprint: fp(letter) } } }]);
  });

  it.each([
    ["a GitHub name for a GitLab Repo's Finding", "https://github.com/acme/app", "b"],
    ["a GitLab name for a GitHub Repo's Finding", "https://gitlab.com/acme/app", "a"],
    ["another host's name for a self-hosted Repo's Finding", "https://git.other.example/acme/app", "c"],
    ["another Account's Repo", THEIRS.url, THEIRS.letter],
  ])("finds nothing for %s", async (_name, repo, letter) => {
    expect([(await triage(repo, letter)).status, (await weakReason(repo, letter)).status]).toEqual([404, 404]);
  });
});
