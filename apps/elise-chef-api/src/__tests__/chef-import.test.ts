import importFixture from "../../../../packages/contracts/fixtures/chef-helper/import.json";
import { CHECKOUT, HELPER_ID, openChef } from "./chef-session";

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

const importDocs = (chef: Chef, files: { path: string; content: string }[]) => chef.importDocs(files);

const handSessionWithHelper = async (chef: Chef) => {
  const helper = await chef.connectHelper();
  return { ...helper, sessionId: await chef.startSession() };
};

const pressImport = (chef: Chef, sessionId: string) => chef.postPage(`/sessions/${sessionId}/docs/import`);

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

  it("is no agent tool, so an agent cannot mark a Codebase Imported with part of its files", async () => {
    const chef = await openChef({ waitMs: 50 });

    const tools = await chef.listTools();

    expect(tools).toContain("export_docs");
    expect(tools).not.toContain("import_docs");
    await chef.close();
  });

  it("of nothing is the owner's to confirm", async () => {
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

  it("from the page asks the helper for the files and takes what it reads", async () => {
    const chef = await openChef({ waitMs: 50 });
    const { sessionId, report } = await handSessionWithHelper(chef);

    const pressed = pressImport(chef, sessionId);
    await expect.poll(() => chef.imports.length).toBe(1);
    expect(chef.imports[0]).toEqual({ ...importFixture, sessionId, path: CHECKOUT.path });
    await report({ type: "import_files", sessionId, files: FILES });

    expect((await pressed).status).toBe(200);
    expect((await chef.tool("export_docs", { sessionId })).value.files).toEqual(FILES);
    await chef.close();
  });

  it.each([
    [
      "the helper cannot read them",
      { type: "import_failed", message: `${adr("0001-x.md")} leads outside the checkout` },
      "leads outside the checkout",
    ],
    ["the checkout has no docs", { type: "import_files", files: [] }, "no docs to read"],
  ])("from the page says why when %s, and Imports nothing", async (_why, reply, message) => {
    const chef = await openChef({ waitMs: 50 });
    const { sessionId, report } = await handSessionWithHelper(chef);

    const pressed = pressImport(chef, sessionId);
    await expect.poll(() => chef.imports.length).toBe(1);
    await report({ ...reply, sessionId });

    const response = await pressed;
    expect(response.status).toBe(400);
    expect(await response.text()).toContain(message);
    expect((await chef.readSession(sessionId)).docs.imported).toBe(false);
    await chef.close();
  });

  it("from the page is refused with no helper connected, and nothing waits for one", async () => {
    const chef = await openChef({ waitMs: 50 });
    await chef.connectHelper();
    const sessionId = await chef.startSession();
    chef.online.clear();

    const response = await chef.postPage(`/sessions/${sessionId}/docs/import`);

    expect(response.status).toBe(409);
    expect(await response.text()).toContain("No agent is connected");
    chef.online.add(HELPER_ID);
    expect(chef.imports).toEqual([]);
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
