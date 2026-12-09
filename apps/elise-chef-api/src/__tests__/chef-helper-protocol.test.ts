import { chefTooOldText } from "@repo/contracts/chef";
import helloFixture from "../../../../packages/contracts/fixtures/chef-helper/hello.json";
import { readHelperHello } from "#/modules/helper/helper-messages";
import { CHECKOUT, HELPER_ID, openChef } from "./chef-session";

const STALE = "Your elise is too old for Import docs. Update it and run `elise chef run` again.";

describe("a helper's hello", () => {
  it("is read from the shared fixture", () => {
    expect(readHelperHello(JSON.stringify(helloFixture))).toBe(helloFixture.protocol);
  });

  it.each([
    ["a checkouts report", JSON.stringify({ type: "checkouts", checkouts: [] })],
    ["a protocol of zero", JSON.stringify({ type: "hello", protocol: 0 })],
    ["a protocol that is not a number", JSON.stringify({ type: "hello", protocol: "2" })],
    ["text that is not JSON", "hello"],
  ])("is not read from %s", (_what, text) => {
    expect(readHelperHello(text)).toBeUndefined();
  });
});

describe("a helper too old for a job kind", () => {
  it("is told so on the page as soon as it is connected", async () => {
    const chef = await openChef();
    await chef.connectHelper({ protocol: null });

    expect(await chef.listHelpers()).toMatchObject([{ protocol: 1 }]);
    expect(chefTooOldText("import")).toBe(STALE);
    await chef.close();
  });

  it("is refused an import at once with that text, and is sent nothing", async () => {
    const chef = await openChef({ waitMs: 50, pickupMs: 50 });
    await chef.connectHelper({ protocol: null });
    const sessionId = await chef.startSession();

    const response = await chef.postPage(`/sessions/${sessionId}/docs/import`);

    expect(response.status).toBe(409);
    expect(await response.text()).toContain(STALE);
    expect(chef.imports).toEqual([]);
    await chef.close();
  });

  it("is still sent an agent job, which every helper understands", async () => {
    const chef = await openChef();
    await chef.connectHelper({ protocol: null });

    const response = await chef.startFromPage({ helperId: HELPER_ID, path: CHECKOUT.path, topic: "A topic" });

    expect(response.status).toBe(200);
    expect(chef.jobs).toHaveLength(1);
    await chef.close();
  });

  it("does not stop a current helper, which gets the import request", async () => {
    const chef = await openChef({ waitMs: 50, pickupMs: 50 });
    await chef.connectHelper({ protocol: helloFixture.protocol });
    const sessionId = await chef.startSession();

    const response = await chef.postPage(`/sessions/${sessionId}/docs/import`);

    expect(await response.text()).not.toContain("too old");
    expect(chef.imports).toHaveLength(1);
    await chef.close();
  });
});
