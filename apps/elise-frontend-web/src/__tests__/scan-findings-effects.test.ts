import { describe, expect, it } from "vitest";
import { runEngine } from "#/lib/run-engine";
import { readFindingsEffect } from "#/modules/scan/server/scans";
import { fakeEngine } from "./fake-engine";

const auth = { token: "tok", accountId: "acc" };
const none = { body: { data: { findings: [], nextCursor: null }, error: null } };
const FILE = "/scans/s1/files/findings.json";

const caught = (effect: Parameters<typeof runEngine>[0], layer: Parameters<typeof runEngine>[1]) =>
  runEngine(effect, layer).catch((error: Error) => error);

describe("reading a Scan's Findings", () => {
  it("a Scan with no recorded Findings and no findings.json has no Findings", async () => {
    const { layer } = fakeEngine({ "/findings": none, [FILE]: { status: 404 } });
    await expect(runEngine(readFindingsEffect(auth, "s1"), layer)).resolves.toEqual([]);
  });

  it("an engine error on findings.json is an error, not an empty list", async () => {
    const { layer } = fakeEngine({ "/findings": none, [FILE]: { status: 500 } });
    const error = await caught(readFindingsEffect(auth, "s1"), layer);
    expect(error).toMatchObject({ kind: "EngineRefused", status: 500 });
  });

  it("an engine error on the recorded Findings is an error", async () => {
    const { layer } = fakeEngine({ "/findings": { status: 500 } });
    const error = await caught(readFindingsEffect(auth, "s1"), layer);
    expect(error).toMatchObject({ kind: "EngineRefused", status: 500 });
  });

  it("does not ask for findings.json when Findings are recorded", async () => {
    const finding = {
      id: "11111111-1111-4111-8111-111111111111",
      scanId: "s1",
      repo: "o/n",
      findingId: "F-1",
      fingerprint: "fp",
      status: "confirmed",
      severity: "high",
      title: "T",
      class: "c",
      file: null,
      line: null,
      actor: "a",
      impact: null,
      evidence: null,
      fix: null,
      needs: null,
      createdAt: "2026-01-01T00:00:00Z",
      triage: null,
    };
    const { layer, asked } = fakeEngine({ "/findings": { body: { data: { findings: [finding], nextCursor: null } } } });
    const found = await runEngine(readFindingsEffect(auth, "s1"), layer);
    expect(found).toHaveLength(1);
    expect(asked.map((call) => call.path.split("?")[0])).toEqual(["/findings"]);
  });
});
