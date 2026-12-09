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
