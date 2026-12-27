import { Effect } from "effect";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { scanFindings, scanRunnerJobs, scans, tenantCreditLedger, tenantRunners } from "@repo/db-elise/schema";
import { openTestDb, seedTenant, type TestDb } from "#/__tests__/test-db";
import type { ScanParams } from "#/schemas";
import { neonScanRepo } from "#/__tests__/keyed-test-deps";
import { SCANS_RESUME_ALREADY_RESUMED_MESSAGE } from "#/constants";
import { stopScanEffect } from "#/modules/scan-ledger";

let test: TestDb;
let acme: string;
let acmePartyId: string;
let other: string;

beforeAll(async () => {
  test = await openTestDb();
  const seeded = await seedTenant(test, "acme");
  acme = seeded.tenantId;
  acmePartyId = seeded.partyId;
  other = (await seedTenant(test, "other")).tenantId;
});

afterAll(async () => {
  await test.close();
});

const paramsFor = (accountId: string, scanId: string): ScanParams => ({
  scanId,
  accountId,
  repo: `https://github.com/octocat/${scanId}`,
  options: { skill: "lite", model: "claude-haiku-5-5", effort: "low", profile: "quick", maxBudgetUsd: 1 },
  createdAt: new Date().toISOString(),
});

const PAST_ANY_WINDOW = () => Date.now() + 200 * 60 * 1000;
const minutesAfterBeat = (minutes: number) => Date.now() + minutes * 60 * 1000;

const queue = async (repo: ReturnType<typeof neonScanRepo>, params: ScanParams, ref?: string) => {
  const record = await Effect.runPromise(repo.ensureRepo(params.accountId, params.repo));
  await Effect.runPromise(repo.create({ ...params, ref }, record.id, Date.now()));
  return record;
};

const usage = {
  inputTokens: 10,
  outputTokens: 20,
  cacheReadTokens: 30,
  cacheWriteTokens: 40,
  costUsd: 0.1234,
  turns: 5,
  durationMs: 9000,
};

describe("neonScanRepo", () => {
  it("creates a queued scan that get returns", async () => {
    const repo = neonScanRepo(test.http);
    await queue(repo, paramsFor(acme, "a-create"));

    expect(await Effect.runPromise(repo.get(acme, "a-create"))).toMatchObject({
      scanId: "a-create",
      accountId: acme,
      status: "queued",
      step: null,
      maxBudgetUsd: 1,
      files: null,
      usage: null,
    });
  });

  it("still reads a scan stored with a model that new scans no longer offer", async () => {
    const repo = neonScanRepo(test.http);
    const params = paramsFor(acme, "a-retired-model");
    // SAFETY: a scan stored before the model left SCAN_MODELS, as the database may still hold it.
    await queue(repo, { ...params, options: { ...params.options, model: "claude-opus-5-5" as "claude-haiku-5-5" } });

    expect(await Effect.runPromise(repo.get(acme, "a-retired-model"))).toMatchObject({
      scanId: "a-retired-model",
      model: "claude-opus-5-5",
    });
  });

  it("moves through a step to a final state, with usage", async () => {
    const repo = neonScanRepo(test.http);
    await queue(repo, paramsFor(acme, "a-flow"));
    await Effect.runPromise(repo.mark(acme, "a-flow", { status: "running", step: "auditing" }));
    expect(await Effect.runPromise(repo.get(acme, "a-flow"))).toMatchObject({
      status: "running",
      step: "auditing",
      finishedAt: null,
    });

    await Effect.runPromise(repo.mark(acme, "a-flow", { status: "succeeded", error: null, usage }));
    const done = await Effect.runPromise(repo.get(acme, "a-flow"));

    expect(done).toMatchObject({ status: "succeeded", step: null, usage });
    expect(done?.finishedAt).not.toBeNull();
  });

  it("keeps the error of a failed scan", async () => {
    const repo = neonScanRepo(test.http);
    await queue(repo, paramsFor(acme, "a-fail"));
    await Effect.runPromise(repo.mark(acme, "a-fail", { status: "failed", error: "boom" }));

    expect(await Effect.runPromise(repo.get(acme, "a-fail"))).toMatchObject({
      status: "failed",
      error: "boom",
      usage: null,
    });
  });

  it("lists the files a scan saved, by name, and finds each by name", async () => {
    const repo = neonScanRepo(test.http);
    await queue(repo, paramsFor(acme, "a-files"));
    await Effect.runPromise(
      repo.addFiles(acme, "a-files", [
        { name: "findings.json", r2Key: "k/findings.json", sizeBytes: 5, contentType: "application/json" },
        { name: "REPORT.md", r2Key: "k/REPORT.md", sizeBytes: 7, contentType: "text/markdown; charset=utf-8" },
      ]),
    );
    const scan = await Effect.runPromise(repo.get(acme, "a-files"));

    expect(scan?.files).toEqual(["REPORT.md", "findings.json"]);
    expect(scan?.artifacts?.[0]).toEqual({
      name: "REPORT.md",
      sizeBytes: 7,
      contentType: "text/markdown; charset=utf-8",
    });
    expect(await Effect.runPromise(repo.file(acme, "a-files", "REPORT.md"))).toEqual({
      r2Key: "k/REPORT.md",
      contentType: "text/markdown; charset=utf-8",
    });
    expect(await Effect.runPromise(repo.file(acme, "a-files", "missing.md"))).toBeNull();
  });

  it("saving the same file twice updates it, not duplicates it", async () => {
    const repo = neonScanRepo(test.http);
    await queue(repo, paramsFor(acme, "a-twice"));
    const file = { name: "REPORT.md", r2Key: "k/twice", sizeBytes: 1, contentType: "text/markdown; charset=utf-8" };
    await Effect.runPromise(repo.addFiles(acme, "a-twice", [file]));
    await Effect.runPromise(repo.addFiles(acme, "a-twice", [{ ...file, sizeBytes: 9 }]));

    expect((await Effect.runPromise(repo.get(acme, "a-twice")))?.artifacts).toEqual([
      { name: "REPORT.md", sizeBytes: 9, contentType: "text/markdown; charset=utf-8" },
    ]);
  });

  it("shows nothing of another account", async () => {
    const repo = neonScanRepo(test.http);
    await queue(repo, paramsFor(other, "o-private"));
    await Effect.runPromise(
      repo.addFiles(other, "o-private", [
        { name: "REPORT.md", r2Key: "k/o", sizeBytes: 1, contentType: "text/markdown; charset=utf-8" },
      ]),
    );

    expect(await Effect.runPromise(repo.get(acme, "o-private"))).toBeNull();
    expect(await Effect.runPromise(repo.file(acme, "o-private", "REPORT.md"))).toBeNull();
    expect((await Effect.runPromise(repo.list(acme, 100))).scans.map((scan) => scan.scanId)).not.toContain("o-private");
  });

  it("pages by scan id, in ascending (newest first) order", async () => {
    const repo = neonScanRepo(test.http);
    for (const id of ["p-1", "p-2", "p-3"]) await queue(repo, paramsFor(other, id));
    const first = await Effect.runPromise(repo.list(other, 2));
    const second = await Effect.runPromise(repo.list(other, 2, first.nextCursor ?? undefined));

    expect(first.scans.map((scan) => scan.scanId)).toEqual(["o-private", "p-1"]);
    expect(first.nextCursor).toBe("p-1");
    expect(second.scans.map((scan) => scan.scanId)).toEqual(["p-2", "p-3"]);
    expect(second.nextCursor).toBeNull();
  });

  it("counts only queued or running scans updated since the cutoff as active", async () => {
    const repo = neonScanRepo(test.http);
    await queue(repo, paramsFor(acme, "act-1"));
    await Effect.runPromise(repo.mark(acme, "act-1", { status: "running" }));
    const active = (await Effect.runPromise(repo.activeSince(acme, Date.now()))).map((scan) => scan.scanId);

    expect(active).toContain("act-1");
    expect(active).not.toContain("a-flow");
    expect(await Effect.runPromise(repo.activeSince(acme, PAST_ANY_WINDOW()))).toEqual([]);
  });

  it("keeps a Scan whose heartbeat is 29 minutes old blocking its Repo, and at 31 minutes ends it as failed and queues the new Scan", async () => {
    const repo = neonScanRepo(test.http);
    const record = await queue(repo, {
      ...paramsFor(acme, "beat-1"),
      repo: "https://github.com/octocat/beat",
      options: { ...paramsFor(acme, "x").options, skill: "full" },
    });
    await test.raw
      .update(scans)
      .set({ status: "running", updatedAt: new Date(Date.now() - 120 * 60 * 1000) })
      .where(eq(scans.id, "beat-1"));
    await Effect.runPromise(repo.heartbeat(acme, "beat-1"));

    const refused = await Effect.runPromise(
      Effect.flip(repo.create(paramsFor(acme, "beat-2"), record.id, minutesAfterBeat(29))),
    );
    expect(refused).toMatchObject({ _tag: "Conflict", message: "This repo already has an active scan: beat-1" });

    await Effect.runPromise(repo.create(paramsFor(acme, "beat-3"), record.id, minutesAfterBeat(31)));
    expect(await Effect.runPromise(repo.get(acme, "beat-1"))).toMatchObject({
      status: "failed",
      error: "the scan stalled and was closed by a newer request",
    });
    expect(await Effect.runPromise(repo.get(acme, "beat-3"))).toMatchObject({ status: "queued" });
  });

  it.each(["succeeded", "failed", "stopped"] as const)(
    "leaves a %s Scan alone when a heartbeat comes",
    async (status) => {
      const repo = neonScanRepo(test.http);
      const scanId = `beat-ended-${status}`;
      await queue(repo, paramsFor(acme, scanId));
      const endedAt = new Date("2026-11-01T00:00:00.000Z");
      await test.raw.update(scans).set({ status, updatedAt: endedAt, finishedAt: endedAt }).where(eq(scans.id, scanId));

      await Effect.runPromise(repo.heartbeat(acme, scanId));

      const [row] = await test.raw
        .select({ status: scans.status, updatedAt: scans.updatedAt })
        .from(scans)
        .where(eq(scans.id, scanId));
      expect(row).toEqual({ status, updatedAt: endedAt });
    },
  );

  it("says which live scans of the account are on a Runner, so a limit can count them apart", async () => {
    const repo = neonScanRepo(test.http);
    await queue(repo, paramsFor(acme, "act-cloud"));
    await queue(repo, paramsFor(acme, "act-on-runner"));
    await test.raw
      .update(scans)
      .set({ startedBy: acmePartyId, startChannel: "dashboard" })
      .where(eq(scans.id, "act-on-runner"));
    const [runner] = await test.raw
      .insert(tenantRunners)
      .values({ tenantId: acme, name: "desk", createdBy: acmePartyId })
      .returning();
    await test.raw.insert(scanRunnerJobs).values({
      tenantId: acme,
      scanId: "act-on-runner",
      runnerId: runner.id,
      state: "queued",
      repoUrl: "https://github.com/octocat/act-on-runner",
      prompt: "p",
      optionsJson: "{}",
      priorsJson: "[]",
    });

    const active = await Effect.runPromise(repo.activeSince(acme, Date.now()));

    const onRunner = active.find((scan) => scan.scanId === "act-on-runner");
    expect(onRunner?.runner).toEqual({ id: runner.id, name: "desk", ownerName: "Ada Rossi" });
    expect(onRunner?.startedBy).toEqual({ name: "Ada Rossi" });
    expect(active.find((scan) => scan.scanId === "act-cloud")?.runner ?? null).toBeNull();
  });

  it("keeps one record for a repo however its URL is spelled, per account", async () => {
    const repo = neonScanRepo(test.http);
    const first = await Effect.runPromise(repo.ensureRepo(acme, "https://github.com/Octocat/Spoon-Knife"));
    const again = await Effect.runPromise(repo.ensureRepo(acme, "https://github.com/octocat/spoon-knife.git/"));
    const theirs = await Effect.runPromise(repo.ensureRepo(other, "https://github.com/octocat/spoon-knife"));

    expect(again.id).toBe(first.id);
    expect(first).toMatchObject({ canonical: "octocat/spoon-knife", url: "https://github.com/Octocat/Spoon-Knife" });
    expect(theirs.id).not.toBe(first.id);
  });

  it("refuses a second active scan of one repo, names the running one, and lets a finished repo be scanned again", async () => {
    const repo = neonScanRepo(test.http);
    const record = await queue(repo, { ...paramsFor(acme, "dup-1"), repo: "https://github.com/octocat/dup" });

    const error = await Effect.runPromise(Effect.flip(repo.create(paramsFor(acme, "dup-2"), record.id, Date.now())));
    expect(error).toMatchObject({ _tag: "Conflict", message: "This repo already has an active scan: dup-1" });
    expect(await Effect.runPromise(repo.get(acme, "dup-2"))).toBeNull();

    await Effect.runPromise(repo.mark(acme, "dup-1", { status: "succeeded", error: null }));
    await Effect.runPromise(repo.create(paramsFor(acme, "dup-3"), record.id, Date.now()));
    expect(await Effect.runPromise(repo.get(acme, "dup-3"))).toMatchObject({ status: "queued", repoId: record.id });
  });

  it("answers 'already resumed' when a Scan is resumed twice, and lets it be resumed again once the first Resumed Scan gave its link back", async () => {
    const repo = neonScanRepo(test.http);
    const url = "https://github.com/octocat/twice";
    const record = await queue(repo, { ...paramsFor(acme, "twice-a"), repo: url });
    await Effect.runPromise(repo.mark(acme, "twice-a", { status: "failed", error: "crashed" }));
    const resumed = (scanId: string) => ({ ...paramsFor(acme, scanId), repo: url, resumesScanId: "twice-a" });
    const elsewhere = await Effect.runPromise(repo.ensureRepo(acme, "https://github.com/octocat/twice-elsewhere"));
    await Effect.runPromise(repo.create(resumed("twice-b"), elsewhere.id, Date.now()));

    const refused = await Effect.runPromise(Effect.flip(repo.create(resumed("twice-c"), record.id, Date.now())));
    expect(refused).toMatchObject({ _tag: "Conflict", message: SCANS_RESUME_ALREADY_RESUMED_MESSAGE });

    await Effect.runPromise(repo.mark(acme, "twice-b", { status: "failed", error: "refused", resumesScanId: null }));
    await Effect.runPromise(repo.create(resumed("twice-d"), record.id, Date.now()));
    expect(await Effect.runPromise(repo.get(acme, "twice-d"))).toMatchObject({ resumesScanId: "twice-a" });
  });

  it("closes a scan that stalled so the repo is not blocked for ever", async () => {
    const repo = neonScanRepo(test.http);
    const record = await queue(repo, { ...paramsFor(acme, "stall-1"), repo: "https://github.com/octocat/stall" });

    await Effect.runPromise(repo.create(paramsFor(acme, "stall-2"), record.id, PAST_ANY_WINDOW()));

    expect(await Effect.runPromise(repo.get(acme, "stall-1"))).toMatchObject({ status: "failed", step: null });
    expect(await Effect.runPromise(repo.get(acme, "stall-2"))).toMatchObject({ status: "queued" });
  });

  it("gives back the credit hold of a scan that stalled, with no charge", async () => {
    const repo = neonScanRepo(test.http);
    const record = await queue(repo, {
      ...paramsFor(acme, "stall-hold-1"),
      repo: "https://github.com/octocat/stall-hold",
    });
    await test.raw
      .insert(tenantCreditLedger)
      .values({ tenantId: acme, kind: "scan_hold", amountUsd: "-3.0000", scanId: "stall-hold-1" });

    await Effect.runPromise(repo.create(paramsFor(acme, "stall-hold-2"), record.id, PAST_ANY_WINDOW()));
    const entries = await test.raw
      .select({ kind: tenantCreditLedger.kind, amountUsd: tenantCreditLedger.amountUsd })
      .from(tenantCreditLedger)
      .where(eq(tenantCreditLedger.scanId, "stall-hold-1"));

    expect(entries.map((entry) => `${entry.kind} ${Number(entry.amountUsd)}`).toSorted()).toEqual([
      "scan_hold -3",
      "scan_settle 3",
    ]);
  });

  it("keeps the requested ref and the commit that was read", async () => {
    const repo = neonScanRepo(test.http);
    await queue(repo, paramsFor(acme, "sha-1"), "release/1.2");
    await Effect.runPromise(repo.mark(acme, "sha-1", { commitSha: "7fd1a60b01f91b314f59955a4e4d4e80d8edf11d" }));

    expect(await Effect.runPromise(repo.get(acme, "sha-1"))).toMatchObject({
      ref: "release/1.2",
      commitSha: "7fd1a60b01f91b314f59955a4e4d4e80d8edf11d",
    });
  });

  it("lists the scans of one repo, or those in one state", async () => {
    const repo = neonScanRepo(test.http);
    const record = await queue(repo, { ...paramsFor(acme, "hist-1"), repo: "https://github.com/octocat/hist" });
    await Effect.runPromise(repo.mark(acme, "hist-1", { status: "succeeded", error: null }));
    await Effect.runPromise(repo.create(paramsFor(acme, "hist-2"), record.id, Date.now()));

    const ofRepo = await Effect.runPromise(repo.list(acme, 50, undefined, { repoId: record.id }));
    const done = await Effect.runPromise(repo.list(acme, 50, undefined, { repoId: record.id, status: "succeeded" }));

    expect(ofRepo.scans.map((scan) => scan.scanId)).toEqual(["hist-1", "hist-2"]);
    expect(done.scans.map((scan) => scan.scanId)).toEqual(["hist-1"]);
  });

  it("sums what a finished lite scan found, and gives no summary to a scan that was not read", async () => {
    const repo = neonScanRepo(test.http);
    await queue(repo, paramsFor(acme, "sum-lite"));
    await queue(repo, { ...paramsFor(acme, "sum-full"), options: { ...paramsFor(acme, "x").options, skill: "full" } });
    await queue(repo, paramsFor(acme, "sum-running"));
    for (const id of ["sum-lite", "sum-full"])
      await Effect.runPromise(repo.mark(acme, id, { status: "succeeded", error: null }));
    await test.raw.insert(scanFindings).values([
      {
        tenantId: acme,
        scanId: "sum-lite",
        findingId: "F-1",
        fingerprint: "a".repeat(64),
        status: "confirmed",
        severity: "high",
        title: "t",
        class: "c",
        origin: "new",
      },
      {
        tenantId: acme,
        scanId: "sum-lite",
        findingId: "F-2",
        fingerprint: "b".repeat(64),
        status: "confirmed",
        severity: "high",
        title: "t",
        class: "c",
        origin: "carried",
      },
      {
        tenantId: acme,
        scanId: "sum-lite",
        findingId: "F-3",
        fingerprint: "c".repeat(64),
        status: "needs_validation",
        severity: null,
        title: "t",
        class: "c",
        origin: "new",
      },
    ]);

    expect((await Effect.runPromise(repo.get(acme, "sum-lite")))?.summary).toEqual({
      total: 3,
      severity: { critical: 0, high: 2, medium: 0, low: 0, informational: 0 },
      needsValidation: 1,
      new: 2,
      carried: 1,
      recheck: null,
    });
    expect((await Effect.runPromise(repo.get(acme, "sum-full")))?.summary).toBeNull();
    expect((await Effect.runPromise(repo.get(acme, "sum-running")))?.summary).toBeNull();
  });

  it("sums what a succeeded profile scan recorded, zeros when it found nothing, and nothing for a full scan recorded before the partial column", async () => {
    const repo = neonScanRepo(test.http);
    const full = { ...paramsFor(acme, "x").options, skill: "full" as const };
    for (const id of ["sum-profile", "sum-profile-clean", "sum-full-old"]) {
      await queue(repo, { ...paramsFor(acme, id), options: full });
      await Effect.runPromise(repo.mark(acme, id, { status: "succeeded", error: null }));
    }
    await test.raw.update(scans).set({ partial: false }).where(eq(scans.id, "sum-profile-clean"));
    await test.raw.update(scans).set({ partial: true }).where(eq(scans.id, "sum-profile"));
    await test.raw.insert(scanFindings).values([
      {
        tenantId: acme,
        scanId: "sum-profile",
        findingId: "auth/x",
        fingerprint: "d".repeat(64),
        status: "confirmed",
        severity: "critical",
        title: "t",
        class: "full-audit",
        origin: "new",
      },
      {
        tenantId: acme,
        scanId: "sum-profile",
        findingId: "cfg/y",
        fingerprint: "e".repeat(64),
        status: "needs_validation",
        severity: null,
        title: "t",
        class: "full-audit",
        origin: "new",
      },
    ]);

    expect((await Effect.runPromise(repo.get(acme, "sum-profile")))?.summary).toEqual({
      total: 2,
      severity: { critical: 1, high: 0, medium: 0, low: 0, informational: 0 },
      needsValidation: 1,
      new: 2,
      carried: 0,
      recheck: null,
    });
    expect((await Effect.runPromise(repo.get(acme, "sum-profile-clean")))?.summary).toMatchObject({
      total: 0,
      needsValidation: 0,
      recheck: null,
    });
    expect((await Effect.runPromise(repo.get(acme, "sum-full-old")))?.summary).toBeNull();
  });
});

describe("an Ended Scan", () => {
  const rowOf = async (scanId: string) => (await test.raw.select().from(scans).where(eq(scans.id, scanId)))[0];

  const endedScan = async (scanId: string, status: "succeeded" | "failed" | "stopped") => {
    const repo = neonScanRepo(test.http);
    await queue(repo, paramsFor(acme, scanId));
    await Effect.runPromise(repo.mark(acme, scanId, { status: "running", step: "auditing" }));
    if (status === "stopped") await Effect.runPromise(stopScanEffect(test.http, acme, scanId, new Date()));
    else await Effect.runPromise(repo.mark(acme, scanId, { status, error: status === "failed" ? "first" : null }));
    return repo;
  };

  it.each(["succeeded", "failed", "stopped"] as const)(
    "keeps its %s row when a later status, step or error write arrives",
    async (ended) => {
      const scanId = `final-${ended}`;
      const repo = await endedScan(scanId, ended);
      const before = await rowOf(scanId);

      for (const patch of [
        { status: "queued" },
        { status: "running", step: "cloning" },
        { status: "succeeded", error: null },
        { status: "failed", error: "late" },
        { step: "saving" },
        { error: "late" },
      ] as const)
        await Effect.runPromise(repo.mark(acme, scanId, patch));

      expect(await rowOf(scanId)).toEqual(before);
    },
  );

  it("keeps the Findings of a succeeded Scan when a failed write arrives after it", async () => {
    const repo = await endedScan("final-findings", "succeeded");
    await test.raw.insert(scanFindings).values({
      tenantId: acme,
      scanId: "final-findings",
      findingId: "F-1",
      title: "kept",
      class: "injection",
      severity: "high",
      status: "confirmed",
      fingerprint: "fp-kept",
    });

    await Effect.runPromise(repo.mark(acme, "final-findings", { status: "failed", error: "a later step threw" }));

    expect(await test.raw.select().from(scanFindings).where(eq(scanFindings.scanId, "final-findings"))).toHaveLength(1);
  });

  it("keeps the first error of a failed Scan when a second failed write arrives", async () => {
    const repo = await endedScan("final-error", "failed");

    await Effect.runPromise(repo.mark(acme, "final-error", { status: "failed", error: "second" }));

    expect(await Effect.runPromise(repo.get(acme, "final-error"))).toMatchObject({ status: "failed", error: "first" });
  });

  it.each(["succeeded", "failed", "stopped"] as const)("still takes the usage of a %s Scan", async (ended) => {
    const scanId = `final-usage-${ended}`;
    const repo = await endedScan(scanId, ended);

    await Effect.runPromise(repo.mark(acme, scanId, { status: "failed", error: "late", usage }));

    expect(await Effect.runPromise(repo.get(acme, scanId))).toMatchObject({ status: ended, usage });
  });

  it("warns about a write that would have changed the row, not about one that repeats its end state", async () => {
    const repo = await endedScan("final-repeat", "succeeded");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    await Effect.runPromise(repo.mark(acme, "final-repeat", { status: "succeeded", error: null, usage }));
    const afterRepeat = warn.mock.calls.length;
    await Effect.runPromise(repo.mark(acme, "final-repeat", { status: "failed", error: "late" }));
    const afterChange = warn.mock.calls.length;
    warn.mockRestore();

    expect([afterRepeat, afterChange]).toEqual([0, 1]);
  });
});
