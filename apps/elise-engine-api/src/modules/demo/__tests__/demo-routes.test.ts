import { authUser, scanFindingTriage, scanRepos } from "@repo/db-elise";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  DemoPromptSchema,
  DemoSchema,
  FindingListSchema,
  FindingThreadSchema,
  RepoDetailSchema,
  RepoListSchema,
  ScanStatusSchema,
  TraceSchema,
  VerdictSchema,
} from "@repo/contracts/elise";
import { z } from "zod";
import { fakeBindings, TEST_TOKEN, testExecutionContext } from "#/__tests__/fake-bindings";
import { openTestDb, seedTenant, type TestDb } from "#/__tests__/test-db";
import { callAs, tenantRouteApp } from "#/__tests__/tenant-route-harness";

let test: TestDb;
let signedIn: string | undefined = "ada";
const { env } = fakeBindings();
const app = tenantRouteApp(() => test, { sessionUserId: async () => signedIn });

beforeAll(async () => {
  test = await openTestDb();
  const { partyId } = await seedTenant(test, "ada-home");
  await test.raw.insert(authUser).values({ id: "ada", name: "Ada Rossi", email: "ada@example.com", partyId });
});

afterAll(async () => {
  await test.close();
});

let accounts = 0;
const newAccount = async () => (await seedTenant(test, `demo-${(accounts += 1)}`)).tenantId;

const call = (accountId: string, path: string, init: { method?: string; json?: unknown } = {}) =>
  app.fetch(
    new Request(`http://localhost${path}`, {
      method: init.method,
      headers: {
        authorization: `Bearer ${TEST_TOKEN}`,
        "x-account-id": accountId,
        "content-type": "application/json",
      },
      body: init.json === undefined ? undefined : JSON.stringify(init.json),
    }),
    env,
    testExecutionContext,
  );

const read = async <S extends z.ZodType>(schema: S, response: Response | Promise<Response>) =>
  schema.parse(z.object({ data: z.unknown() }).parse(await (await response).json()).data);

const refusalOf = async (response: Response) => [
  response.status,
  z.object({ error: z.object({ message: z.string() }) }).parse(await response.json()).error.message,
];

const openDemo = (accountId: string) => read(DemoSchema, call(accountId, "/repos/demo", { method: "POST" }));
const reposOf = async (accountId: string) => (await read(RepoListSchema, call(accountId, "/repos"))).repos;
const findingsOf = async (accountId: string) => {
  const [repo] = await reposOf(accountId);
  const path = `/findings?${new URLSearchParams({ repo: repo.url }).toString()}`;
  return (await read(FindingListSchema, call(accountId, path))).findings;
};

const threadOf = async (accountId: string, repo: string, fingerprint: string) =>
  (
    await read(
      FindingThreadSchema,
      call(accountId, `/findings/comments?${new URLSearchParams({ repo, fingerprint }).toString()}`),
    )
  ).events;

const decide = async (accountId: string) => {
  const [finding] = await findingsOf(accountId);
  const target = { repo: finding.repo, fingerprint: finding.fingerprint };
  const accepted = await call(accountId, "/findings/triage", {
    method: "PUT",
    json: { ...target, status: "accepted_risk", note: "a demo", acceptDays: 30 },
  });
  const commented = await call(accountId, "/findings/comments", {
    method: "POST",
    json: { ...target, body: "looks real" },
  });
  expect([accepted.status, commented.status]).toEqual([200, 201]);
  return target;
};

const decisionsOf = async (accountId: string) => {
  const findings = await findingsOf(accountId);
  const [first] = findings;
  const events = await threadOf(accountId, first.repo, first.fingerprint);
  return { decided: findings.filter((finding) => finding.triage !== null).length, events: events.length };
};

const seedOwnRepo = async (accountId: string, url: string) => {
  const canonical = new URL(url).pathname.slice(1).toLowerCase();
  const [repo] = await test.raw
    .insert(scanRepos)
    .values({ tenantId: accountId, canonical, url })
    .returning({ id: scanRepos.id });
  await test.raw
    .insert(scanFindingTriage)
    .values({ tenantId: accountId, repoId: repo.id, fingerprint: "mine", status: "false_positive" });
  return repo.id;
};

describe("POST /repos/demo", () => {
  it("makes one Demo Repo however often it is opened", async () => {
    const account = await newAccount();
    const first = await openDemo(account);
    const second = await openDemo(account);
    expect(second).toEqual({ ...first, created: false });
    expect(first.created).toBe(true);
    expect((await reposOf(account)).map((repo) => [repo.id, repo.isDemo])).toEqual([[first.repoId, true]]);
  });

  it("copies the stored Scan with its Report, Trace and Findings in the order they were found", async () => {
    const account = await newAccount();
    const { repoId, scanId } = await openDemo(account);
    const scan = await read(ScanStatusSchema, call(account, `/scans/${scanId}`));
    expect(scan).toMatchObject({ repoId, status: "succeeded", isDemo: true });
    const report = await call(account, `/scans/${scanId}/files/REPORT.md`);
    expect(await report.text()).toContain("# Security review");
    const trace = await read(TraceSchema, call(account, `/scans/${scanId}/trace`));
    expect([...new Set(trace.entries.map((entry) => entry.phase))]).toEqual(["recon", "hunt", "check", "report"]);
    const found = await findingsOf(account);
    expect(found.length).toBeGreaterThan(1);
    const during = found.filter(
      (finding) => finding.createdAt >= scan.createdAt && finding.createdAt <= (scan.finishedAt ?? ""),
    );
    expect(during).toHaveLength(found.length);
    const detail = await read(RepoDetailSchema, call(account, `/repos/${repoId}`));
    expect(detail.demoApp).toEqual((await openDemo(account)).app);
  });

  it("replaces a copy of an earlier stored Scan's app, so one Demo Repo remains", async () => {
    const account = await newAccount();
    const first = await openDemo(account);
    await test.raw
      .update(scanRepos)
      .set({ canonical: "elise.demo/earlier-app", url: "https://github.com/elise.demo/earlier-app" })
      .where(eq(scanRepos.id, first.repoId));
    const again = await openDemo(account);
    expect(again.created).toBe(true);
    expect((await reposOf(account)).map((repo) => repo.id)).toEqual([again.repoId]);
  });

  it("keeps a Repo of the Account's own at the demo's address that holds a decision", async () => {
    const [donor, account] = [await newAccount(), await newAccount()];
    await openDemo(donor);
    const [{ url }] = await reposOf(donor);
    const own = await seedOwnRepo(account, url);
    const response = await call(account, "/repos/demo", { method: "POST" });
    expect(response.status).toBe(409);
    expect((await reposOf(account)).map((repo) => repo.id)).toEqual([own]);
  });

  it.each(["https://github.com/elise.demo/sample-shop", "https://github.com/Elise.Demo/other.git"])(
    "keeps the demo's addresses from being added as a Repo: %s",
    async (repo) => {
      const account = await newAccount();
      const response = await call(account, "/repos", { method: "POST", json: { repo } });
      expect(await refusalOf(response)).toEqual([400, expect.stringContaining("demo")]);
      expect(await reposOf(account)).toEqual([]);
    },
  );

  it("restores a fresh copy after the Demo Repo is removed, with none of the earlier decisions", async () => {
    const account = await newAccount();
    const first = await openDemo(account);
    const original = (await findingsOf(account)).map((finding) => finding.title);
    await decide(account);
    expect((await call(account, `/repos/${first.repoId}`, { method: "DELETE" })).status).toBe(200);
    const again = await openDemo(account);
    expect(again.created).toBe(true);
    expect(again.scanId).not.toBe(first.scanId);
    expect((await reposOf(account)).map((repo) => repo.id)).toEqual([again.repoId]);
    expect((await findingsOf(account)).map((finding) => finding.title)).toEqual(original);
    expect(await decisionsOf(account)).toEqual({ decided: 0, events: 0 });
  });

  it("gives each Account its own copy, and a decision in one never shows in the other", async () => {
    const [mine, theirs] = [await newAccount(), await newAccount()];
    const a = await openDemo(mine);
    const b = await openDemo(theirs);
    expect(a.repoId).not.toBe(b.repoId);
    await decide(mine);
    expect(await decisionsOf(mine)).toEqual({ decided: 1, events: 2 });
    expect(await decisionsOf(theirs)).toEqual({ decided: 0, events: 0 });
  });

  it("answers a Verdict on the copy that an accepted risk is part of", async () => {
    const account = await newAccount();
    const { repoId, scanId } = await openDemo(account);
    const { commitSha } = await read(ScanStatusSchema, call(account, `/scans/${scanId}`));
    const verdictOf = () => read(VerdictSchema, call(account, `/repos/${repoId}/verdict?commit=${commitSha}`));
    expect((await verdictOf()).verdict).toBe("fail");
    await decide(account);
    expect((await verdictOf()).accepted).toHaveLength(1);
  });

  it("needs a signed-in session, not just the service token", async () => {
    const account = await newAccount();
    signedIn = undefined;
    const response = await call(account, "/repos/demo", { method: "POST" });
    signedIn = "ada";
    expect(response.status).toBe(401);
  });
});

const promptOf = (accountId: string) => read(DemoPromptSchema, call(accountId, "/repos/demo/prompt"));

describe("the demo prompt", () => {
  it("is answered for the whole Account by a Skip, and for no other Account", async () => {
    const [mine, theirs] = [await newAccount(), await newAccount()];
    expect(await promptOf(mine)).toEqual({ answered: false });
    expect((await call(mine, "/repos/demo/prompt", { method: "PUT" })).status).toBe(200);
    expect(await promptOf(mine)).toEqual({ answered: true });
    expect(await promptOf(theirs)).toEqual({ answered: false });
  });

  it("stays answered after the Demo Repo was opened and removed", async () => {
    const account = await newAccount();
    const { repoId } = await openDemo(account);
    await call(account, `/repos/${repoId}`, { method: "DELETE" });
    expect(await promptOf(account)).toEqual({ answered: true });
  });

  it("takes an Account-wide Skip only from a login that may set up Runners", async () => {
    const account = await newAccount();
    const member = tenantRouteApp(() => test, {
      sessionUserId: async () => signedIn,
      userHasPower: async (_c, _userId, _accountId, power) => power !== "company:runners:create",
    });
    const response = await callAs(member, account, "/repos/demo/prompt", { method: "PUT" });
    expect(response.status).toBe(403);
    expect(await promptOf(account)).toEqual({ answered: false });
  });
});

describe("a Scan of the Demo Repo", () => {
  it("is refused, new or resumed, with a message that says it is a demo", async () => {
    const account = await newAccount();
    const { scanId } = await openDemo(account);
    const [repo] = await reposOf(account);
    const created = await call(account, "/scans", { method: "POST", json: { repo: repo.url } });
    const resumed = await call(account, `/scans/${scanId}/resume`, { method: "POST" });
    const demoRefusal = [400, expect.stringContaining("demo")];
    expect(await refusalOf(created)).toEqual(demoRefusal);
    expect(await refusalOf(resumed)).toEqual(demoRefusal);
  });
});
