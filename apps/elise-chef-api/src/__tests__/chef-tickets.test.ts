import { openChef } from "./chef-session";
import { askAndSubmit, type Chef, makeSpec, makeTickets, QUESTIONS, settledSession, ticket } from "./chef-build";

type Listed = { number: number; title: string; status: string; ready: boolean; affected: boolean };

const listTickets = async (chef: Chef, sessionId: string): Promise<Listed[]> =>
  (await chef.tool("list_tickets", { sessionId })).value.tickets;

const finish = (chef: Chef, sessionId: string, number: number, met: boolean[]) =>
  chef.tool("finish_ticket", {
    sessionId,
    ticket: number,
    status: "done",
    criteria: met.map((value, index) => ({ number: index + 1, met: value })),
  });

describe("a Spec and its Tickets", () => {
  it("gives a builder the Decisions with the owner's Answers, notes and Round comments", async () => {
    const chef = await openChef();
    const sessionId = await settledSession(chef);
    await makeSpec(chef, sessionId);

    const { value } = await chef.tool("get_spec", { sessionId });

    expect(value).toMatchObject({ number: 1, title: "A thing", understood: true });
    expect(value.decisions).toEqual([
      {
        id: "Q1",
        title: "Where does it live?",
        answer: { kind: "accept", text: "In the api.", note: "keep it small" },
        comment: "ship it this week",
      },
      {
        id: "Q2",
        title: "Who may read it?",
        answer: { kind: "own", text: "The owner and the agent." },
        comment: "ship it this week",
      },
    ]);
    await chef.close();
  });

  it("calls a Ticket ready only once every Ticket it waits for is done", async () => {
    const chef = await openChef();
    const sessionId = await settledSession(chef);
    await makeSpec(chef, sessionId);
    await makeTickets(chef, sessionId, [ticket(1), ticket(2), ticket(3, [1, 2])]);
    const ready = async () => (await listTickets(chef, sessionId)).filter((one) => one.ready).map((one) => one.number);
    expect(await ready()).toEqual([1, 2]);

    for (const number of [1, 2]) await chef.tool("start_ticket", { sessionId, ticket: number, branch: `t/${number}` });
    await finish(chef, sessionId, 1, [true, true]);
    expect((await finish(chef, sessionId, 2, [true, false])).value).toEqual({ status: "in_progress" });
    expect(await ready()).toEqual([]);

    await finish(chef, sessionId, 2, [true, true]);

    expect(await ready()).toEqual([3]);
    await chef.close();
  });

  it.each([
    ["two of them have one number", [ticket(1), ticket(1)], "same number"],
    ["one waits for a Ticket that is not there", [ticket(1, [7])], "no Ticket 7"],
    ["they wait for each other", [ticket(1, [2]), ticket(2, [1])], "wait for itself"],
  ])("refuses Tickets when %s, and stores none", async (_why, tickets, message) => {
    const chef = await openChef();
    const sessionId = await settledSession(chef);
    await makeSpec(chef, sessionId);

    const refused = await makeTickets(chef, sessionId, tickets);

    expect(refused.isError).toBe(true);
    expect(refused.value.message).toContain(message);
    expect(await listTickets(chef, sessionId)).toEqual([]);
    await chef.close();
  });

  it("starts no Ticket before the one it waits for is done, and finishes none that is not started", async () => {
    const chef = await openChef();
    const sessionId = await settledSession(chef);
    await makeSpec(chef, sessionId);
    await makeTickets(chef, sessionId, [ticket(1), ticket(2, [1])]);

    const early = await chef.tool("start_ticket", { sessionId, ticket: 2, branch: "t/2" });
    expect(early.value.message).toContain("waits for Ticket 1");
    expect((await finish(chef, sessionId, 1, [true, true])).value.message).toContain("not started");

    await chef.tool("start_ticket", { sessionId, ticket: 1, branch: "t/1" });
    expect((await finish(chef, sessionId, 1, [true])).value.message).toContain("each of the 2 criteria");

    expect((await listTickets(chef, sessionId)).map((one) => one.status)).toEqual(["in_progress", "open"]);
    await chef.close();
  });

  it("has no Spec to give before one is written", async () => {
    const chef = await openChef();
    const sessionId = await settledSession(chef);

    const refused = await chef.tool("get_spec", { sessionId });

    expect(refused.isError).toBe(true);
    expect(refused.value.message).toContain("no such Spec revision");
    await chef.close();
  });

  it("marks a started Ticket affected when a new revision changes one of its Decisions", async () => {
    const chef = await openChef();
    const sessionId = await settledSession(chef);
    await makeSpec(chef, sessionId);
    await makeTickets(chef, sessionId, [ticket(1), ticket(2, [], ["Q2"]), ticket(3)]);
    for (const number of [1, 2]) await chef.tool("start_ticket", { sessionId, ticket: number, branch: `t/${number}` });

    await chef.reopen(sessionId, "Q1");
    const own = { answers: [{ id: "Q1", kind: "own", text: "In the web app." }], comment: "" };
    await askAndSubmit(chef, sessionId, 2, [QUESTIONS[0]], own);
    expect((await makeSpec(chef, sessionId)).value).toEqual({ revision: 2 });

    const affected = (await listTickets(chef, sessionId)).map((one) => one.affected);
    expect(affected).toEqual([true, false, false]);
    const first = await chef.tool("get_spec", { sessionId, revision: 1 });
    expect(first.value.decisions[0].answer.text).toBe("In the api.");

    const rewritten = [1, 3, 4].map((number) => ({ ...ticket(number), title: `Again ${number}` }));
    await makeTickets(chef, sessionId, rewritten);

    expect((await listTickets(chef, sessionId)).map(({ title, status }) => [title, status])).toEqual([
      ["Ticket 1", "in_progress"],
      ["Ticket 2", "in_progress"],
      ["Again 3", "open"],
      ["Again 4", "open"],
    ]);
    await chef.close();
  });
});
