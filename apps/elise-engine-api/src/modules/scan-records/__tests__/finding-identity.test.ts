import { describe, expect, it } from "vitest";
import { sha256Hex } from "@repo/db-elise";
import { testSealer } from "#/__tests__/sealed-test-helpers";
import type { HeldFinding, ReportedFindingRow } from "#/modules/scan-records/types";
import { fullFindingRowOf, identifiedRowsOf } from "#/modules/scan-records/utils";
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

const held = (identityHmac: string | null, decision: string | null = null): HeldFinding => ({
  fingerprint: "held-fingerprint",
  fingerprintHmac: null,
  findingId: "earlier-id",
  file: "src/a.ts",
  evidenceFilesJson: JSON.stringify(["src/a.ts"]),
  identityHmac,
  decision,
});

const reported = async (
  findingId: string,
  identityHmac: string | null,
  file = "src/a.ts",
): Promise<ReportedFindingRow> => ({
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
