import { type DocAdr, type DocContext, type DocFile, docFiles, type DocTerm, isGlossaryPath } from "./doc-files";

// -----
// The inverse of doc-files.ts. A file this cannot read whole shows
// up in `lost`: its Export would not give the same file back.
// -----
export type ParsedDocs = {
  adrs: DocAdr[];
  contexts: DocContext[];
  terms: DocTerm[];
  mapNotes: string;
  lost: string[];
};

const MAP_PATH = "GLOSSARY-MAP.md";
const ADR_PATH = /^docs\/adr\/(\d{4})-([^/]+)\.md$/;
const ADR_FILE = /^(?:---\nstatus: (.+)\n---\n\n)?# (.+)\n\n([\s\S]*)\n$/;
const MAP_LINE = /^- \[(.+?)\]\(\.\/(.+?)\)(?:: (.*))?$/gm;
const TERM_BLOCK = /^\*\*(.+?)\*\*:\n([\s\S]+?)(?:\n_Avoid_: (.*))?$/;

const parseAdr = ({ path, content }: DocFile): DocAdr[] => {
  const [, number, slug] = ADR_PATH.exec(path) ?? [];
  const [, status, title, body] = ADR_FILE.exec(content) ?? [];
  if (!number || !title) return [];
  return [{ number: Number(number), slug, title, status: status ?? null, body }];
};

const parseGlossary = (context: DocContext, content: string) => {
  const [first = "", ...blocks] = content.replace(/\n$/, "").split("\n\n");
  const intro = blocks[0] && !blocks[0].startsWith("## ") && !TERM_BLOCK.test(blocks[0]) ? blocks.shift()! : "";
  const terms: DocTerm[] = [];
  let heading = "";
  let pending: string[] = [];
  for (const block of blocks) {
    const [, term, definition, avoid] = TERM_BLOCK.exec(block) ?? [];
    if (!term) {
      pending.push(block);
      continue;
    }
    const at = pending.findLastIndex((other) => other.startsWith("## "));
    if (at >= 0) heading = pending[at].slice(3);
    const preface = pending.slice(at + 1).join("\n\n");
    terms.push({ contextId: context.id, term, definition, avoid: avoid ?? null, heading, preface });
    pending = [];
  }
  return { context: { ...context, title: first.slice(2), intro, notes: pending.join("\n\n") }, terms };
};

const duplicated = (keys: string[]) => new Set(keys).size !== keys.length;

export const parseDocFiles = (files: readonly DocFile[], contextId: () => string): ParsedDocs => {
  const byPath = new Map(files.map((file) => [file.path, file.content]));
  const map = byPath.get(MAP_PATH);
  const [, , list = "", ...under] = map?.replace(/\n$/, "").split("\n\n") ?? [];
  const mapNotes = under.join("\n\n");
  const entries =
    map === undefined
      ? [...byPath.keys()].filter((path) => path === "GLOSSARY.md").map((path) => ({ name: "", path, summary: "" }))
      : [...list.matchAll(MAP_LINE)].map(([, name, path, summary]) => ({ name, path, summary: summary ?? "" }));

  const glossaries = entries.flatMap(({ name, path, summary }) => {
    const content = byPath.get(path);
    if (content === undefined || !isGlossaryPath(path)) return [];
    const empty = { id: contextId(), name, path, summary, title: "", intro: "", notes: "" };
    const { context, terms } = parseGlossary(empty, content);
    return [{ context: { ...context, name: name || context.title }, terms }];
  });

  const adrs = files.filter((file) => ADR_PATH.test(file.path)).flatMap(parseAdr);
  const contexts = glossaries.map((glossary) => glossary.context);
  const terms = glossaries.flatMap((glossary) => glossary.terms);

  const written = new Map(docFiles(adrs, contexts, terms, mapNotes).map((file) => [file.path, file.content]));
  const lost = [
    ...files.filter((file) => written.get(file.path) !== file.content).map((file) => file.path),
    ...[...written.keys()].filter((path) => !byPath.has(path)),
  ];
  if (duplicated(adrs.map((adr) => String(adr.number)))) lost.push("two ADRs with one number");
  if (duplicated(contexts.map((context) => context.name))) lost.push("two Contexts with one name");
  if (duplicated(terms.map((term) => `${term.contextId}\n${term.term}`))) lost.push("a term twice in one glossary");
  return { adrs, contexts, terms, mapNotes, lost };
};
