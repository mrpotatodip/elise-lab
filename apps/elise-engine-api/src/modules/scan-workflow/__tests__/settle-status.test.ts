import { describe, expect, it } from "vitest";
import { settleStatusOf } from "#/modules/scan-workflow/lib";

describe("the status a Scan's credit is settled as", () => {
  it.each([
    { row: "succeeded", workflow: "failed", settled: "succeeded" },
    { row: "failed", workflow: "succeeded", settled: "failed" },
    { row: "stopped", workflow: "failed", settled: null },
    { row: "stopped", workflow: "succeeded", settled: null },
    { row: "running", workflow: "failed", settled: "failed" },
    { row: "queued", workflow: "succeeded", settled: "succeeded" },
    { row: null, workflow: "failed", settled: "failed" },
  ] as const)("settles a $row row the Workflow ended as $workflow as $settled", ({ row, workflow, settled }) => {
    expect(settleStatusOf(row, workflow)).toBe(settled);
  });
});
