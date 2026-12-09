import { openChef } from "./chef-session";

const QUESTIONS = [
  { id: "Q1", title: "Where does it live?", body: "Two places fit.", recommendation: "In the api." },
  { id: "Q2", title: "Who may read it?", recommendation: "Only the owner." },
];

describe("a Chef Session", () => {
  it("gives the agent the Answers the page submits", async () => {
    const chef = await openChef();
    const sessionId = await chef.startSession();

    const asked = chef.tool("ask_round", { sessionId, questions: QUESTIONS });
    await chef.waitForRound(sessionId, 1);
    const answers = [
      { id: "Q1", kind: "own", text: "In the page.", note: "cheaper" },
      { id: "Q2", kind: "accept" },
    ];
    const submitted = await chef.submit(sessionId, 1, { answers, comment: "go on" });

    expect(submitted.status).toBe(200);
    expect(await asked).toEqual({
      isError: false,
      value: { status: "answered", round: 1, answers, comment: "go on" },
    });
    await chef.close();
  });

  it(
    "says still waiting after the wait limit, and gives the Answers on the next call",
    { timeout: 10_000 },
    async () => {
      const chef = await openChef({ waitMs: 50 });
      const sessionId = await chef.startSession();

      const first = await chef.tool("ask_round", { sessionId, questions: QUESTIONS });
      expect(first).toEqual({ isError: false, value: { status: "waiting", round: 1 } });

      const answers = [
        { id: "Q1", kind: "accept" },
        { id: "Q2", kind: "defer" },
      ];
      await chef.submit(sessionId, 1, { answers, comment: "" });

      expect(await chef.tool("ask_round", { sessionId, round: 1 })).toEqual({
        isError: false,
        value: { status: "answered", round: 1, answers, comment: "" },
      });
      await chef.close();
    },
  );

  it("holds one open Round at a time and names it to an agent that asks again", async () => {
    const chef = await openChef({ waitMs: 50 });
    const sessionId = await chef.startSession();
    await chef.tool("ask_round", { sessionId, questions: QUESTIONS });

    expect(await chef.tool("ask_round", { sessionId, questions: QUESTIONS })).toEqual({
      isError: true,
      value: { message: "Round 1 is still open. Call ask_round with round 1 to wait for it." },
    });
    expect((await chef.readSession(sessionId)).rounds).toHaveLength(1);
    await chef.close();
  });

  const Q2 = { id: "Q2", kind: "accept" };

  it.each([
    ["a Question has no Answer", [Q2]],
    ["a Question is answered twice", [Q2, Q2]],
    ["an Answer names no Question of the Round", [Q2, { id: "Q9", kind: "accept" }]],
    ["Write my own has no text", [{ id: "Q1", kind: "own" }, Q2]],
    ["Write my own has only spaces", [{ id: "Q1", kind: "own", text: "  " }, Q2]],
  ])("refuses a submit when %s, and the Round stays open", async (_why, answers) => {
    const chef = await openChef({ waitMs: 50 });
    const sessionId = await chef.startSession();
    await chef.tool("ask_round", { sessionId, questions: QUESTIONS });

    const submitted = await chef.submit(sessionId, 1, { answers, comment: "" });

    expect(submitted.status).toBe(400);
    expect((await chef.readSession(sessionId)).rounds[0].answers).toBeNull();
    await chef.close();
  });
});
