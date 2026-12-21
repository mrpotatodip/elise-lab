import { describe, expect, it } from "vitest";
import type { NeedsValidationFindingRecord } from "@repo/contracts/elise";
import type { FullFinding } from "#/modules/scan-records/schemas";
import { fullFindingRowOf } from "#/modules/scan-records/utils";

const lead = (extra: {
  blocker?: NeedsValidationFindingRecord["blocker"];
  blockers?: string[];
  status_reused_from?: string;
}): FullFinding => ({
  verdict: "needs_validation",
  fingerprint: "config/proxy-header-strip",
  title: "Proxy may strip the header",
  description: "The header may be lost upstream",
  evidence: [],
  validation_plan: { local: "run the proxy" },
  ...extra,
});

const params = { accountId: "acc", scanId: "scan-1" };

describe("fullFindingRowOf", () => {
  it("keeps the blocker kind and what is missing in the needs text", async () => {
    const row = await fullFindingRowOf(
      lead({ blocker: "deployment_config", blockers: ["the proxy config is not in the repository"] }),
      params,
    );
    expect(row.needs).toBe(
      "Blocked by: deployment_config\nMissing: the proxy config is not in the repository\nLocal: run the proxy",
    );
  });

  it("keeps the Scan a reused status came from, and nothing for a status checked in this Scan", async () => {
    const reused = await fullFindingRowOf(lead({ status_reused_from: "scan-0" }), params);
    const checked = await fullFindingRowOf(lead({}), params);
    expect([reused.statusReusedFrom, checked.statusReusedFrom]).toEqual(["scan-0", null]);
  });

  it("leaves needs as the plan when a lead has no blocker", async () => {
    const row = await fullFindingRowOf(lead({}), params);
    expect(row.needs).toBe("Local: run the proxy");
  });
});
