import { Effect } from "effect";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { scanRepos, scans, tenantRunners } from "@repo/db-elise";
import { RUNNER_IDLE_WAIT_HEADER, RUNNER_JOB_QUEUE_TIMEOUT_MS, RunnerJobSchema } from "@repo/contracts/elise";
import { fakeBindings, TEST_DATA_MASTER_KEY, testExecutionContext } from "#/__tests__/fake-bindings";
import { memoryRunnerMailboxes } from "#/__tests__/memory-runner-mailbox";
import { noRunnerDb } from "#/__tests__/no-tenant-db";
import { openTestDb, scanValues, seedRepo, seedTenant, type TestDb } from "#/__tests__/test-db";
import { callAs, tenantRouteApp } from "#/__tests__/tenant-route-harness";
import type { RunnerMailbox } from "#/modules/runners/types";
import { RUNNER_IDLE_WAIT_SECONDS, RUNNER_JOB_NOT_TOLD } from "#/modules/runners/constants";
import { runnerIdentitySvc } from "#/modules/runners/handlers";
import { runnerSandbox } from "#/modules/runners/lib";
import { hashRunnerToken } from "#/modules/runners/utils";
import type { ScanOptions, ScanParams } from "#/schemas";

const NOW = "2026-12-04T09:00:00.000Z";
const OPTIONS: ScanOptions = {
  skill: "full",
  model: "claude-sonnet-5-5",
  effort: "high",
  profile: "quick",
  maxBudgetUsd: 2,
};

const ClaimEnvelope = z.object({ data: RunnerJobSchema.nullable() });

let test: TestDb;
let tenantId: string;
let partyId: string;
let repoId: string;
let mailboxes = memoryRunnerMailboxes();
let databaseFails = false;
let beforeNoteRead: () => Promise<void> = async () => undefined;
let beforePutNote: () => Promise<void> = async () => undefined;
let counter = 0;

const database = () => (databaseFails ? noRunnerDb(fakeBindings().env) : test.http);

const mailboxOf = (tokenHash: string): RunnerMailbox => {
  const mailbox = mailboxes.mailbox(fakeBindings().env, tokenHash);
  return {
    ...mailbox,
    putNote: async (scanId, requeued) => {
      await beforePutNote();
      await mailbox.putNote(scanId, requeued);
    },
  };
};

const app = tenantRouteApp(() => test, {
  sessionUserId: async () => {
    if (databaseFails) throw new Error("a session lookup reads the database");
    return undefined;
  },
  runnerDb: database,
  runnerIdentity: (_c, token) => Effect.runPromise(runnerIdentitySvc(database(), token)),
  runnerMailbox: (_env, tokenHash) => {
    const mailbox = mailboxOf(tokenHash);
    return {
      ...mailbox,
      noteRead: async (note, sources) => {
        await beforeNoteRead();
        await mailbox.noteRead(note, sources);
      },
    };
  },
});

const pairedRunner = async () => {
  counter += 1;
  const token = `elr_claim-${counter}`;
  const tokenHash = await hashRunnerToken(token);
  const [row] = await test.raw
    .insert(tenantRunners)
    .values({ tenantId, name: `claim-box-${counter}`, createdBy: partyId, tokenHash })
    .returning();
  return { id: row.id, token, tokenHash };
};

const startScan = async (runnerId: string, options: ScanOptions = OPTIONS) => {
  counter += 1;
  const scanId = `claim-scan-${counter}`;
  await test.raw.insert(scans).values(scanValues(tenantId, repoId, scanId, NOW));
  const params: ScanParams = {
    scanId,
    accountId: tenantId,
    repo: "https://github.com/octocat/Hello-World",
    options,
    keySource: "account",
    runnerId,
    createdAt: NOW,
  };
  const sandbox = runnerSandbox(test.http, params, runnerId, mailboxOf, undefined, TEST_DATA_MASTER_KEY);
  const launched = await sandbox.launchAgent(options);
  return { scanId, sandbox, params, launched };
};

const claim = async (token: string, sources: string[] = ["git"], scanId?: string, ownModel?: boolean) => {
  const { env } = fakeBindings();
  const res = await app.fetch(
    new Request("http://localhost/runners/claim", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ sources, scanId, ownModel }),
    }),
    env,
    testExecutionContext,
  );
  return { status: res.status, wait: res.headers.get(RUNNER_IDLE_WAIT_HEADER), body: await res.json() };
};

const claimedScan = async (token: string) => ClaimEnvelope.parse((await claim(token)).body).data?.scanId;

const IDLE = { status: 200, wait: String(RUNNER_IDLE_WAIT_SECONDS), body: { data: null, error: null } };

beforeAll(async () => {
  test = await openTestDb();
  const seeded = await seedTenant(test, "claim");
  tenantId = seeded.tenantId;
  partyId = seeded.partyId;
  repoId = await seedRepo(test, tenantId);
});

afterAll(async () => {
  await test.close();
});

beforeEach(() => {
  mailboxes = memoryRunnerMailboxes();
  databaseFails = false;
  beforeNoteRead = async () => undefined;
  beforePutNote = async () => undefined;
});

describe("a claim with no note", () => {
  it("is answered by the mailbox: nothing, with the idle wait, and no database", async () => {
    const runner = await pairedRunner();
    await claim(runner.token);
    databaseFails = true;

    expect(await claim(runner.token)).toEqual(IDLE);
    expect(await mailboxOf(runner.tokenHash).lastSeenAt()).not.toBeNull();
  });

  it("uses the database again when the Runner reads other job sources", async () => {
    const runner = await pairedRunner();
    await claim(runner.token);

    await claim(runner.token, ["git", "archive"]);

    const [row] = await test.raw.select().from(tenantRunners).where(eq(tenantRunners.id, runner.id));
    expect(row?.jobSources).toEqual(["git", "archive"]);
  });
});

describe("the model of a claimed job", () => {
  const jobFor = async (options: ScanOptions, ownModel?: boolean) => {
    const runner = await pairedRunner();
    const { scanId } = await startScan(runner.id, options);
    const res = await claim(runner.token, ["git"], scanId, ownModel);
    return ClaimEnvelope.parse(res.body).data;
  };

  it.each([
    ["no model was named, so a Runner that reads the person's model is told none", true, true, undefined],
    ["no model was named, so an older Runner gets today's default", true, undefined, "claude-sonnet-5-5"],
    ["a named model goes to a Runner that reads the person's model", undefined, true, "claude-sonnet-5-5"],
  ])("%s", async (_name, unnamed, reads, model) => {
    const job = await jobFor({ ...OPTIONS, ownModel: unnamed }, reads);

    expect(job?.model).toBe(model);
  });
});

describe("a claim for one Scan", () => {
  it("takes that Scan only, and leaves the others for the next claim", async () => {
    const runner = await pairedRunner();
    const older = await startScan(runner.id);
    const wanted = await startScan(runner.id);

    const first = ClaimEnvelope.parse((await claim(runner.token, ["git"], wanted.scanId)).body).data?.scanId;
    const again = await claim(runner.token, ["git"], wanted.scanId);

    expect(first).toBe(wanted.scanId);
    expect(again).toEqual(IDLE);
    expect(await claimedScan(runner.token)).toBe(older.scanId);
  });
});

describe("a Scan of a TanStack Source repo", () => {
  const startTanstackScan = async (runnerId: string) => {
    const [repo] = await test.raw
      .insert(scanRepos)
      .values({
        tenantId,
        provider: "tanstack",
        host: "source.tanstack.com",
        canonical: "acme/app",
        url: "https://source.tanstack.com/@acme/app",
        defaultBranch: "main",
      })
      .onConflictDoNothing()
      .returning();
    const tanstackRepoId =
      repo?.id ?? (await test.raw.select().from(scanRepos).where(eq(scanRepos.canonical, "acme/app")))[0]?.id ?? "";
    counter += 1;
    const scanId = `claim-scan-${counter}`;
    await test.raw.insert(scans).values(scanValues(tenantId, tanstackRepoId, scanId, NOW));
    const params: ScanParams = {
      scanId,
      accountId: tenantId,
      repo: "https://source.tanstack.com/@acme/app",
      options: OPTIONS,
      keySource: "account",
      runnerId,
      createdAt: NOW,
    };
    await runnerSandbox(test.http, params, runnerId, mailboxOf, undefined, TEST_DATA_MASTER_KEY).launchAgent(OPTIONS);
    return scanId;
  };

  it("is kept from a Runner that does not list tanstack, and handed to one that does", async () => {
    const runner = await pairedRunner();
    const scanId = await startTanstackScan(runner.id);

    const withheld = await claim(runner.token, ["git", "archive"]);
    const handed = ClaimEnvelope.parse((await claim(runner.token, ["git", "tanstack"])).body).data;

    expect({ withheld: withheld.body, handed: handed?.scanId, repo: handed?.repo, source: handed?.source }).toEqual({
      withheld: { data: null, error: null },
      handed: scanId,
      repo: "https://source.tanstack.com/@acme/app",
      source: { kind: "git" },
    });
  });

  it("is kept from a Runner that does not list tanstack when that Scan is asked for by id", async () => {
    const runner = await pairedRunner();
    const scanId = await startTanstackScan(runner.id);

    const withheld = await claim(runner.token, ["git"], scanId);
    const handed = ClaimEnvelope.parse((await claim(runner.token, ["git", "tanstack"], scanId)).body).data;

    expect({ withheld: withheld.body, handed: handed?.scanId }).toEqual({
      withheld: { data: null, error: null },
      handed: scanId,
    });
  });
});

describe("a diff Scan of a pull request", () => {
  const startDiffScan = async (runnerId: string) => {
    counter += 1;
    const scanId = `claim-scan-${counter}`;
    const options: ScanOptions = { ...OPTIONS, diffBase: "main" };
    await test.raw.insert(scans).values(scanValues(tenantId, repoId, scanId, NOW, { kind: "diff", ref: "feature/x" }));
    const params: ScanParams = {
      scanId,
      accountId: tenantId,
      repo: "https://github.com/octocat/Hello-World",
      ref: "feature/x",
      options,
      keySource: "account",
      runnerId,
      kind: "diff",
      createdAt: NOW,
    };
    await runnerSandbox(test.http, params, runnerId, mailboxOf, undefined, TEST_DATA_MASTER_KEY).launchAgent(options);
    return scanId;
  };

  it("is kept from a Runner that does not list diff_scan, and handed with its base to one that does", async () => {
    const runner = await pairedRunner();
    const scanId = await startDiffScan(runner.id);

    const withheld = await claim(runner.token, ["git", "tanstack", "verify_fix"]);
    const handed = ClaimEnvelope.parse((await claim(runner.token, ["git", "diff_scan"])).body).data;

    expect({ withheld: withheld.body, handed: handed?.scanId, ref: handed?.ref, base: handed?.diffBase }).toEqual({
      withheld: { data: null, error: null },
      handed: scanId,
      ref: "feature/x",
      base: "main",
    });
  });

  it("is kept from a Runner that does not list diff_scan when that Scan is asked for by id", async () => {
    const runner = await pairedRunner();
    const scanId = await startDiffScan(runner.id);

    const withheld = await claim(runner.token, ["git"], scanId);

    expect(withheld.body).toEqual({ data: null, error: null });
  });

  it("gives no other Scan a base", async () => {
    const runner = await pairedRunner();
    const { scanId } = await startScan(runner.id);

    const handed = ClaimEnvelope.parse((await claim(runner.token, ["git", "diff_scan"], scanId)).body).data;

    expect(handed).not.toHaveProperty("diffBase");
  });
});

describe("a claim with a note", () => {
  it("gets the Scan started after the Runner was told there was nothing", async () => {
    const runner = await pairedRunner();
    await claim(runner.token);

    const { scanId } = await startScan(runner.id);

    expect(await claimedScan(runner.token)).toBe(scanId);
  });

  it("is what a mailbox with no state holds, and one that only saved last seen", async () => {
    const runner = await pairedRunner();
    const { scanId } = await startScan(runner.id);
    mailboxes = memoryRunnerMailboxes();
    await mailboxOf(runner.tokenHash).seen(Date.parse(NOW));

    expect(await claimedScan(runner.token)).toBe(scanId);
  });

  it("still checks the Runner token in the database", async () => {
    const runner = await pairedRunner();
    await claim(runner.token);
    await startScan(runner.id);
    await test.raw
      .update(tenantRunners)
      .set({ revokedAt: new Date(NOW) })
      .where(eq(tenantRunners.id, runner.id));

    expect((await claim(runner.token)).status).toBe(401);
  });

  it("keeps a note that arrives during a claim", async () => {
    const runner = await pairedRunner();
    let started: string | undefined;
    beforeNoteRead = async () => {
      beforeNoteRead = async () => undefined;
      started = (await startScan(runner.id)).scanId;
    };

    await claim(runner.token);

    expect(await claimedScan(runner.token)).toBe(started);
  });

  it("is always held by a closed mailbox, so a Runner whose removal then failed still gets its Scans", async () => {
    const runner = await pairedRunner();
    await claim(runner.token);
    await mailboxOf(runner.tokenHash).close();

    const { scanId } = await startScan(runner.id);

    expect(await claimedScan(runner.token)).toBe(scanId);
  });
});

describe("telling the Runner about a Scan", () => {
  it.each([
    { lost: 2, expected: { state: "running" } },
    { lost: 3, expected: { state: "failed", error: RUNNER_JOB_NOT_TOLD } },
  ])("is tried 3 times: with $lost tries lost the Scan is $expected.state", async ({ lost, expected }) => {
    const runner = await pairedRunner();
    mailboxes.loseNotes(lost);

    const { sandbox } = await startScan(runner.id);

    expect(await sandbox.pollAgent()).toEqual(expected);
  });
});

describe("a Scan that waits for its Runner", () => {
  const queuedScan = async () => {
    const runner = await pairedRunner();
    const { params, launched } = await startScan(runner.id);
    if (!launched) throw new Error("the Scan was not queued on a mailbox");
    return { runner, params, waitsAt: launched.mailbox };
  };

  const stillQueued = (params: ScanParams, mailbox: string, waitedMs: number) =>
    runnerSandbox(
      noRunnerDb(fakeBindings().env),
      params,
      params.runnerId ?? "",
      mailboxOf,
      () => new Date(Date.parse(NOW) + waitedMs),
    ).stillQueued?.(mailbox);

  it.each([
    { waitedMs: 1000, queued: true },
    { waitedMs: RUNNER_JOB_QUEUE_TIMEOUT_MS, queued: true },
    { waitedMs: RUNNER_JOB_QUEUE_TIMEOUT_MS + 1, queued: false },
  ])("asks its mailbox, not the database: after $waitedMs ms the answer is $queued", async ({ waitedMs, queued }) => {
    const { params, waitsAt } = await queuedScan();

    expect(await stillQueued(params, waitsAt, waitedMs)).toBe(queued);
  });

  it("goes back to the database once the Runner takes it, and leaves the next one waiting", async () => {
    const { runner, params, waitsAt } = await queuedScan();
    const next = await startScan(runner.id);

    await claim(runner.token);

    expect(await stillQueued(params, waitsAt, 1000)).toBe(false);
    expect(await stillQueued(next.params, waitsAt, 1000)).toBe(true);
  });

  it("goes back to the database when the Runner takes it before its note lands", async () => {
    const runner = await pairedRunner();
    let taken: string | undefined;
    beforePutNote = async () => {
      beforePutNote = async () => undefined;
      taken = await claimedScan(runner.token);
    };

    const { scanId, params, launched } = await startScan(runner.id);

    expect(taken).toBe(scanId);
    expect(await stillQueued(params, launched?.mailbox ?? "", 1000)).toBe(false);
  });

  it("goes back to the database once it is stopped", async () => {
    const { params, waitsAt } = await queuedScan();
    await test.raw
      .update(scans)
      .set({ status: "queued", finishedAt: null, updatedAt: new Date() })
      .where(eq(scans.id, params.scanId));

    const res = await callAs(app, tenantId, `/scans/${params.scanId}/stop`, { method: "POST" });

    expect(res.status).toBe(200);
    expect(await stillQueued(params, waitsAt, 1000)).toBe(false);
  });

  it("goes back to the database when its mailbox cannot be read", async () => {
    const { params, waitsAt } = await queuedScan();
    mailboxes.breakDown();

    expect(await stillQueued(params, waitsAt, 1000)).toBe(false);
  });
});
