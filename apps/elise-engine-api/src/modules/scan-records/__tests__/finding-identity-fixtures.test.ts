import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ConfirmedFindingRecordSchema, FINDING_CLASS_VALUES } from "@repo/contracts/elise";
import { fullFindingRowOf } from "#/modules/scan-records/utils";

const CASES = resolve(__dirname, "../../../../../../packages/contracts/fixtures/finding-identity/cases.json");
const SentSchema = z.object({
  class: z.string(),
  file: z.string(),
  function: z.string().optional(),
  quote: z.string().optional(),
});
const shared = z
  .object({
    classes: z.array(z.string()),
    cases: z.array(
      z.object({
        name: z.string(),
        sent: SentSchema.nullable(),
        key: z.string().nullable(),
        code: z.string().nullable(),
      }),
    ),
  })
  .parse(JSON.parse(readFileSync(CASES, "utf8")));

const rowOf = (identity: z.infer<typeof SentSchema>) =>
  fullFindingRowOf(
    ConfirmedFindingRecordSchema.parse({
      verdict: "confirmed",
      fingerprint: "agent-chosen",
      title: "t",
      description: "d",
      severity: { overall_severity: "high" },
      remediation: { strategy: "s" },
      identity,
    }),
    { accountId: "acme", scanId: "scan-1" },
  );

describe("the identity rule the Runner and the engine share", () => {
  it("has the same list of classes", () => {
    expect([...FINDING_CLASS_VALUES]).toEqual(shared.classes);
  });

  it.each(shared.cases.filter((item) => item.sent !== null))("reads $name", async ({ sent, key, code }) => {
    const row = await rowOf(sent ?? { class: "", file: "" });

    expect([row.identityKey, row.codeText]).toEqual([key, code ?? undefined]);
  });

  it("keeps no identity for a class that is not on the list", async () => {
    const row = await rowOf({ class: "sql", file: "src/a.ts", function: "save" });

    expect(row.identityKey).toBeUndefined();
  });
});
