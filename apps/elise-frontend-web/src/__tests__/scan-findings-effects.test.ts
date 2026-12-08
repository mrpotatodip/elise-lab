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
      id: "f1",
      title: "T",
      severity: "high",
      status: "open",
      class: "c",
      actor: "a",
      file: null,
      line: null,
    };
    const { layer, asked } = fakeEngine({ "/findings": { body: { data: { findings: [finding], nextCursor: null } } } });
    await runEngine(readFindingsEffect(auth, "s1"), layer).catch(() => undefined);
    expect(asked.map((call) => call.path.split("?")[0])).toEqual(["/findings"]);
  });
});
