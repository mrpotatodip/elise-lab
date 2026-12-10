import { eq } from "drizzle-orm";
import { authUser, scanRunnerJobs, tenantProjects, tenantRunners } from "@repo/db-elise";
import {
  accessAuditLog,
  scanFiles,
  scanRepoBranches,
  scanRepos,
  scans,
  scanUploadArchives,
  tenants,
} from "@repo/db-elise/schema";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import type { AccessPower } from "@repo/contracts/elise";
import { fakeBindings, TEST_TOKEN, testExecutionContext } from "#/__tests__/fake-bindings";
import { openTestDb, scanValues, seedTenant, type TestDb } from "#/__tests__/test-db";
import { tenantRouteApp } from "#/__tests__/tenant-route-harness";
import { zipOf } from "#/__tests__/zip-fixture";

const DataSchema = z.object({ data: z.record(z.string(), z.unknown()) });

let test: TestDb;
let held: ReadonlySet<AccessPower>;
const REMOVER: ReadonlySet<AccessPower> = new Set<AccessPower>(["company:repos:delete"]);
const app = tenantRouteApp(() => test, {
  sessionUserId: async () => "ada",
  userHasPower: async (_c, _userId, _accountId, power) => held.has(power),
});
const accountOf = new Map<string, string>();
const partyOf = new Map<string, string>();

beforeAll(async () => {
  test = await openTestDb();
  for (const name of ["acme", "other"]) {
    const seeded = await seedTenant(test, name);
    accountOf.set(name, seeded.tenantId);
    partyOf.set(name, seeded.partyId);
  }
  await test.raw
    .insert(authUser)
    .values({ id: "ada", name: "Ada Rossi", email: "ada@example.com", partyId: partyOf.get("acme") ?? "" });
});

beforeEach(() => {
  held = REMOVER;
});

afterAll(async () => {
  await test.close();
});

const call = async (account: string, path: string, init: { method?: string; json?: unknown } = {}) => {
  const { env } = fakeBindings();
  const headers = {
    authorization: `Bearer ${TEST_TOKEN}`,
    "x-account-id": accountOf.get(account) ?? "",
    "content-type": "application/json",
  };
  const body = init.json === undefined ? undefined : JSON.stringify(init.json);
  return app.fetch(
    new Request(`http://localhost${path}`, { method: init.method, headers, body }),
    env,
    testExecutionContext,
  );
};

const ZIP = zipOf([{ name: "app/README.md", text: "elise-test" }]);
const ZIP_SHA256 = "3ff652db2f06f3e24d5eb0824d3e1ee38401754fe10663f374417be55ce39061";
const ArchiveSchema = z.object({ id: z.uuid(), label: z.string(), sizeBytes: z.number(), contentSha256: z.string() });
const ArchivesSchema = z.object({ archives: z.array(ArchiveSchema) });
const EnvelopeSchema = z.object({ data: z.unknown() });
const dataOf = async (res: Response) => EnvelopeSchema.parse(await res.json()).data;

type Env = ReturnType<typeof fakeBindings>["env"];

const send = (
  env: Env,
  account: string,
  path: string,
  init: { method?: string; body?: Uint8Array; contentType?: string } = {},
) => {
  const headers = {
    authorization: `Bearer ${TEST_TOKEN}`,
    "x-account-id": accountOf.get(account) ?? "",
    "content-type": init.contentType ?? "application/json",
  };
  return app.fetch(
    new Request(`http://localhost${path}`, { method: init.method, headers, body: init.body }),
    env,
    testExecutionContext,
  );
};

const upload = (env: Env, account: string, appId: string, label: string, bytes: Uint8Array) =>
  send(env, account, `/repos/${appId}/archives?label=${encodeURIComponent(label)}`, {
    method: "POST",
    body: bytes,
    contentType: "application/zip",
  });

const newApp = async (account: string, name: string) =>
  z
    .uuid()
    .parse(
      DataSchema.parse(
        await (await call(account, "/repos", { method: "POST", json: { provider: "upload", repo: name } })).json(),
      ).data.id,
    );

const appsOf = (account: string) =>
  test.raw
    .select({
      provider: scanRepos.provider,
      host: scanRepos.host,
      canonical: scanRepos.canonical,
      url: scanRepos.url,
      defaultBranch: scanRepos.defaultBranch,
      branch: scanRepoBranches.name,
    })
    .from(scanRepos)
    .innerJoin(scanRepoBranches, eq(scanRepoBranches.repoId, scanRepos.id))
    .where(eq(scanRepos.tenantId, accountOf.get(account) ?? ""));

describe("an upload app", () => {
  it("is a Repo with provider upload, no host and one hidden Branch named upload", async () => {
    const res = await call("acme", "/repos", { method: "POST", json: { provider: "upload", repo: "Billing API" } });

    expect({ status: res.status, apps: await appsOf("acme") }).toEqual({
      status: 200,
      apps: [
        {
          provider: "upload",
          host: null,
          canonical: "billing api",
          url: "Billing API",
          defaultBranch: "upload",
          branch: "upload",
        },
      ],
    });
  });

  it("has a name unique in its Account, however it is cased, and free for another Account", async () => {
    const first = DataSchema.parse(
      await (await call("acme", "/repos", { method: "POST", json: { provider: "upload", repo: "Ledger" } })).json(),
    ).data.id;
    const again = DataSchema.parse(
      await (await call("acme", "/repos", { method: "POST", json: { provider: "upload", repo: "LEDGER" } })).json(),
    ).data.id;
    const theirs = DataSchema.parse(
      await (await call("other", "/repos", { method: "POST", json: { provider: "upload", repo: "Ledger" } })).json(),
    ).data.id;

    expect({ sameInAccount: again === first, sameAcrossAccounts: theirs === first }).toEqual({
      sameInAccount: true,
      sameAcrossAccounts: false,
    });
  });

  it.each([
    ["a GitHub address", "https://github.com/octocat/Hello-World"],
    ["an empty name", " "],
    ["a name with a slash", "acme/app"],
  ])("refuses %s as an app name", async (_label, repo) => {
    const res = await call("acme", "/repos", { method: "POST", json: { provider: "upload", repo } });

    expect(res.status).toBe(400);
  });
});

describe("the zips of an upload app", () => {
  it("stores an uploaded zip under the Account with its row, lists it, and removes both", async () => {
    const { env, store } = fakeBindings();
    const appId = await newApp("acme", "Store");
    const uploaded = ArchiveSchema.parse(await dataOf(await upload(env, "acme", appId, "app-1.2.zip", ZIP)));
    const listed = ArchivesSchema.parse(await dataOf(await send(env, "acme", `/repos/${appId}/archives`))).archives;
    const key = `accounts/${accountOf.get("acme")}/uploads/${appId}/${uploaded.id}.zip`;
    const storedBefore = store.has(key);

    const removed = await send(env, "acme", `/repos/${appId}/archives/${uploaded.id}`, { method: "DELETE" });
    const rows = await test.raw.select().from(scanUploadArchives).where(eq(scanUploadArchives.repoId, appId));

    expect({
      uploaded: { label: uploaded.label, sizeBytes: uploaded.sizeBytes, contentSha256: uploaded.contentSha256 },
      listed: listed.map((archive) => archive.id),
      storedBefore,
      removed: removed.status,
      storedAfter: store.has(key),
      rows,
    }).toEqual({
      uploaded: { label: "app-1.2.zip", sizeBytes: ZIP.byteLength, contentSha256: ZIP_SHA256 },
      listed: [uploaded.id],
      storedBefore: true,
      removed: 200,
      storedAfter: false,
      rows: [],
    });
  });

  it("refuses a file that is not a zip, and stores nothing", async () => {
    const { env, store } = fakeBindings();
    const appId = await newApp("acme", "Not a zip");

    const res = await upload(env, "acme", appId, "notes.txt", new TextEncoder().encode("just text"));
    const rows = await test.raw.select().from(scanUploadArchives).where(eq(scanUploadArchives.repoId, appId));

    expect({ status: res.status, rows: rows.length, stored: store.size }).toEqual({ status: 400, rows: 0, stored: 0 });
  });

  it("keeps a zip and its label sealed, and answers the upload and the list with the label as it was sent", async () => {
    const { env, store } = fakeBindings();
    const appId = await newApp("acme", "Sealed zips");

    const uploaded = ArchiveSchema.parse(await dataOf(await upload(env, "acme", appId, "private-build.zip", ZIP)));
    const listed = ArchivesSchema.parse(await dataOf(await send(env, "acme", `/repos/${appId}/archives`)));
    const [row] = await test.raw.select().from(scanUploadArchives).where(eq(scanUploadArchives.repoId, appId));
    const bytes = store.get(row.r2Key);

    expect([uploaded.label, listed.archives.map((archive) => archive.label), row.label]).toEqual([
      "private-build.zip",
      ["private-build.zip"],
      expect.stringMatching(/^sealed:v1:/),
    ]);
    expect(bytes).toBeInstanceOf(ArrayBuffer);
  });

  it("takes no zip for a git Repo", async () => {
    const { env } = fakeBindings();
    const repoId = DataSchema.parse(
      await (
        await call("acme", "/repos", { method: "POST", json: { repo: "https://github.com/octocat/Hello-World" } })
      ).json(),
    ).data.id;

    const res = await upload(env, "acme", z.uuid().parse(repoId), "app.zip", ZIP);

    expect(res.status).toBe(404);
  });

  it("never lets one Account read, add to or remove another Account's zips", async () => {
    const { env, store } = fakeBindings();
    const theirApp = await newApp("other", "Theirs");
    const theirs = ArchiveSchema.parse(await dataOf(await upload(env, "other", theirApp, "theirs.zip", ZIP)));

    const listed = await send(env, "acme", `/repos/${theirApp}/archives`);
    const added = await upload(env, "acme", theirApp, "mine.zip", ZIP);
    const removed = await send(env, "acme", `/repos/${theirApp}/archives/${theirs.id}`, { method: "DELETE" });
    const rows = await test.raw
      .select({ id: scanUploadArchives.id })
      .from(scanUploadArchives)
      .where(eq(scanUploadArchives.repoId, theirApp));

    expect({
      listed: listed.status,
      added: added.status,
      removed: removed.status,
      rows: rows.map((row) => row.id),
      stored: store.size,
    }).toEqual({
      listed: 404,
      added: 404,
      removed: 404,
      rows: [theirs.id],
      stored: 1,
    });
  });
});

describe("removing a git repo", () => {
  it("takes it off the list, keeps the row, refuses a second removal and lists it again when it is added again", async () => {
    const repo = "https://github.com/octocat/soft-delete";
    const repoId = z
      .uuid()
      .parse(DataSchema.parse(await (await call("acme", "/repos", { method: "POST", json: { repo } })).json()).data.id);
    const rowOf = async () =>
      (await test.raw.select({ removedAt: scanRepos.removedAt }).from(scanRepos).where(eq(scanRepos.id, repoId)))[0];
    const listedIds = async () =>
      z
        .object({ data: z.object({ repos: z.array(z.object({ id: z.string() })) }) })
        .parse(await (await call("acme", "/repos")).json())
        .data.repos.map((r) => r.id);

    const removed = await call("acme", `/repos/${repoId}`, { method: "DELETE" });
    const afterRemove = {
      listed: (await listedIds()).includes(repoId),
      removedAt: (await rowOf())?.removedAt !== null,
    };
    const second = await call("acme", `/repos/${repoId}`, { method: "DELETE" });
    await call("acme", "/repos", { method: "POST", json: { repo } });

    expect({
      removed: removed.status,
      afterRemove,
      second: second.status,
      listedAgain: (await listedIds()).includes(repoId),
      removedAtCleared: (await rowOf())?.removedAt,
    }).toEqual({
      removed: 200,
      afterRemove: { listed: false, removedAt: true },
      second: 404,
      listedAgain: true,
      removedAtCleared: null,
    });
  });
});

describe("who may remove a Repo, and when", () => {
  const newGitRepo = async (account: string, name: string) =>
    z
      .uuid()
      .parse(
        DataSchema.parse(
          await (
            await call(account, "/repos", { method: "POST", json: { repo: `https://github.com/octocat/${name}` } })
          ).json(),
        ).data.id,
      );
  const removedAtOf = async (repoId: string) =>
    (await test.raw.select({ removedAt: scanRepos.removedAt }).from(scanRepos).where(eq(scanRepos.id, repoId)))[0]
      ?.removedAt ?? null;

  it("answers 403 to a login without the Power, and removes nothing", async () => {
    held = new Set();
    const repoId = await newGitRepo("acme", "plain-member");

    const res = await call("acme", `/repos/${repoId}`, { method: "DELETE" });

    expect({ status: res.status, removedAt: await removedAtOf(repoId) }).toEqual({ status: 403, removedAt: null });
  });

  it.each(["queued", "running"] as const)(
    "answers 409 while a Scan of the Repo is %s, and removes nothing",
    async (status) => {
      const repoId = await newGitRepo("acme", `busy-${status}`);
      await test.raw
        .insert(scans)
        .values(scanValues(accountOf.get("acme") ?? "", repoId, `busy-${status}`, "2026-11-01T00:00:00Z", { status }));

      const res = await call("acme", `/repos/${repoId}`, { method: "DELETE" });

      expect({ status: res.status, removedAt: await removedAtOf(repoId) }).toEqual({ status: 409, removedAt: null });
    },
  );

  it("removes a Repo whose Scans are all finished, and keeps those Scans", async () => {
    const repoId = await newGitRepo("acme", "finished");
    await test.raw
      .insert(scans)
      .values(scanValues(accountOf.get("acme") ?? "", repoId, "finished-1", "2026-11-01T00:00:00Z"));

    const res = await call("acme", `/repos/${repoId}`, { method: "DELETE" });
    const kept = await test.raw.select({ id: scans.id }).from(scans).where(eq(scans.repoId, repoId));

    expect({ status: res.status, kept: kept.map((row) => row.id) }).toEqual({ status: 200, kept: ["finished-1"] });
  });

  it("writes repo.removed to the Audit trail with the actor, once", async () => {
    const repoId = await newGitRepo("acme", "audited");
    await call("acme", `/repos/${repoId}`, { method: "DELETE" });
    await call("acme", `/repos/${repoId}`, { method: "DELETE" });

    const rows = await test.raw.select().from(accessAuditLog).where(eq(accessAuditLog.subjectId, repoId));

    expect(rows.map((row) => [row.action, row.actorPartyId, row.after])).toEqual([
      ["repo.removed", partyOf.get("acme"), { tenantId: accountOf.get("acme") }],
    ]);
  });

  it("never lets one Account remove another Account's Repo", async () => {
    const repoId = await newGitRepo("other", "theirs");

    const res = await call("acme", `/repos/${repoId}`, { method: "DELETE" });
    const audit = await test.raw.select().from(accessAuditLog).where(eq(accessAuditLog.subjectId, repoId));

    expect({ status: res.status, removedAt: await removedAtOf(repoId), audit: audit.length }).toEqual({
      status: 404,
      removedAt: null,
      audit: 0,
    });
  });

  it("purges every zip of a removed upload app, rows and bytes", async () => {
    const { env, store } = fakeBindings();
    const appId = await newApp("acme", "Purged");
    await upload(env, "acme", appId, "one.zip", ZIP);
    await upload(env, "acme", appId, "two.zip", ZIP);
    const stored = store.size;

    const res = await send(env, "acme", `/repos/${appId}`, { method: "DELETE" });
    const rows = await test.raw
      .select({ id: scanUploadArchives.id })
      .from(scanUploadArchives)
      .where(eq(scanUploadArchives.repoId, appId));

    expect({ stored, status: res.status, rows: rows.length, left: store.size }).toEqual({
      stored: 2,
      status: 200,
      rows: 0,
      left: 0,
    });
  });
});

describe("renaming an upload app", () => {
  const rename = (account: string, appId: string, name: string) =>
    call(account, `/repos/${appId}`, { method: "PATCH", json: { name } });
  const rowOf = async (appId: string) =>
    (
      await test.raw
        .select({ url: scanRepos.url, canonical: scanRepos.canonical, projectId: scanRepos.projectId })
        .from(scanRepos)
        .where(eq(scanRepos.id, appId))
    )[0];
  const reposListed = async (account: string) =>
    z
      .object({ data: z.object({ repos: z.array(z.object({ id: z.string(), url: z.string() })) }) })
      .parse(await (await call(account, "/repos")).json())
      .data.repos.map((repo) => repo.url);
  const scanRepoOf = async (scanId: string) =>
    (await test.raw.select({ repo: scans.repo }).from(scans).where(eq(scans.id, scanId)))[0]?.repo;
  const auditOf = (appId: string) =>
    test.raw
      .select({ action: accessAuditLog.action, before: accessAuditLog.before, after: accessAuditLog.after })
      .from(accessAuditLog)
      .where(eq(accessAuditLog.subjectId, appId));
  const RefusalSchema = z.object({ error: z.object({ code: z.string().optional(), message: z.string() }) });
  const refusalOf = async (res: Response) => RefusalSchema.parse(await res.json()).error;

  const filesFound = async (account: string, q: string) =>
    z
      .object({ data: z.object({ files: z.array(z.object({ repo: z.string() })) }) })
      .parse(await (await call(account, `/files?q=${q}`)).json())
      .data.files.map((file) => file.repo);
  const freePickOf = async (tenantId: string) =>
    (await test.raw.select({ repoId: tenants.freeRepoId }).from(tenants).where(eq(tenants.id, tenantId)))[0]?.repoId;

  it("changes the name on the Repo, its past Scans, files and Scan jobs, and keeps its zips, Project and Free pick", async () => {
    const { env } = fakeBindings();
    const tenantId = accountOf.get("acme") ?? "";
    const appId = await newApp("acme", "Biling");
    await upload(env, "acme", appId, "one.zip", ZIP);
    const [project] = await test.raw.insert(tenantProjects).values({ tenantId, name: "Rename project" }).returning();
    await test.raw.update(scanRepos).set({ projectId: project.id }).where(eq(scanRepos.id, appId));
    await test.raw
      .insert(scans)
      .values(scanValues(tenantId, appId, "rename-scan", "2026-11-01T00:00:00Z", { repo: "Biling" }));
    const [runner] = await test.raw
      .insert(tenantRunners)
      .values({ tenantId, name: "rename-box", createdBy: partyOf.get("acme") ?? "", tokenHash: "rename-hash" })
      .returning();
    await test.raw.insert(scanRunnerJobs).values({
      scanId: "rename-scan",
      tenantId,
      runnerId: runner.id,
      state: "succeeded",
      repoUrl: "Biling",
      prompt: "p",
      optionsJson: "{}",
      priorsJson: "",
    });
    await test.raw.insert(scanFiles).values({
      tenantId,
      scanId: "rename-scan",
      name: "REPORT.md",
      r2Key: `accounts/${tenantId}/scans/rename-scan/REPORT.md`,
      sizeBytes: 1,
      contentType: "text/markdown",
    });
    await test.raw.update(tenants).set({ freeRepoId: appId }).where(eq(tenants.id, tenantId));

    const res = await rename("acme", appId, "Billing");
    const [job] = await test.raw
      .select({ repoUrl: scanRunnerJobs.repoUrl })
      .from(scanRunnerJobs)
      .where(eq(scanRunnerJobs.scanId, "rename-scan"));
    const zips = await test.raw
      .select({ id: scanUploadArchives.id })
      .from(scanUploadArchives)
      .where(eq(scanUploadArchives.repoId, appId));
    const listed = await reposListed("acme");

    expect({
      status: res.status,
      data: await dataOf(res),
      row: await rowOf(appId),
      oldNameListed: listed.includes("Biling"),
      newNameListed: listed.includes("Billing"),
      scan: await scanRepoOf("rename-scan"),
      job: job.repoUrl,
      zips: zips.length,
      foundByNewName: await filesFound("acme", "Billing"),
      foundByOldName: await filesFound("acme", "Biling"),
      freePick: await freePickOf(tenantId),
    }).toEqual({
      status: 200,
      data: { id: appId, name: "Billing" },
      row: { url: "Billing", canonical: "billing", projectId: project.id },
      oldNameListed: false,
      newNameListed: true,
      scan: "Billing",
      job: "Billing",
      zips: 1,
      foundByNewName: ["Billing"],
      foundByOldName: [],
      freePick: appId,
    });
  });

  it("brings a removed app back through the restore route", async () => {
    const appId = await newApp("acme", "Comes back");
    await call("acme", `/repos/${appId}`, { method: "DELETE" });

    const res = await call("acme", `/repos/${appId}/restore`, { method: "POST" });

    expect({ status: res.status, listed: (await reposListed("acme")).includes("Comes back") }).toEqual({
      status: 200,
      listed: true,
    });
  });

  it("frees the old name for a new app", async () => {
    const appId = await newApp("acme", "Old name");
    await rename("acme", appId, "New name");

    const again = await newApp("acme", "Old name");

    expect(again).not.toBe(appId);
  });

  it("writes exactly one repo.renamed row with the old and new names", async () => {
    const appId = await newApp("acme", "Audit before");
    await rename("acme", appId, "Audit after");

    expect(await auditOf(appId)).toEqual([
      {
        action: "repo.renamed",
        before: { name: "Audit before" },
        after: { name: "Audit after", tenantId: accountOf.get("acme") },
      },
    ]);
  });

  it("changes only the casing when the names match ignoring case, and writes the Audit row", async () => {
    const appId = await newApp("acme", "casing app");

    const res = await rename("acme", appId, "Casing App");

    expect({ status: res.status, row: await rowOf(appId), audit: (await auditOf(appId)).length }).toEqual({
      status: 200,
      row: { url: "Casing App", canonical: "casing app", projectId: null },
      audit: 1,
    });
  });

  it("answers a same-name rename with success, and writes no Audit row", async () => {
    const appId = await newApp("acme", "Same name");

    const res = await rename("acme", appId, "Same name");

    expect({ status: res.status, data: await dataOf(res), audit: (await auditOf(appId)).length }).toEqual({
      status: 200,
      data: { id: appId, name: "Same name" },
      audit: 0,
    });
  });

  it("refuses a name another app has, ignoring case, with UPLOAD_APP_NAME_TAKEN", async () => {
    await newApp("acme", "Taken one");
    const appId = await newApp("acme", "Wants it");

    const res = await rename("acme", appId, "TAKEN ONE");

    expect({ status: res.status, code: (await refusalOf(res)).code, row: (await rowOf(appId))?.url }).toEqual({
      status: 409,
      code: "UPLOAD_APP_NAME_TAKEN",
      row: "Wants it",
    });
  });

  it("refuses a name a removed app still holds, and says so", async () => {
    const holder = await newApp("acme", "Held by removed");
    await call("acme", `/repos/${holder}`, { method: "DELETE" });
    const appId = await newApp("acme", "Wants the held name");

    const res = await rename("acme", appId, "Held by removed");
    const refusal = await refusalOf(res);

    expect({ status: res.status, code: refusal.code, says: refusal.message.includes("removed") }).toEqual({
      status: 409,
      code: "UPLOAD_APP_NAME_TAKEN",
      says: true,
    });
  });

  it("refuses a git Repo with NOT_AN_UPLOAD_APP, and leaves its name", async () => {
    const url = "https://github.com/octocat/rename-git";
    const repoId = z
      .uuid()
      .parse(
        DataSchema.parse(await (await call("acme", "/repos", { method: "POST", json: { repo: url } })).json()).data.id,
      );

    const res = await rename("acme", repoId, "Renamed git");

    expect({ status: res.status, code: (await refusalOf(res)).code, url: (await rowOf(repoId))?.url }).toEqual({
      status: 409,
      code: "NOT_AN_UPLOAD_APP",
      url,
    });
  });

  it.each(["queued", "running"] as const)(
    "answers 409 while a Scan of the app is %s, and renames nothing",
    async (status) => {
      const appId = await newApp("acme", `Live ${status}`);
      await test.raw
        .insert(scans)
        .values(
          scanValues(accountOf.get("acme") ?? "", appId, `rename-live-${status}`, "2026-11-01T00:00:00Z", { status }),
        );

      const res = await rename("acme", appId, `Live ${status} renamed`);

      expect({ status: res.status, url: (await rowOf(appId))?.url, audit: (await auditOf(appId)).length }).toEqual({
        status: 409,
        url: `Live ${status}`,
        audit: 0,
      });
    },
  );

  it("answers 404 for an unknown app and for a removed one", async () => {
    const removed = await newApp("acme", "Gone app");
    await call("acme", `/repos/${removed}`, { method: "DELETE" });

    const unknown = await rename("acme", crypto.randomUUID(), "Whatever");
    const gone = await rename("acme", removed, "Gone again");

    expect([unknown.status, gone.status]).toEqual([404, 404]);
  });

  it("answers 403 without the Power, and renames nothing", async () => {
    held = new Set();
    const appId = await newApp("acme", "No power");

    const res = await rename("acme", appId, "With power");

    expect({ status: res.status, url: (await rowOf(appId))?.url }).toEqual({ status: 403, url: "No power" });
  });

  it("refuses a name the rules refuse, with 400", async () => {
    const appId = await newApp("acme", "Bad rename");

    const res = await rename("acme", appId, "acme/app");

    expect({ status: res.status, url: (await rowOf(appId))?.url }).toEqual({ status: 400, url: "Bad rename" });
  });

  it("never lets one Account rename another Account's app", async () => {
    const theirs = await newApp("other", "Their app");

    const res = await rename("acme", theirs, "Mine now");

    expect({ status: res.status, url: (await rowOf(theirs))?.url, audit: (await auditOf(theirs)).length }).toEqual({
      status: 404,
      url: "Their app",
      audit: 0,
    });
  });
});
