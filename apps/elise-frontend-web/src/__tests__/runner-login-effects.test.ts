import { describe, expect, it } from "vitest";
import { runEngine } from "#/lib/run-engine";
import { DEVICE_COPY } from "#/modules/device/constants";
import {
  approveDeviceLoginEffect,
  denyDeviceLoginEffect,
  fetchDeviceLoginEffect,
} from "#/modules/device/server/runner-login";
import { fakeEngine } from "./fake-engine";

const MINE = "6f1c1a58-4f0e-4a43-8d7e-0c9d3a5b2e11";
const OTHER = "0b6e2b0e-6a7f-4c0f-9a53-2f6a4f7d5c22";

const me = (powers: string[]) => ({
  data: {
    user: { id: "u", name: "N", email: "n@example.com" },
    partyType: "person",
    isSuperuser: false,
    accounts: [{ id: MINE, name: "A", slug: "a", role: "member", roleLabel: "Member", powers }],
  },
  error: null,
});

const caught = (effect: Parameters<typeof runEngine>[0], layer: Parameters<typeof runEngine>[1]) =>
  runEngine(effect, layer).catch((error: Error) => error);

describe("looking up a Runner login code", () => {
  it.each([400, 403, 404])("a code the engine answers %i is unusable, so the login is null", async (status) => {
    const { layer } = fakeEngine({ "/me": { body: me([]) }, "/runners/login/lookup": { status } });
    const view = await runEngine(fetchDeviceLoginEffect("tok", { code: "ABCD-EFGH" }, "203.0.113.9"), layer);
    expect(view).toMatchObject({ login: null, yourIp: "203.0.113.9" });
  });

  it("an engine error on the lookup is an error, not an unusable code", async () => {
    const { layer } = fakeEngine({ "/me": { body: me([]) }, "/runners/login/lookup": { status: 500 } });
    const error = await caught(fetchDeviceLoginEffect("tok", { code: "ABCD-EFGH" }, null), layer);
    expect(error).toMatchObject({ status: 500 });
  });
});

describe("approving and denying a Runner login", () => {
  const approval = {
    userCode: "ABCD-EFGH",
    name: "Laptop",
    runScans: true,
    cliScope: null,
    mayRecordDecisions: false,
  };

  it("refuses an Account the person may not approve for, without asking the engine to approve", async () => {
    const { layer, asked } = fakeEngine({ "/me": { body: me(["company:runners:create"]) } });
    const error = await caught(approveDeviceLoginEffect("tok", { ...approval, accountId: OTHER }), layer);
    expect(error).toMatchObject({ message: "You can't approve a login for this account." });
    expect(asked.map(({ path }) => path)).toEqual(["/me"]);
  });

  it("refuses a choice above the person's Role with the role-limit text", async () => {
    const { layer, asked } = fakeEngine({ "/me": { body: me(["company:dashboard:read"]) } });
    const error = await caught(approveDeviceLoginEffect("tok", { ...approval, accountId: MINE }), layer);
    expect(error).toMatchObject({ message: DEVICE_COPY.roleLimit });
    expect(asked.map(({ path }) => path)).toEqual(["/me"]);
  });

  it("refuses to deny for an Account the person may not act in", async () => {
    const { layer, asked } = fakeEngine({ "/me": { body: me(["company:runners:create"]) } });
    const error = await caught(denyDeviceLoginEffect("tok", { userCode: "ABCD-EFGH", accountId: OTHER }), layer);
    expect(error).toMatchObject({ message: "You can't deny a login for this account." });
    expect(asked.map(({ path }) => path)).toEqual(["/me"]);
  });
});
