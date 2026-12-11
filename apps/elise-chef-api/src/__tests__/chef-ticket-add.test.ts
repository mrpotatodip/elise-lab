import { makeSpec, makeTickets, settledSession, ticket, type Chef } from "./chef-build";
import { openChef } from "./chef-session";

type Listed = {
  number: number;
  title: string;
  status: string;
  ready: boolean;
  byHand: boolean;
  blockedBy: number[];
  decisions: string[];
  criteria: { number: number; text: string }[];
};

const listTickets = async (chef: Chef, sessionId: string): Promise<Listed[]> =>
  (await chef.tool("list_tickets", { sessionId })).value.tickets;

const byHand = (overrides: object = {}) => ({
  title: "Rename the thing",
  description: "Call it a widget.",
  criteria: ["It is renamed"],
  blockedBy: [],
  decisions: [],
  ...overrides,
});

const add = async (chef: Chef, sessionId: string, body: object) => {
  const response = await chef.postPage(`/sessions/${sessionId}/tickets`, body);
  return { status: response.status, body: (await response.json()) as { data: unknown; error: { message: string } } };
};

const specSession = async (chef: Chef) => {
  const sessionId = await settledSession(chef);
  await makeSpec(chef, sessionId);
  return sessionId;
};

describe("adding a Ticket by hand", () => {
  it("gives it the next number, starts it open, marks it by hand and returns it from list_tickets and the page", async () => {
    const chef = await openChef();
    const sessionId = await specSession(chef);
    await makeTickets(chef, sessionId, [ticket(1), ticket(2)]);

    const added = await add(
      chef,
      sessionId,
      byHand({ criteria: ["It is renamed", "It is tested"], decisions: ["Q2"] }),
    );

    expect(added).toMatchObject({ status: 200, body: { data: { number: 3 }, error: null } });
    const listed = await listTickets(chef, sessionId);
    expect(listed.map(({ number, byHand: hand }) => [number, hand])).toEqual([
      [1, false],
      [2, false],
      [3, true],
    ]);
    expect(listed[2]).toMatchObject({
      title: "Rename the thing",
      status: "open",
      ready: true,
      decisions: ["Q2"],
      criteria: [
        { number: 1, text: "It is renamed" },
        { number: 2, text: "It is tested" },
      ],
    });
    expect((await chef.readSession(sessionId)).tickets).toHaveLength(3);
    await chef.close();
  });

  it("numbers the first Ticket 1 on a Spec with none", async () => {
    const chef = await openChef();
    const sessionId = await specSession(chef);

    const added = await add(chef, sessionId, byHand());

    expect(added.body.data).toEqual({ number: 1 });
    await chef.close();
  });

  it("is ready only while nothing it waits for is open", async () => {
    const chef = await openChef();
    const sessionId = await specSession(chef);
    await makeTickets(chef, sessionId, [ticket(1)]);

    await add(chef, sessionId, byHand({ blockedBy: [1] }));
    const readyNumbers = async () =>
      (await listTickets(chef, sessionId)).filter((one) => one.ready).map((one) => one.number);
    expect(await readyNumbers()).toEqual([1]);

    await chef.tool("start_ticket", { sessionId, ticket: 1, branch: "t/1" });
    await chef.tool("finish_ticket", {
      sessionId,
      ticket: 1,
      status: "done",
      criteria: [
        { number: 1, met: true },
        { number: 2, met: true },
      ],
    });

    expect(await readyNumbers()).toEqual([2]);
    await chef.close();
  });

  it("is refused on a Session with no Spec", async () => {
    const chef = await openChef();
    const sessionId = await settledSession(chef);

    const refused = await add(chef, sessionId, byHand());

    expect(refused.status).toBe(409);
    expect(refused.body.error.message).toContain("no Spec");
    expect(await listTickets(chef, sessionId)).toEqual([]);
    await chef.close();
  });

  it.each([
    ["an empty title", { title: "   " }],
    ["no criteria", { criteria: [] }],
    ["an empty criterion", { criteria: [""] }],
  ])("is refused with %s, and stores nothing", async (_why, overrides) => {
    const chef = await openChef();
    const sessionId = await specSession(chef);

    const refused = await add(chef, sessionId, byHand(overrides));

    expect(refused.status).toBe(400);
    expect(await listTickets(chef, sessionId)).toEqual([]);
    await chef.close();
  });

  it.each([
    ["waits for a Ticket that is not there", { blockedBy: [7] }, "no Ticket 7"],
    ["would wait for itself", { blockedBy: [2] }, "wait for itself"],
    ["carries out a Decision that is not there", { decisions: ["Q9"] }, "no Decision Q9"],
  ])("is refused when it %s, and stores nothing", async (_why, overrides, message) => {
    const chef = await openChef();
    const sessionId = await specSession(chef);
    await makeTickets(chef, sessionId, [ticket(1)]);

    const refused = await add(chef, sessionId, byHand(overrides));

    expect(refused.status).toBe(400);
    expect(refused.body.error.message).toContain(message);
    expect((await listTickets(chef, sessionId)).map(({ number }) => number)).toEqual([1]);
    await chef.close();
  });
});
