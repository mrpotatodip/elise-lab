import { openChef } from "./chef-session";

const QUESTIONS = [
  { id: "Q1", title: "Where does it live?", recommendation: "In the api." },
  { id: "Q2", title: "Who may read it?", recommendation: "Only the owner." },
];

const frontierIds = (result: { value: { frontier: { id: string }[] } }) => result.value.frontier.map(({ id }) => id);

describe("the Decisions of a Session", () => {
  it("keeps a Deferred Question on the Frontier after its Round is submitted", async () => {
    const chef = await openChef({ waitMs: 50 });
    const sessionId = await chef.startSession();
    await chef.tool("ask_round", { sessionId, questions: QUESTIONS });

    const answers = [
      { id: "Q1", kind: "accept" },
      { id: "Q2", kind: "defer" },
    ];
    await chef.submit(sessionId, 1, { answers, comment: "" });

    expect(frontierIds(await chef.tool("get_frontier", { sessionId }))).toEqual(["Q2"]);
    await chef.close();
  });

  it("puts a Decision on the Frontier only when every Decision it depends on is settled", async () => {
    const chef = await openChef({ waitMs: 50 });
    const sessionId = await chef.startSession();
    await chef.tool("ask_round", { sessionId, questions: QUESTIONS });
    await chef.tool("record_decision", { sessionId, id: "Q3", title: "How is it cached?", dependsOn: ["Q1", "Q2"] });
    const before = frontierIds(await chef.tool("get_frontier", { sessionId }));

    const half = [
      { id: "Q1", kind: "accept" },
      { id: "Q2", kind: "defer" },
    ];
    await chef.submit(sessionId, 1, { answers: half, comment: "" });
    const halfway = frontierIds(await chef.tool("get_frontier", { sessionId }));
    await chef.tool("ask_round", { sessionId, questions: [QUESTIONS[1]] });
    await chef.submit(sessionId, 2, { answers: [{ id: "Q2", kind: "accept" }], comment: "" });

    expect(before).toEqual(["Q1", "Q2"]);
    expect(halfway).toEqual(["Q2"]);
    expect(frontierIds(await chef.tool("get_frontier", { sessionId }))).toEqual(["Q3"]);
    await chef.close();
  });

  type Chef = Awaited<ReturnType<typeof openChef>>;

  it.each([
    [
      "the agent",
      "the code disagrees",
      async (chef: Chef, sessionId: string) => {
        await chef.tool("reopen_decision", { sessionId, id: "Q1", reason: "the code disagrees" });
      },
    ],
    [
      "the owner",
      null,
      async (chef: Chef, sessionId: string) => {
        await chef.reopen(sessionId, "Q1");
      },
    ],
  ])(
    "puts a Decision %s reopens back on the Frontier and marks the ones under it to check",
    async (_who, reason, reopen) => {
      const chef = await openChef({ waitMs: 50 });
      const sessionId = await chef.startSession();
      const questions = ["Q1", "Q2", "Q3", "Q4"].map((id) => ({ id, title: id, recommendation: `${id} yes` }));
      await chef.tool("ask_round", { sessionId, questions });
      await chef.tool("record_decision", { sessionId, id: "Q2", title: "Q2", dependsOn: ["Q1"] });
      await chef.tool("record_decision", { sessionId, id: "Q3", title: "Q3", dependsOn: ["Q2"] });
      const answers = questions.map(({ id }) => ({ id, kind: "accept" }));
      await chef.submit(sessionId, 1, { answers, comment: "" });

      await reopen(chef, sessionId);

      const result = await chef.tool("get_frontier", { sessionId });
      expect(frontierIds(result)).toEqual(["Q1"]);
      expect(result.value.frontier[0].reopenReason).toBe(reason);
      const { decisions } = await chef.readSession(sessionId);
      expect(decisions.map(({ id, state }) => [id, state])).toEqual([
        ["Q1", "open"],
        ["Q2", "to_check"],
        ["Q3", "to_check"],
        ["Q4", "settled"],
      ]);
      expect(result.value.toCheck.map(({ id, answer }: { id: string; answer: object }) => [id, answer])).toEqual([
        ["Q2", { kind: "accept", text: "Q2 yes" }],
        ["Q3", { kind: "accept", text: "Q3 yes" }],
      ]);
      await chef.close();
    },
  );

  it("refuses to reopen a Decision that is not settled", async () => {
    const chef = await openChef({ waitMs: 50 });
    const sessionId = await chef.startSession();
    await chef.tool("ask_round", { sessionId, questions: QUESTIONS });

    const refused = await chef.reopen(sessionId, "Q1");

    expect(refused.status).toBe(409);
    await chef.close();
  });

  it("lists the past Sessions under their Codebase, newest first", async () => {
    const chef = await openChef({ waitMs: 50 });
    const start = async (name: string, topic: string) => {
      const codebase = { remote: `git@github.com:owner/${name}.git`, path: `/work/${name}` };
      const { value } = await chef.tool("start_session", { ...codebase, topic });
      return value.sessionId as string;
    };
    await start("thing", "first");
    await start("other", "elsewhere");
    const latest = await start("thing", "second");
    await chef.tool("ask_round", { sessionId: latest, questions: QUESTIONS });

    const listed = await chef.listSessions();

    expect(
      listed.map(({ remote, sessions }) => [remote, sessions.map(({ topic, openRound }) => [topic, openRound])]),
    ).toEqual([
      [
        "git@github.com:owner/thing.git",
        [
          ["second", 1],
          ["first", null],
        ],
      ],
      ["git@github.com:owner/other.git", [["elsewhere", null]]],
    ]);
    await chef.close();
  });

  it.each([
    ["is not recorded", "Q1", ["Q9"], "Q9 is not recorded yet. Record it first."],
    ["is the Decision itself", "Q1", ["Q1"], "Q1 cannot depend on Q1: that would make a loop."],
    ["already depends on this one", "Q1", ["Q2"], "Q1 cannot depend on Q2: that would make a loop."],
  ])("refuses a dependency that %s", async (_why, id, dependsOn, message) => {
    const chef = await openChef({ waitMs: 50 });
    const sessionId = await chef.startSession();
    await chef.tool("ask_round", { sessionId, questions: QUESTIONS });
    await chef.tool("record_decision", { sessionId, id: "Q2", title: "Who may read it?", dependsOn: ["Q1"] });

    const refused = await chef.tool("record_decision", { sessionId, id, title: "Where does it live?", dependsOn });

    expect(refused).toEqual({ isError: true, value: { message } });
    expect(frontierIds(await chef.tool("get_frontier", { sessionId }))).toEqual(["Q1"]);
    await chef.close();
  });
});
