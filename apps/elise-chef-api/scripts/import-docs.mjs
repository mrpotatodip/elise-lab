// Import a checkout's ADR files, glossary map and glossaries into Chef.
//   CHEF_TOKEN=<chef token> node apps/elise-chef-api/scripts/import-docs.mjs <checkout> [Chef's address]
// The files are read here, so their content reaches Chef byte for byte.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const [checkout, address = "http://localhost:3401"] = process.argv.slice(2);
const token = process.env.CHEF_TOKEN;
if (!checkout || !token) {
  console.error("Usage: CHEF_TOKEN=<chef token> node import-docs.mjs <checkout> [Chef's address]");
  process.exit(1);
}

const root = resolve(checkout);
const has = (path) => existsSync(join(root, path));
const read = (path) => ({ path, content: readFileSync(join(root, path), "utf8") });

const adrs = has("docs/adr")
  ? readdirSync(join(root, "docs/adr"))
      .filter((name) => /^\d{4}-.+\.md$/.test(name))
      .sort()
      .map((name) => `docs/adr/${name}`)
  : [];
const map = has("GLOSSARY-MAP.md") ? read("GLOSSARY-MAP.md").content : undefined;
const listed = [...(map ?? "").matchAll(/\]\(\.\/(.*?GLOSSARY\.md)\)/g)].map(([, path]) => path);
const glossaries = map === undefined ? ["GLOSSARY.md"] : [...new Set(listed)];
const paths = [...adrs, ...(map === undefined ? [] : ["GLOSSARY-MAP.md"]), ...glossaries.filter(has)];

const remoteOf = () => {
  try {
    return execFileSync("git", ["-C", root, "remote", "get-url", "origin"], { encoding: "utf8" }).trim();
  } catch {
    return root;
  }
};

const response = await fetch(new URL("/mcp", address), {
  method: "POST",
  headers: {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    authorization: `Bearer ${token}`,
  },
  body: JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "import_docs", arguments: { remote: remoteOf(), path: root, files: paths.map(read) } },
  }),
});
if (!response.ok) {
  console.error(`Chef answered ${response.status}`);
  process.exit(1);
}
const { result } = await response.json();
console.log(`${paths.length} files read: ${result.content[0].text}`);
process.exit(result.isError ? 1 : 0);
