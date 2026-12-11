import { openChef } from "./chef-session";
import { settledSession } from "./chef-build";

describe("an Action", () => {
  it.each([
    ["no agent ever waited", false],
    ["the agent stopped waiting", true],
  ])("is refused, and never queued, when %s", async (_why, waitedBefore) => {
    const chef = await openChef({ waitMs: 50, pickupMs: 50 });
    const sessionId = await settledSession(chef);
    if (waitedBefore) await chef.tool("wait_for_action", { sessionId });

    const response = await chef.act(sessionId, { action: "make_spec" });

    expect(response.status).toBe(409);
    expect((await chef.tool("wait_for_action", { sessionId })).value).toEqual({ status: "waiting" });
    await chef.close();
  });

  it("reaches a waiting agent once when its button is pressed twice", async () => {
    const chef = await openChef({ waitMs: 5_000, pickupMs: 5_000 });
    const sessionId = await settledSession(chef);
    const waiting = chef.tool("wait_for_action", { sessionId });
    await expect.poll(async () => (await chef.readSession(sessionId)).agent).toBe("waiting");

    const pressed = await Promise.all([1, 2].map(() => chef.act(sessionId, { action: "make_spec" })));

    expect(pressed.map((response) => response.status).toSorted()).toEqual([200, 409]);
    expect((await waiting).value).toMatchObject({ status: "action", action: "make_spec" });
    expect((await chef.readSession(sessionId)).understood).toBe(true);
    await chef.close();
  });

  it("reaches the agent that is waiting, with its note and instructions", async () => {
    const chef = await openChef({ waitMs: 5_000, pickupMs: 5_000 });
    const sessionId = await settledSession(chef);
    const waiting = chef.tool("wait_for_action", { sessionId });
    await expect.poll(async () => (await chef.readSession(sessionId)).agent).toBe("waiting");

    const response = await chef.act(sessionId, { action: "keep_going", note: "What about caching?" });

    expect(response.status).toBe(200);
    const { value } = await waiting;
    expect(value).toMatchObject({ status: "action", action: "keep_going", note: "What about caching?" });
    expect(value.instructions).toContain("ask_round");
    await chef.close();
  });
});
