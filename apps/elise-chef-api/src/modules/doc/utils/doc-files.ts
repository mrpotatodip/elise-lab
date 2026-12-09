// -----
// The ADR, glossary and glossary map formats of the grilling skills
// (.claude/skills/domain-modeling). Import must read what these write.
// -----
export type DocFile = { path: string; content: string };

export type DocContext = {
  id: string;
  name: string;
  path: string;
  title: string;
  intro: string;
  summary: string;
  notes: string;
};

export type DocTerm = {
  contextId: string;
  term: string;
  definition: string;
  avoid: string | null;
  heading: string;
  preface: string;
};

export type DocAdr = { number: number; slug: string; title: string; status: string | null; body: string };

export const adrPath = ({ number, slug }: Pick<DocAdr, "number" | "slug">) =>
  `docs/adr/${String(number).padStart(4, "0")}-${slug}.md`;

export const adrSlug = (title: string) =>
  title
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 60)
    .replace(/^-+|-+$/g, "") || "adr";

// -----
// The agent writes an Export into the checkout, so a path
// must not point outside it.
// -----
export const isGlossaryPath = (path: string) =>
  /(^|\/)GLOSSARY\.md$/.test(path) && path.split("/").every((part) => part !== "" && part !== "." && part !== "..");

const adrFile = (adr: DocAdr): DocFile => {
  const frontmatter = adr.status ? `---\nstatus: ${adr.status}\n---\n\n` : "";
  return { path: adrPath(adr), content: `${frontmatter}# ${adr.title}\n\n${adr.body}\n` };
};

const termBlock = ({ term, definition, avoid }: DocTerm) =>
  [`**${term}**:`, definition, ...(avoid ? [`_Avoid_: ${avoid}`] : [])].join("\n");

const glossaryFile = (context: DocContext, terms: readonly DocTerm[]): DocFile => {
  const headings = Map.groupBy(
    terms.filter((term) => term.contextId === context.id),
    (term) => term.heading,
  );
  const blocks = [
    `# ${context.title}`,
    context.intro,
    ...[...headings].flatMap(([heading, under]) => [
      `## ${heading}`,
      ...under.flatMap((term) => [term.preface, termBlock(term)]),
    ]),
    context.notes,
  ];
  return { path: context.path, content: `${blocks.filter(Boolean).join("\n\n")}\n` };
};

const glossaryMapFile = (contexts: readonly DocContext[], notes: string): DocFile => {
  const lines = contexts.map(({ name, path, summary }) => `- [${name}](./${path})${summary ? `: ${summary}` : ""}`);
  const blocks = ["# Glossary Map", "## Contexts", lines.join("\n"), notes];
  return { path: "GLOSSARY-MAP.md", content: `${blocks.filter(Boolean).join("\n\n")}\n` };
};

export const docFiles = (
  adrs: readonly DocAdr[],
  contexts: readonly DocContext[],
  terms: readonly DocTerm[],
  mapNotes = "",
): DocFile[] => [
  ...adrs.map(adrFile),
  ...(contexts.length > 1 ? [glossaryMapFile(contexts, mapNotes)] : []),
  ...contexts.map((context) => glossaryFile(context, terms)),
];
