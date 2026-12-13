import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join, resolve, sep } from "node:path";

const [checkout, address = "http://localhost:3401"] = process.argv.slice(2);
const token = process.env.CHEF_TOKEN;
if (!checkout || !token) {
  console.error("Usage: CHEF_TOKEN=<chef token> node import-docs.mjs <checkout> [Chef's address]");
  process.exit(1);
}

const FILE_BYTES_MAX = 256 * 1024;
const BYTES_MAX = 768 * 1024;

const stop = (message) => {
  console.error(message);
  process.exit(1);
};

const root = resolve(checkout);
const has = (path) => existsSync(join(root, path));
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
let bytes = 0;

const read = (path) => {
  const real = realpathSync(join(root, path));
  if (!real.startsWith(realpathSync(root) + sep) || !real.endsWith(".md")) {
    stop(`Nothing was Imported: ${path} leads outside the checkout's docs.`);
  }
  const { size } = statSync(real);
  if (size > FILE_BYTES_MAX) stop(`Nothing was Imported: ${path} is larger than 256 KB.`);
  bytes += size;
  if (bytes > BYTES_MAX) stop("Nothing was Imported: the docs are larger than 768 KB together.");
  try {
    return { path, content: decoder.decode(readFileSync(real)) };
  } catch {
    return stop(`Nothing was Imported: ${path} is not UTF-8 text.`);
  }
};

const adrs = has("docs/adr")
  ? readdirSync(join(root, "docs/adr"))
      .filter((name) => /^\d{4}-.+\.md$/.test(name))
      .sort()
      .map((name) => read(`docs/adr/${name}`))
  : [];
const map = has("GLOSSARY-MAP.md") ? read("GLOSSARY-MAP.md") : undefined;
const listed = [...(map?.content ?? "").matchAll(/\]\(\.\/(.*?GLOSSARY\.md)\)/g)].map(([, path]) => path);
const glossaries = map ? [...new Set(listed)] : ["GLOSSARY.md"];
const files = [...adrs, ...(map ? [map] : []), ...glossaries.filter(has).map(read)];

if (files.length === 0) stop('No docs found. In the Session\'s Docs tab, press "This Codebase has no docs".');

const remoteOf = () => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));
  try {
    return execFileSync("git", ["-C", root, "remote", "get-url", "origin"], { encoding: "utf8", env }).trim();
  } catch {
    return root;
  }
};

const response = await fetch(new URL("/import", address), {
  method: "POST",
  headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
  body: JSON.stringify({ remote: remoteOf(), path: root, files }),
});
const answer = await response.json().catch(() => null);
if (!response.ok || !answer?.data) {
  stop(`Chef refused the Import: ${answer?.error?.message ?? `it answered ${response.status}`}`);
}
console.log(`${files.length} files read: ${JSON.stringify(answer.data)}`);
