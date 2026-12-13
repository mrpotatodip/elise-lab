import { CHECKOUT, openChef } from "./chef-session";

const grillSentToAgent = async (chef: Awaited<ReturnType<typeof openChef>>) =>
  (await chef.tool("start_session", { ...CHECKOUT, topic: "Plan" })).value.instructions as string;

describe("the instructions of a Session", () => {
  it("are what the user saved, and the defaults again after a reset", async () => {
    const chef = await openChef();
    const original = await grillSentToAgent(chef);

    expect((await chef.postPage("/instructions/grill", { body: "Ask one thing only." })).status).toBe(200);

    expect(await grillSentToAgent(chef)).toBe("Ask one thing only.");
    expect((await chef.readInstructions()).map(({ kind, isDefault }) => [kind, isDefault])).toEqual([
      ["grill", false],
      ["spec", true],
      ["tickets", true],
    ]);

    expect((await chef.postPage("/instructions/grill/reset")).status).toBe(200);

    expect(await grillSentToAgent(chef)).toBe(original);
    expect((await chef.readInstructions())[0]).toEqual({ kind: "grill", body: original, isDefault: true });
    await chef.close();
  });

  it.each([
    ["blank text", "grill", { body: "  \n " }],
    ["a kind Chef does not have", "review", { body: "Text." }],
  ])("refuses %s", async (_why, kind, body) => {
    const chef = await openChef();

    expect((await chef.postPage(`/instructions/${kind}`, body)).status).toBe(400);

    expect((await chef.readInstructions()).every(({ isDefault }) => isDefault)).toBe(true);
    await chef.close();
  });
});
