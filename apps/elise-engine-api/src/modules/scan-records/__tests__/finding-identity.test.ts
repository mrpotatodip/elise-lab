import { Effect } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sha256Hex } from "@repo/db-elise";
import { testSealer } from "#/__tests__/sealed-test-helpers";
import { scanFindings, scanFindingTriage, scans } from "@repo/db-elise/schema";
import { openTestDb, scanValues, seedRepo, seedTenant, type TestDb } from "#/__tests__/test-db";
import { sealFindingRowsSvc } from "#/modules/scan-records/handlers";
import type { HeldFinding, ReportedFindingRow } from "#/modules/scan-records/types";
import { fullFindingRowOf, identifiedRowsOf } from "#/modules/scan-records/utils";
import type { Sealer } from "#/modules/sealed-data";
import { ConfirmedFindingRecordSchema } from "@repo/contracts/elise";

type SentIdentity = { class: string; file: string; function?: string; quote?: string };

const record = (identity?: SentIdentity) =>
  ConfirmedFindingRecordSchema.parse({
    verdict: "confirmed",
    fingerprint: "agent-chosen",
    title: "t",
    description: "d",
    severity: { overall_severity: "high" },
    remediation: { strategy: "s" },
    identity,
  });

const rowOf = (identity?: SentIdentity) => fullFindingRowOf(record(identity), { accountId: TENANT, scanId: "scan-2" });

describe("the identity of a record from a Runner", () => {
  it("sets the class and a key of the class, file and function", async () => {
    const row = await rowOf({ class: "injection", file: "src/a.ts", function: "save" });
    expect([row.class, row.identityKey]).toEqual(["injection", '["injection","src/a.ts","save",null]']);
  });

  it("uses the quoted text outside a function", async () => {
    const row = await rowOf({ class: "injection", file: "src/a.ts", quote: "db.query(x)" });
    expect(row.identityKey).toEqual('["injection","src/a.ts",null,"db.query(x)"]');
  });

  it.each([
    ["no identity, as from an older Runner", undefined],
    ["a class outside the list", { class: "sql", file: "src/a.ts", function: "save" }],
  ])("keeps the old class and no key for %s", async (_name, identity) => {
    const row = await rowOf(identity);
    expect([row.class, row.identityKey]).toEqual(["full-audit", undefined]);
  });
});

const TENANT = "00000000-0000-4000-8000-000000000001";

const held = (
  identityHmac: string | null,
  decision: string | null = null,
  codeHmac: string | null = null,
): HeldFinding => ({
  fingerprint: "held-fingerprint",
  fingerprintHmac: null,
  earlierFingerprint: null,
  findingId: "earlier-id",
  file: "src/a.ts",
  evidenceFilesJson: JSON.stringify(["src/a.ts"]),
  identityHmac,
  codeHmac,
  decision,
});

const reported = async (
  findingId: string,
  identityHmac: string | null,
  file = "src/a.ts",
  codeHmac: string | null = null,
): Promise<ReportedFindingRow> => ({
  codeHmac,
  tenantId: TENANT,
  scanId: "scan-2",
  findingId,
  fingerprint: await sha256Hex(findingId),
  identityHmac,
  status: "confirmed",
  severity: "high",
  title: "t",
  class: "injection",
  file,
  evidenceFiles: [file],
});

describe("a Finding joined across Scans by its identity", () => {
  it("takes the fingerprint of the earlier Finding with the same identity under another ID", async () => {
    const sealer = await testSealer(TENANT);
    const rows = await identifiedRowsOf(sealer, [await reported("later-id", "same")], [held("same")]);
    expect(rows.map((row) => [row.fingerprint, row.findingId])).toEqual([["held-fingerprint", "earlier-id"]]);
  });

  it.each([
    ["another identity", "other", null],
    ["no identity, as from an older Runner", null, null],
  ])("keeps %s apart", async (_name, identityHmac, decision) => {
    const sealer = await testSealer(TENANT);
    const row = await reported("later-id", identityHmac);
    const rows = await identifiedRowsOf(sealer, [row], [held("same", decision)]);
    expect(rows.map((found) => found.fingerprint)).toEqual([await sealer.fingerprint("later-id")]);
  });

  it("does not hide a problem in another file behind a dismissed one", async () => {
    const sealer = await testSealer(TENANT);
    const row = await reported("later-id", "same", "src/b.ts");
    const rows = await identifiedRowsOf(sealer, [row], [held("same", "false_positive")]);
    expect(rows.map((found) => found.fingerprint)).toEqual([await sealer.fingerprint("later-id")]);
  });
});

describe("an earlier decision on a Finding seen again", () => {
  it.each(["false_positive", "accepted_risk"])("%s holds while the quoted code is the same", async (decision) => {
    const sealer = await testSealer(TENANT);
    const row = await reported("later-id", "same", "src/a.ts", "code-1");
    const rows = await identifiedRowsOf(sealer, [row], [held("same", decision, "code-1")]);
    expect(rows.map((found) => [found.fingerprint, found.earlierFingerprint ?? null])).toEqual([
      ["held-fingerprint", null],
    ]);
  });

  it("opens the Finding again, pointing at the earlier one, when the quoted code differs", async () => {
    const sealer = await testSealer(TENANT);
    const row = await reported("later-id", "same", "src/a.ts", "code-2");
    const rows = await identifiedRowsOf(sealer, [row], [held("same", "false_positive", "code-1")]);
    expect(rows.map((found) => [found.fingerprint, found.earlierFingerprint])).toEqual([
      [await sealer.fingerprint("later-id"), "held-fingerprint"],
    ]);
  });

  it.each([
    ["adds no link to", null],
    ["keeps the link of", "dismissed"],
  ])("%s a Finding it joins by identity after it named a dismissed one", async (_name, earlierFingerprint) => {
    const sealer = await testSealer(TENANT);
    const row = await reported("dismissed", "same", "src/a.ts", "code-2");
    const dismissed = { ...held(null, "false_positive", "code-1"), fingerprint: "dismissed" };
    const joined = { ...held("same", null, "code-2"), earlierFingerprint };
    const rows = await identifiedRowsOf(sealer, [row], [dismissed, joined]);
    expect(rows.map((found) => [found.fingerprint, found.earlierFingerprint ?? null])).toEqual([
      ["held-fingerprint", earlierFingerprint],
    ]);
  });

  it("still joins an undecided Finding whose quoted code differs", async () => {
    const sealer = await testSealer(TENANT);
    const row = await reported("later-id", "same", "src/a.ts", "code-2");
    const rows = await identifiedRowsOf(sealer, [row], [held("same", null, "code-1")]);
    expect(rows.map((found) => found.fingerprint)).toEqual(["held-fingerprint"]);
  });

  it("keeps a decision made before quoted code was stored", async () => {
    const sealer = await testSealer(TENANT);
    const row = await reported("later-id", "same", "src/a.ts", "code-2");
    const rows = await identifiedRowsOf(sealer, [row], [held("same", "false_positive", null)]);
    expect(rows.map((found) => found.fingerprint)).toEqual(["held-fingerprint"]);
  });
});

describe("the quoted code of a record from a Runner", () => {
  it("is the quote with its spaces squashed, also inside a function", async () => {
    const row = await rowOf({ class: "injection", file: "src/a.ts", function: "save", quote: "db.query(  x )" });
    expect(row.codeText).toEqual("db.query( x )");
  });
});

describe("an ID used again for a different problem", () => {
  let test: TestDb;
  let tenantId: string;
  let repoId: string;
  let sealer: Sealer;
  let count = 0;

  beforeAll(async () => {
    test = await openTestDb();
    tenantId = (await seedTenant(test, "acme")).tenantId;
    repoId = await seedRepo(test, tenantId, "https://github.com/octocat/reused");
    sealer = await testSealer(tenantId);
  });

  afterAll(async () => {
    await test.close();
  });

  const scan = async (findingId: string, file: string, code: string) => {
    count += 1;
    const scanId = `reused-${count}`;
    const when = new Date(Date.UTC(2026, 0, 1, 0, count)).toISOString();
    await test.raw
      .insert(scans)
      .values(scanValues(tenantId, repoId, scanId, when, { status: "succeeded", skill: "full" }));
    const row = { ...(await reported(findingId, null, file)), tenantId, scanId, codeText: code };
    const rows = await Effect.runPromise(sealFindingRowsSvc(test.http, sealer, tenantId, repoId, scanId, [row]));
    const [saved] = await test.raw.insert(scanFindings).values(rows).returning();
    return { fingerprint: saved.fingerprint, earlier: saved.earlierFingerprint, origin: saved.origin };
  };
  const dismiss = (fingerprint: string) =>
    test.raw.insert(scanFindingTriage).values({ tenantId, repoId, fingerprint, status: "false_positive" });

  it("is a new Finding in another file, and stays that one Finding in later Scans", async () => {
    const first = await scan("reused-elsewhere", "src/a.ts", "code-1");
    await dismiss(first.fingerprint);
    const other = await scan("reused-elsewhere", "src/b.ts", "code-2");
    expect(other).toEqual({ fingerprint: expect.any(String), earlier: null, origin: "new" });
    expect(other.fingerprint).not.toBe(first.fingerprint);
    expect(await scan("reused-elsewhere", "src/b.ts", "code-2")).toEqual({ ...other, origin: "carried" });
    expect((await scan("reused-elsewhere", "src/a.ts", "code-1")).fingerprint).toBe(first.fingerprint);

    await dismiss(other.fingerprint);
    const third = await scan("reused-elsewhere", "src/c.ts", "code-3");
    expect([first.fingerprint, other.fingerprint]).not.toContain(third.fingerprint);
  });

  it("is a new Finding linked to the earlier one when the code in the same file changed", async () => {
    const first = await scan("reused-code", "src/a.ts", "code-1");
    await dismiss(first.fingerprint);
    const changed = await scan("reused-code", "src/a.ts", "code-2");
    expect(changed.fingerprint).not.toBe(first.fingerprint);
    expect(changed.earlier).toBe(first.fingerprint);
    expect(await scan("reused-code", "src/a.ts", "code-2")).toEqual({ ...changed, origin: "carried" });
  });
});
