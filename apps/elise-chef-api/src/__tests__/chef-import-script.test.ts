import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import fixture from "../../../../packages/contracts/fixtures/chef-import/checkout.json";
import { openChef } from "./chef-session";

const SCRIPT = resolve(import.meta.dirname, "../../scripts/import-docs.mjs");
const adr = (name: string) => `docs/adr/${name}`;
const FILES: Record<string, string> = {
  ...fixture.files,
  ...Object.fromEntries(Object.entries(fixture.adrs).map(([name, content]) => [adr(name), content])),
};
const SELECTED = [...fixture.selectedAdrs.map(adr), ...fixture.selectedFiles];

const write = (root: string, path: string, content: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
};

const makeCheckout = () => {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "chef-import-")));
  const root = join(folder, "thing");
  for (const [path, content] of Object.entries(FILES)) write(root, path, content);
  write(folder, "outside.md", "# Secret\n\nNot part of the checkout.\n");
  return { root, outside: join(folder, "outside.md"), remove: () => rmSync(folder, { recursive: true }) };
};

type Checkout = ReturnType<typeof makeCheckout>;

const serve = async (chef: Awaited<ReturnType<typeof openChef>>) => {
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", async () => {
      const body = Buffer.concat(chunks).toString("utf8");
      const answer = await chef.importRequest(request.url ?? "", request.headers.authorization, body);
      response.writeHead(answer.status, { "content-type": "application/json" });
      response.end(await answer.text());
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  const port = typeof address === "object" ? address?.port : undefined;
  return { url: `http://127.0.0.1:${port}`, close: () => server.close() };
};

const runScript = async (root: string, url: string, token: string) => {
  const child = spawn(process.execPath, [SCRIPT, root, url], { env: { ...process.env, CHEF_TOKEN: token } });
  let said = "";
  child.stdout.on("data", (chunk) => (said += chunk));
  child.stderr.on("data", (chunk) => (said += chunk));
  const status = await new Promise((done) => child.on("close", done));
  return { status, said };
};

const importWithScript = async (change: (checkout: Checkout) => void = () => {}) => {
  const chef = await openChef({ waitMs: 50 });
  const checkout = makeCheckout();
  change(checkout);
  const server = await serve(chef);
  const { token } = await chef.makeToken("laptop");
  const ran = await runScript(checkout.root, server.url, token);
  const codebase = { remote: checkout.root, path: checkout.root };
  const { value } = await chef.tool("start_session", { ...codebase, topic: "Docs" });
  const exported = await chef.tool("export_docs", { sessionId: value.sessionId });
  server.close();
  checkout.remove();
  await chef.close();
  return { ...ran, exported };
};

describe("the import script", () => {
  it("sends the files of the shared fixture, which Export gives back unchanged", async () => {
    const { status, exported } = await importWithScript();

    expect(status).toBe(0);
    expect(exported.value.files).toEqual(SELECTED.map((path) => ({ path, content: FILES[path] })));
  });

  it.each([
    [
      "an ADR that is a symlink out of the checkout",
      (checkout: Checkout) => symlinkSync(checkout.outside, join(checkout.root, adr("0009-leak.md"))),
      "0009-leak.md leads outside the checkout",
    ],
    [
      "a file over the size cap",
      (checkout: Checkout) => write(checkout.root, adr("0009-big.md"), `# Big\n\n${"x".repeat(256 * 1024)}\n`),
      "0009-big.md is larger than 256 KB",
    ],
  ])("Imports nothing with %s", async (_why, change, message) => {
    const { status, said, exported } = await importWithScript(change);

    expect(status).toBe(1);
    expect(said).toContain(message);
    expect(exported.value.message).toContain("never Imported");
  });
});
