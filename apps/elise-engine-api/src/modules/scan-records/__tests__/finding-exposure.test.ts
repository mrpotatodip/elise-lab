import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { FindingListSchema } from "@repo/contracts/elise";
import { scanFindings, scans } from "@repo/db-elise/schema";
import { fakeBindings, TEST_DATA_MASTER_KEY } from "#/__tests__/fake-bindings";
import { openTestDb, scanValues, seedRepo, seedTenant, type TestDb } from "#/__tests__/test-db";
import { callAs, tenantRouteApp } from "#/__tests__/tenant-route-harness";
import { resolveScanBranchEffect } from "#/modules/branches";
import { repoFindingsEffect } from "#/modules/repos/queries";
import { saveScanFilesEffect } from "#/modules/scan-store";
import { recordSealedScanSvc } from "#/modules/scan-records/handlers";
import { sealerEffect, unsealerEffect } from "#/modules/sealed-data";
import type { ScanParams } from "#/schemas";

const REPO = "https://github.com/octocat/Hello-World";
const SEALED = /^sealed:v1:/;
const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect);
const EnvelopeSchema = z.object({ data: FindingListSchema });

let test: TestDb;
let acme: string;
let repoId: string;
let tick = 0;
const bindings = fakeBindings();
const app = tenantRouteApp(() => test);

const identity = (name: string) => ({ class: "injection", file: "src/a.ts", function: name });

type ConfirmedExtra = { needs_login?: boolean; estimated_severity?: string };
type LeadExtra = {
  estimated_severity?: string;
  suggested_fix?: string;
  missing_repo?: { name: string; file: string; line: number; quote?: string };
};

const confirmed = (id: string, severity: string, extra: ConfirmedExtra = {}) => ({
  verdict: "confirmed",
  fingerprint: id,
  title: id,
  description: "the query takes the value as it is",
  severity: { overall_severity: severity },
  evidence: [{ file: "src/a.ts", line: 1, description: "no check" }],
  remediation: { strategy: "bind the value" },
  identity: identity(id),
  ...extra,
});

const lead = (id: string, extra: LeadExtra & { needs_login?: boolean } = {}) => ({
  verdict: "needs_validation",
  fingerprint: id,
  title: id,
  description: "the upload may be open",
  evidence: [{ file: "src/a.ts", line: 1, description: "no check" }],
  validation_plan: { local: "run the proxy" },
  blocker: "server_code_absent",
  blockers: ["the server repo is not here"],
  identity: identity(id),
  ...extra,
});

const recordScan = async (scanId: string, findings: unknown[]) => {
  tick += 1;
  const createdAt = new Date(Date.UTC(2026, 10, 1, 0, tick)).toISOString();
  await test.raw.insert(scans).values(
    scanValues(acme, repoId, scanId, createdAt, {
      skill: "full",
      status: "running",
      step: "saving",
      commitSha: "c1",
    }),
  );
  const params: ScanParams = {
    scanId,
    accountId: acme,
    repo: REPO,
    options: { skill: "full", model: "claude-haiku-5-5", effort: "low", profile: "quick", maxBudgetUsd: 1 },
    createdAt,
  };
  const sealer = await run(sealerEffect(test.http, TEST_DATA_MASTER_KEY, acme));
  await run(
    saveScanFilesEffect(bindings.env.REPORTS, sealer, acme, scanId, {
      "REPORT.md": "# Report",
      "findings.json": JSON.stringify(findings),
    }),
  );
  const outcome = await run(resolveScanBranchEffect(test.http, acme, repoId, { name: "main", ref: null }));
  await run(
    recordSealedScanSvc(
      test.http,
      { REPORTS: bindings.env.REPORTS, DATA_MASTER_KEY: TEST_DATA_MASTER_KEY },
      params,
      repoId,
      { ...outcome, name: "main" },
      "succeeded",
      null,
      null,
    ),
  );
};

const listed = async (scanId: string) =>
  EnvelopeSchema.parse(await (await callAs(app, acme, `/findings?scanId=${scanId}`)).json()).data.findings;

beforeAll(async () => {
  test = await openTestDb();
  acme = (await seedTenant(test, "acme")).tenantId;
  repoId = await seedRepo(test, acme, REPO);
});

afterAll(async () => {
  await test.close();
});

describe("Findings ranked by exposure", () => {
  const FINDINGS = [
    confirmed("login-high", "high", { needs_login: true }),
    confirmed("open-medium", "medium", { needs_login: false }),
    confirmed("login-critical", "critical", { needs_login: true }),
    confirmed("open-low", "low", { needs_login: false }),
    confirmed("open-high", "high", { needs_login: false }),
    confirmed("open-high-b", "high", { needs_login: false }),
    confirmed("unknown-low", "low"),
  ];

  it("lists the ones that need no login first, then by severity, with unknown exposure between", async () => {
    await recordScan("rank-a", FINDINGS);
    const titles = (await listed("rank-a")).map((finding) => finding.title);

    expect(titles.slice(0, 2).toSorted()).toEqual(["open-high", "open-high-b"]);
    expect(titles.slice(2, 5)).toEqual(["open-medium", "open-low", "unknown-low"]);
    expect(titles.slice(5)).toEqual(["login-critical", "login-high"]);
  });

  it("gives the same order for the same Findings, whatever order they were reported in", async () => {
    await recordScan("rank-b", FINDINGS.toReversed());
    const first = (await listed("rank-a")).map((finding) => finding.title);
    const second = (await listed("rank-b")).map((finding) => finding.title);

    expect(second).toEqual(first);
  });

  it("gives a Branch's Findings the same order as the Scan's, and shows where a status was reused from", async () => {
    await recordScan(
      "rank-c",
      FINDINGS.map((finding) => ({
        ...finding,
        status_reused_from: finding.title === "open-low" ? "s-old" : undefined,
      })),
    );
    const unsealer = await run(unsealerEffect(test.http, TEST_DATA_MASTER_KEY, acme));
    const branch = [...(await run(repoFindingsEffect(test.http, acme, undefined, unsealer))).values()].flat();
    const scanOrder = (await listed("rank-c")).map((finding) => finding.title);

    expect(branch.map((finding) => finding.title)).toEqual(scanOrder);
    expect(branch.map((finding) => finding.statusReusedFrom).filter(Boolean)).toEqual(["s-old"]);
  });

  it("shows whether a Finding needs a login, and nothing for a record that does not say", async () => {
    const found = await listed("rank-a");
    const byTitle = (title: string) => found.find((finding) => finding.title === title);

    expect([
      byTitle("open-low")?.needsLogin,
      byTitle("login-high")?.needsLogin,
      byTitle("unknown-low")?.needsLogin,
    ]).toEqual([false, true, null]);
  });
});

describe("a Finding that needs validation", () => {
  it("carries a likely severity as an estimate, keeps its stored severity empty and its suggested fix as the fix", async () => {
    await recordScan("estimate", [
      lead("L-1", { estimated_severity: "high", suggested_fix: "Check the upload route in the server repo first." }),
    ]);
    const [finding] = await listed("estimate");
    const [row] = await test.raw.select().from(scanFindings).where(eq(scanFindings.scanId, "estimate"));

    expect([finding.severity, finding.estimatedSeverity, finding.fix]).toEqual([
      null,
      "high",
      "Check the upload route in the server repo first.",
    ]);
    expect([row.severity, row.estimatedSeverity, row.fix]).toEqual([null, "high", expect.stringMatching(SEALED)]);
  });

  it("ignores an estimate on a confirmed Finding", async () => {
    await recordScan("estimate-confirmed", [confirmed("C-1", "low", { estimated_severity: "critical" })]);
    const [row] = await test.raw.select().from(scanFindings).where(eq(scanFindings.scanId, "estimate-confirmed"));

    expect([row.severity, row.estimatedSeverity]).toEqual(["low", null]);
  });

  it("names the missing repo with the source it was read from, sealed in the database", async () => {
    const missing = { name: "acme/api", file: "src/a.ts", line: 3, quote: "import api from 'acme/api'" };
    await recordScan("missing-repo", [lead("M-1", { missing_repo: missing })]);
    const [finding] = await listed("missing-repo");
    const [row] = await test.raw.select().from(scanFindings).where(eq(scanFindings.scanId, "missing-repo"));

    expect(finding.missingRepo).toEqual(missing);
    expect(row.missingRepoJson).toMatch(SEALED);
  });

  it("shows no repo name when it comes without a quote", async () => {
    await recordScan("missing-no-quote", [
      lead("M-2", { missing_repo: { name: "acme/api", file: "src/a.ts", line: 3 } }),
    ]);
    const [finding] = await listed("missing-no-quote");

    expect(finding.missingRepo ?? null).toBeNull();
  });

  it("looks as it did without the new fields", async () => {
    await recordScan("plain-lead", [lead("L-2")]);
    const [finding] = await listed("plain-lead");

    expect([finding.estimatedSeverity ?? null, finding.missingRepo ?? null, finding.fix]).toEqual([null, null, null]);
  });
});
