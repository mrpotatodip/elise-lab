import { openChef } from "./chef-session";

type Chef = Awaited<ReturnType<typeof openChef>>;

// -----
// The ADR files of the tests' own Codebases: spelled whole, each
// would read as a citation of this repo's ADRs.
// -----
const adr = (file: string) => `docs/adr/${file}`;

const importNothing = (chef: Chef, name: string) =>
  chef.tool("import_docs", { remote: `git@github.com:owner/${name}.git`, path: `/work/${name}`, files: [] });

// A Chef whose test Codebase has no docs yet.
const openDocs = async () => {
  const chef = await openChef({ waitMs: 50 });
  await importNothing(chef, "thing");
  return chef;
};

const settle = async (chef: Chef, sessionId: string, ids: string[]) => {
  const questions = ids.map((id) => ({ id, title: id, recommendation: `${id} yes` }));
  const asked = await chef.tool("ask_round", { sessionId, questions });
  const answers = ids.map((id) => ({ id, kind: "accept" }));
  await chef.submit(sessionId, asked.value.round, { answers, comment: "" });
};

const ORDER = {
  context: "Ordering",
  term: "Order",
  definition: "A request by a Customer for goods.",
  avoid: "Purchase, transaction",
};

describe("the docs of a Codebase", () => {
  it("exports the files for the terms and ADRs Chef holds", async () => {
    const chef = await openDocs();
    const sessionId = await chef.startSession();
    await settle(chef, sessionId, ["Q1"]);
    await chef.tool("add_glossary_term", { sessionId, ...ORDER, contextDescription: "Takes customer orders." });
    await chef.tool("add_glossary_term", {
      sessionId,
      context: "Ordering",
      term: "Customer",
      definition: "Who places Orders.",
    });
    await chef.tool("write_adr", {
      sessionId,
      decisionId: "Q1",
      title: "Orders are event-sourced",
      body: "We keep every change, because refunds need the history.",
      status: "accepted",
    });

    const { value } = await chef.tool("export_docs", { sessionId });

    expect(value.files).toEqual([
      {
        path: adr("0001-orders-are-event-sourced.md"),
        content: [
          "---",
          "status: accepted",
          "---",
          "",
          "# Orders are event-sourced",
          "",
          "We keep every change, because refunds need the history.",
          "",
        ].join("\n"),
      },
      {
        path: "GLOSSARY.md",
        content: [
          "# Ordering",
          "",
          "Takes customer orders.",
          "",
          "## Language",
          "",
          "**Order**:",
          "A request by a Customer for goods.",
          "_Avoid_: Purchase, transaction",
          "",
          "**Customer**:",
          "Who places Orders.",
          "",
        ].join("\n"),
      },
    ]);
    await chef.close();
  });

  it("writes a glossary map and one glossary per Context once there are two, and replaces a redefined term", async () => {
    const chef = await openDocs();
    const sessionId = await chef.startSession();
    await chef.tool("add_glossary_term", { sessionId, ...ORDER, contextDescription: "Takes customer orders." });
    await chef.tool("add_glossary_term", {
      sessionId,
      context: "Billing",
      contextPath: "src/billing/GLOSSARY.md",
      contextDescription: "Sends invoices.",
      term: "Invoice",
      definition: "A request for payment.",
      heading: "Money",
    });
    await chef.tool("add_glossary_term", {
      sessionId,
      context: "Ordering",
      term: "Order",
      definition: "A paid request.",
    });

    const { value } = await chef.tool("export_docs", { sessionId });

    expect(value.files).toEqual([
      {
        path: "GLOSSARY-MAP.md",
        content: [
          "# Glossary Map",
          "",
          "## Contexts",
          "",
          "- [Ordering](./GLOSSARY.md): Takes customer orders.",
          "- [Billing](./src/billing/GLOSSARY.md): Sends invoices.",
          "",
        ].join("\n"),
      },
      {
        path: "GLOSSARY.md",
        content:
          "# Ordering\n\nTakes customer orders.\n\n## Language\n\n**Order**:\nA paid request.\n_Avoid_: Purchase, transaction\n",
      },
      {
        path: "src/billing/GLOSSARY.md",
        content: "# Billing\n\nSends invoices.\n\n## Money\n\n**Invoice**:\nA request for payment.\n",
      },
    ]);
    await chef.close();
  });

  it("numbers ADRs once per Codebase, and rewriting a Decision's ADR keeps its number", async () => {
    const chef = await openDocs();
    const start = async (name: string) => {
      const codebase = { remote: `git@github.com:owner/${name}.git`, path: `/work/${name}` };
      const { value } = await chef.tool("start_session", { ...codebase, topic: "Plan" });
      await settle(chef, value.sessionId, ["Q1", "Q2"]);
      return value.sessionId as string;
    };
    const write = async (sessionId: string, decisionId: string, title: string) => {
      const { value } = await chef.tool("write_adr", { sessionId, decisionId, title, body: "Why." });
      return value.path as string;
    };
    await importNothing(chef, "other");
    const first = await start("thing");
    const second = await start("thing");
    const other = await start("other");

    const paths = [
      await write(first, "Q1", "Keep it"),
      await write(second, "Q1", "Drop it"),
      await write(first, "Q1", "Keep it all"),
      await write(first, "Q2", "Then this"),
      await write(other, "Q1", "Elsewhere"),
    ];

    expect(paths).toEqual([
      adr("0001-keep-it.md"),
      adr("0002-drop-it.md"),
      adr("0001-keep-it.md"),
      adr("0003-then-this.md"),
      adr("0001-elsewhere.md"),
    ]);
    await chef.close();
  });

  it.each([
    ["a Decision that is not settled", { decisionId: "Q2" }, "Q2 is not settled, so it cannot be an ADR yet."],
    [
      "a Context nobody has added",
      { decisionId: "Q1", context: "Billing" },
      "The Codebase has no Context Billing. Add one of its terms first.",
    ],
  ])("refuses an ADR for %s", async (_why, request, message) => {
    const chef = await openDocs();
    const sessionId = await chef.startSession();
    await settle(chef, sessionId, ["Q1"]);
    await chef.tool("record_decision", { sessionId, id: "Q2", title: "Q2", dependsOn: [] });

    const refused = await chef.tool("write_adr", { sessionId, title: "Title", body: "Why.", ...request });

    expect(refused).toEqual({ isError: true, value: { message } });
    expect((await chef.tool("export_docs", { sessionId })).value.files).toEqual([]);
    await chef.close();
  });

  const outside = "contextPath must be a GLOSSARY.md inside the checkout, such as apps/billing/GLOSSARY.md.";

  it.each([
    ["leaves the checkout", "../other/GLOSSARY.md", outside],
    ["is absolute", "/etc/GLOSSARY.md", outside],
    ["is not a glossary file", "src/billing/index.ts", outside],
    [
      "another Context writes",
      "GLOSSARY.md",
      "The Context Ordering already writes GLOSSARY.md: give another contextPath.",
    ],
  ])("refuses a Context whose glossary path %s", async (_why, contextPath, message) => {
    const chef = await openDocs();
    const sessionId = await chef.startSession();
    await chef.tool("add_glossary_term", { sessionId, ...ORDER });

    const refused = await chef.tool("add_glossary_term", {
      sessionId,
      context: "Billing",
      contextPath,
      term: "Invoice",
      definition: "A request for payment.",
    });

    expect(refused).toEqual({ isError: true, value: { message } });
    expect((await chef.tool("export_docs", { sessionId })).value.files).toHaveLength(1);
    await chef.close();
  });

  it("lists on the page the terms and ADRs written in that Session only", async () => {
    const chef = await openDocs();
    const earlier = await chef.startSession();
    await chef.tool("add_glossary_term", { sessionId: earlier, ...ORDER });
    const sessionId = await chef.startSession();
    await settle(chef, sessionId, ["Q1"]);
    await chef.tool("add_glossary_term", {
      sessionId,
      context: "Ordering",
      term: "Refund",
      definition: "Money back.",
    });
    await chef.tool("write_adr", { sessionId, decisionId: "Q1", title: "Refunds are manual", body: "Fraud." });

    const { docs } = await chef.readSession(sessionId);

    expect(docs).toEqual({
      terms: [{ context: "Ordering", term: "Refund", definition: "Money back.", avoid: null }],
      adrs: [
        {
          number: 1,
          title: "Refunds are manual",
          status: null,
          body: "Fraud.",
          path: adr("0001-refunds-are-manual.md"),
        },
      ],
    });
    await chef.close();
  });
});
