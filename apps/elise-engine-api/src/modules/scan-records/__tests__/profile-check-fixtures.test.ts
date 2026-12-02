import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { checkRunnerProfile } from "#/modules/scan-records/utils";

const FIXTURES = resolve(__dirname, "../../../../../../packages/contracts/fixtures/profile-check");

const FixtureSchema = z.object({
  name: z.string(),
  asked: z.enum(["quick", "standard", "deep"]),
  files: z.object({ ledger: z.unknown(), metadata: z.unknown(), findings: z.unknown() }),
  engine: z.union([
    z.object({ result: z.literal("met") }),
    z.object({ result: z.literal("lesser"), profile: z.string() }),
    z.object({ result: z.literal("unmet") }),
  ]),
});

const fixtures = readdirSync(FIXTURES)
  .filter((file) => file.endsWith(".json"))
  .map((file) => FixtureSchema.parse(JSON.parse(readFileSync(resolve(FIXTURES, file), "utf8"))));

// -----
// The shared fixture ledgers in, the Profile check out. The Runner's
// typed reader reads the same files (core/tests/ledger_parity.rs).
// -----
describe("checkRunnerProfile on the shared fixtures", () => {
  it.each(fixtures.map((fixture) => [fixture.name, fixture] as const))("%s", (_name, fixture) => {
    const check = checkRunnerProfile(fixture.asked, {
      report: "# Report\n\nA pass.\n",
      ledger: JSON.stringify(fixture.files.ledger),
      metadata: JSON.stringify(fixture.files.metadata),
      findings: JSON.stringify(fixture.files.findings),
    });

    expect(check).toEqual(fixture.engine);
  });

  it("has fixtures to read", () => {
    expect(fixtures.length).toBeGreaterThanOrEqual(5);
  });
});
