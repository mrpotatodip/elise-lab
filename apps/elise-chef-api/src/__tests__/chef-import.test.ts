import { CHECKOUT, openChef } from "./chef-session";

const adr = (file: string) => `docs/adr/${file}`;

const lines = (...all: string[]) => `${all.join("\n")}\n`;

const FILES = [
  {
    path: adr("0001-keep-it.md"),
    content: lines("# We keep it", "", "Because.", "", "## Consequences", "", "- It stays."),
  },
  {
    path: adr("0003-events.md"),
    content: lines("---", "status: accepted", "---", "", "# Orders are event-sourced", "", "Refunds need history."),
  },
  {
    path: "GLOSSARY-MAP.md",
    content: lines(
      "# Glossary Map",
      "",
      "## Contexts",
      "",
      "- [Ordering](./GLOSSARY.md): takes orders (orders, refunds)",
      "- [Billing](./src/billing/GLOSSARY.md): sends invoices",
      "",
      "## Relationships",
      "",
      "- [Ordering](./GLOSSARY.md) tells Billing what to invoice.",
    ),
  },
  {
    path: "GLOSSARY.md",
    content: lines(
      "# Ordering Glossary",
      "",
      "The words of ordering.",
      "",
      "## Language",
      "",
      "**Order**:",
      "A request for goods.",
      "_Avoid_: purchase",
      "",
      "## Ambiguities",
      "",
      '- "sale" meant two things.',
      "",
      "**Sale**:",
      "A paid Order.",
      "",
      "## Later",
      "",
      "Nothing yet.",
    ),
  },
  {
    path: "src/billing/GLOSSARY.md",
    content: lines("# Billing", "", "## Money", "", "**Invoice**:", "A request for payment."),
  },
];

type Chef = Awaited<ReturnType<typeof openChef>>;

const importDocs = (chef: Chef, files: { path: string; content: string }[]) =>
  chef.tool("import_docs", { ...CHECKOUT, files });

const exportDocs = async (chef: Chef) => {
  const sessionId = await chef.startSession();
  return (await chef.tool("export_docs", { sessionId })).value.files;
};

describe("Import", () => {
  it("then Export of a Codebase gives back the same files", async () => {
    const chef = await openChef({ waitMs: 50 });

    const imported = await importDocs(chef, FILES);

    expect(imported.value).toEqual({ imported: true, adrs: 2, contexts: 2, terms: 3 });
    expect(await exportDocs(chef)).toEqual(FILES);
    await chef.close();
  });

  it("of the same Codebase a second time changes nothing", async () => {
    const chef = await openChef({ waitMs: 50 });
    await importDocs(chef, FILES);
    const edited = FILES.map((file) => ({ ...file, content: file.content.replace("goods", "services") }));

    const again = await importDocs(chef, edited);

    expect(again.value).toEqual({ imported: false, adrs: 0, contexts: 0, terms: 0 });
    expect(await exportDocs(chef)).toEqual(FILES);
    await chef.close();
  });

  it.each([
    ["export_docs", {}],
    ["add_glossary_term", { context: "Ordering", term: "Order", definition: "A request." }],
    ["write_adr", { decisionId: "Q1", title: "Title", body: "Why." }],
  ])("has to come before %s, which could otherwise overwrite the checkout's files", async (name, request) => {
    const chef = await openChef({ waitMs: 50 });
    const sessionId = await chef.startSession();

    const refused = await chef.tool(name, { sessionId, ...request });

    expect(refused.isError).toBe(true);
    expect(refused.value.message).toContain("never Imported");
    await chef.close();
  });

  it("of nothing is the owner's to confirm, never the agent's", async () => {
    const chef = await openChef({ waitMs: 50 });
    const sessionId = await chef.startSession();

    const refused = await importDocs(chef, []);

    expect(refused.isError).toBe(true);
    expect((await chef.readSession(sessionId)).docs.imported).toBe(false);
    expect((await chef.tool("export_docs", { sessionId })).isError).toBe(true);

    expect((await chef.confirmNoDocs(sessionId)).status).toBe(200);

    expect((await chef.readSession(sessionId)).docs.imported).toBe(true);
    expect((await chef.tool("export_docs", { sessionId })).value.files).toEqual([]);
    await chef.close();
  });

  const glossary = lines("# Shop", "", "## Language", "", "**Order**:", "A request.");

  it.each([
    [
      "an ADR with more frontmatter than a status",
      [{ path: adr("0001-x.md"), content: lines("---", "status: accepted", "date: today", "---", "", "# X", "", "Y") }],
      adr("0001-x.md"),
    ],
    [
      "a glossary the map lists and the Import lacks",
      [
        {
          path: "GLOSSARY-MAP.md",
          content: lines("# Glossary Map", "", "## Contexts", "", "- [A](./GLOSSARY.md)", "- [B](./b/GLOSSARY.md)"),
        },
        { path: "GLOSSARY.md", content: glossary },
      ],
      "GLOSSARY-MAP.md",
    ],
    [
      "a term before the first heading",
      [{ path: "GLOSSARY.md", content: lines("# Shop", "", "Words.", "", "**Order**:", "A request.") }],
      "GLOSSARY.md",
    ],
  ])("refuses %s and stores nothing", async (_why, files, path) => {
    const chef = await openChef({ waitMs: 50 });

    const refused = await importDocs(chef, files);

    expect(refused.isError).toBe(true);
    expect(refused.value.message).toContain(path);
    expect((await importDocs(chef, FILES)).value.imported).toBe(true);
    await chef.close();
  });
});
