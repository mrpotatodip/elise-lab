// Usage: node publish.mjs <data.json> <out.html>
// Checks the graph data, puts it into viewer.html and writes <out.html>. Needs only Node.
import fs from "node:fs";
import path from "node:path";

const LIMITS = { cards: 12, edges: 20, steps: 40, columns: 5 }; // keep in step with SKILL.md "When to split"
const [dataFile, outFile] = process.argv.slice(2);
if (!dataFile || !outFile) { console.error("usage: node publish.mjs <data.json> <out.html>"); process.exit(2); }

const g = JSON.parse(fs.readFileSync(dataFile, "utf8"));
const bad = [];
const ids = new Set();
for (const n of g.nodes ?? []) {
  if (ids.has(n.id)) bad.push(`duplicate card id: ${n.id}`);
  ids.add(n.id);
  if (!n.source) bad.push(`card without source: ${n.id}`);
}
const touched = new Set();
for (const e of g.edges ?? []) {
  if (!ids.has(e.from) || !ids.has(e.to)) bad.push(`edge ${e.id} points at a missing card: ${e.from} -> ${e.to}`);
  touched.add(e.from); touched.add(e.to);
}
for (const n of g.nodes ?? []) if (!touched.has(n.id)) bad.push(`orphan card: ${n.id}`);
const seen = new Set();
for (const n of g.nodes ?? []) for (const s of n.steps ?? []) {
  if (seen.has(s.n)) bad.push(`step number ${s.n} has two owners`);
  seen.add(s.n);
}
const m = {
  cards: (g.nodes ?? []).length, edges: (g.edges ?? []).length, steps: seen.size,
  columns: new Set((g.nodes ?? []).map((n) => n.kind)).size,
};
for (const k of Object.keys(LIMITS)) if (m[k] > LIMITS[k]) bad.push(`${k} ${m[k]} is over the limit of ${LIMITS[k]}: split the graph`);
if (bad.length) { console.error(bad.join("\n")); process.exit(1); }

const viewer = fs.readFileSync(new URL("./viewer.html", import.meta.url), "utf8");
const json = JSON.stringify(g).replace(/</g, "\\u003c"); // keeps "</script>" out of the page
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, viewer.replace("/*GRAPH_DATA*/null", () => json));
console.log(JSON.stringify({ file: outFile, ...m }));
