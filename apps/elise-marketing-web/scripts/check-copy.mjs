#!/usr/bin/env node
// The mechanical rules of DESIGN.md "Text and spacing": no text under 14px in the site's own
// styles, no em dash in the copy, the words rule below, and the four home page rules at the end
// (one tagline, a word budget, no internal words, no audit skill link). The stageshow pictures redraw the dashboard and are exempt.
import fs from "node:fs";

const MIN_PX = 14;
const toPx = (value, unit) => (unit === "px" ? Number(value) : Number(value) * 16);
const failures = [];

const css = fs.readFileSync("src/styles/global.css", "utf8").split("\n");
css.forEach((line, index) => {
  for (const [, value, unit] of line.matchAll(/font-size:\s*([\d.]+)(px|rem|em)\b/g)) {
    if (toPx(value, unit) < MIN_PX)
      failures.push(
        `src/styles/global.css:${index + 1}: font-size ${value}${unit} is under ${MIN_PX}px (DESIGN.md: secondary text is 14px at the smallest).`,
      );
  }
});

// The words rule: "agent" is only ever "coding agent", the person's own tool. The one
// inside a Scan is "the audit" or "the scan". No model vendor and no Coding agent product is named.
const BARE_AGENT = /(?<!coding )\bagents?\b/i;
const VENDORS =
  /\b(anthropic|claude|openai|chatgpt|gpt-?\d*|gemini|codex|cursor|copilot|windsurf|aider|devin|cline|mistral|llama|grok|deepseek)\b/i;

// The install commands are the ones the dashboard's Getting started guide shows.
const GUIDE = fs.readFileSync("../elise-frontend-web/src/modules/getting-started/constants/index.ts", "utf8");
const guideCommand = (name) => GUIDE.match(new RegExp(`${name}\\s*=\\s*"([^"]+)"`))?.[1];
const GUIDE_INSTALL = [
  guideCommand("GETTING_STARTED_INSTALL_COMMAND"),
  guideCommand("GETTING_STARTED_WINDOWS_INSTALL_COMMAND"),
];
if (GUIDE_INSTALL.some((command) => !command))
  failures.push(
    "src/constants/site.ts:1: cannot read the install commands from the dashboard's Getting started guide.",
  );

// The pieces of one line that people read: string literals in a TypeScript file; text and the
// title, description, alt and aria-label values in an Astro file. Code, comments and the
// stageshow pictures are not copy.
const stringsOf = (line) => {
  const code = line.trim().startsWith("//") ? "" : line.replace(/\s\/\/.*$/, "");
  return [...code.matchAll(/"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|`((?:[^`\\]|\\.)*)`/g)].map(
    (match) => match[1] ?? match[2] ?? match[3],
  );
};
const stripBraces = (line) => {
  let depth = 0;
  let out = "";
  for (const char of line) {
    if (char === "{") depth += 1;
    else if (char === "}") depth = Math.max(0, depth - 1);
    else if (depth === 0) out += char;
  }
  return out;
};
const tagTextOf = (line) =>
  stripBraces(line)
    .replace(/<[^>]*>?/g, "\n")
    .replace(/^[^<]*>/, "\n")
    .split("\n");
const textOf = (line) => [
  ...[...line.matchAll(/\b(?:title|description|alt|aria-label)="([^"]*)"/g)].map((match) => match[1]),
  ...tagTextOf(line),
];

const copyOf = (file, source) => {
  const lines = source.split("\n");
  if (file.endsWith(".md")) return lines.map((line) => [line, [line]]);
  if (!file.endsWith(".astro")) return lines.map((line) => [line, stringsOf(line)]);
  let fences = 0;
  return lines.map((line) => {
    if (line.trim() === "---") {
      fences += 1;
      return [line, []];
    }
    return [line, fences === 1 ? [] : textOf(line)];
  });
};

const checkCopy = (file, source) => {
  const found = [];
  copyOf(file, source).forEach(([line, parts], index) => {
    const at = `${file}:${index + 1}`;
    if (line.includes("—")) found.push(`${at}: em dash in the copy (DESIGN.md: copy follows the unslop skill).`);
    for (const part of parts) {
      if (BARE_AGENT.test(part))
        found.push(
          `${at}: bare "agent" in "${part.slice(0, 60)}" (words rule: say "your coding agent", or "the audit" for the one inside a Scan).`,
        );
      const vendor = part.match(VENDORS);
      if (vendor)
        found.push(
          `${at}: "${vendor[0]}" names a model vendor or a coding agent product (words rule: the site names none).`,
        );
      if (/install\.(sh|ps1)\b/.test(part) && !GUIDE_INSTALL.some((command) => part.includes(command)))
        found.push(
          `${at}: install command differs from the dashboard's Getting started guide: "${part.slice(0, 60)}".`,
        );
    }
  });
  return found;
};

for (const file of [
  "src/constants/site.ts",
  "src/pages/index.astro",
  "src/pages/faq.astro",
  "src/pages/install.astro",
  "src/pages/open-source.astro",
  ...fs.readdirSync("src/pages/docs").map((name) => `src/pages/docs/${name}`),
])
  failures.push(...checkCopy(file, fs.readFileSync(file, "utf8")));

// No link may point at the old setup anchor: the full setup is on /install.
for (const file of ["src/constants/site.ts", "src/pages/index.astro", "src/pages/install.astro"])
  if (fs.readFileSync(file, "utf8").includes("#get-the-runner"))
    failures.push(`${file}: link to #get-the-runner (the full setup is on /install).`);

// The home page rules. The copy is read from the evaluated constants the
// page imports, so computed values (the tagline in a template, the prices) are checked as people see them.
const site = await import("../src/constants/site.ts");
const SITE_FILE = "src/constants/site.ts";
const HOME_FILE = "src/pages/index.astro";
const siteSource = fs.readFileSync(SITE_FILE, "utf8");
const homeSource = fs.readFileSync(HOME_FILE, "utf8");
const lineAt = (source, needle, from = 0) => {
  const offset = needle ? source.indexOf(needle, from) : -1;
  return offset < 0 ? 0 : source.slice(0, offset).split("\n").length;
};
const firstSentence = (text) => text.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? text;

// The names the home page imports from the constants file.
const homeImports = (homeSource.match(/import\s*\{([^}]*)\}\s*from\s*"\.\.\/constants\/site"/)?.[1] ?? "")
  .split(",")
  .map((name) => name.trim())
  .filter(Boolean);
// Not copy people read on the page: the pictures' screen reader labels (checked on their own below),
// the install command and the site's URLs.
const NOT_HOME_COPY = new Set(["PICTURE_LABELS", "RUNNER", "SITE", "WHERE_CODE_GOES_HREF"]);

// Every string under a value, with the constant it came from. Links are not copy.
const stringsUnder = (root, value, out = []) => {
  if (typeof value === "string") out.push({ root, text: value });
  else if (Array.isArray(value)) for (const item of value) stringsUnder(root, item, out);
  else if (value && typeof value === "object")
    for (const [key, item] of Object.entries(value)) if (key !== "href") stringsUnder(root, item, out);
  return out;
};
const homeConstantCopy = homeImports
  .filter((name) => !NOT_HOME_COPY.has(name))
  .flatMap((name) => stringsUnder(name, site[name]));

// The literal text in index.astro (not its scripts or styles), and the screen reader labels it uses.
const homeLiteralCopy = [];
{
  let fences = 0;
  let hidden = false;
  homeSource.split("\n").forEach((line, index) => {
    if (line.trim() === "---") fences += 1;
    if (/<(script|style)\b/.test(line)) hidden = true;
    if (fences >= 2 && !hidden)
      for (const text of tagTextOf(line))
        if (text.trim()) homeLiteralCopy.push({ root: HOME_FILE, text: text.trim(), line: index + 1 });
    if (/<\/(script|style)>/.test(line)) hidden = false;
  });
}
const pictureLabels = [...homeSource.matchAll(/PICTURE_LABELS\.(\w+)/g)].map((match) => ({
  root: "PICTURE_LABELS",
  text: site.PICTURE_LABELS[match[1]] ?? "",
}));
const locate = (item) => {
  if (item.line) return `${HOME_FILE}:${item.line}`;
  const exportLine = lineAt(siteSource, `export const ${item.root}`);
  return `${SITE_FILE}:${lineAt(siteSource, item.text.slice(0, 30), exportLine) || exportLine || 1}`;
};

// One tagline: the page title, the first sentence of the meta description, the link preview's
// alt text and the home page's h1 carry the same headline.
{
  const tagline = site.TAGLINE;
  const siteLine = (key) => lineAt(siteSource, `  ${key}:`, lineAt(siteSource, "export const SITE"));
  if (!site.SITE.title.startsWith(tagline))
    failures.push(`${SITE_FILE}:${siteLine("title")}: tagline rule: the page title does not start with "${tagline}".`);
  if (firstSentence(site.SITE.description) !== tagline)
    failures.push(
      `${SITE_FILE}:${siteLine("description")}: tagline rule: the first sentence of the meta description is not "${tagline}".`,
    );
  if (firstSentence(site.SITE.ogImageAlt) !== tagline)
    failures.push(
      `${SITE_FILE}:${siteLine("ogImageAlt")}: tagline rule: the link preview's alt text does not start with "${tagline}".`,
    );
  // The h1 is {HERO.title}, or the same title split so its last words can take the serif:
  // {heroLead}<em>{HERO.titleEmphasis}</em>, where heroLead is the title before the emphasis.
  const h1s = [...homeSource.matchAll(/<h1\b[^>]*>(.*?)<\/h1>/g)];
  const h1Body = h1s[0]?.[1].trim();
  const splitH1 = "{heroLead}<em>{HERO.titleEmphasis}</em>";
  const leadDefined = homeSource.includes("const heroLead = HERO.title.slice(0, -HERO.titleEmphasis.length);");
  if (h1s.length !== 1 || !(h1Body === "{HERO.title}" || (h1Body === splitH1 && leadDefined)))
    failures.push(
      `${HOME_FILE}:${lineAt(homeSource, "<h1") || 1}: tagline rule: the home page has one h1 and it is {HERO.title} (or ${splitH1}).`,
    );
  if (site.HERO.titleEmphasis !== undefined && !tagline.endsWith(` ${site.HERO.titleEmphasis}`))
    failures.push(
      `${SITE_FILE}:${lineAt(siteSource, "titleEmphasis")}: tagline rule: HERO.titleEmphasis is not the last words of "${tagline}".`,
    );
  if (site.HERO.title !== tagline)
    failures.push(
      `${SITE_FILE}:${lineAt(siteSource, "export const HERO")}: tagline rule: HERO.title is not the tagline "${tagline}".`,
    );
}

// The home page's copy is 600 words or fewer. Commands (`backtick` spans and the install
// command), picture contents and screen reader labels do not count. The nav and footer are shared
// on every page and not counted.
const HOME_WORD_BUDGET = 600;
{
  const words = [...homeConstantCopy, ...homeLiteralCopy].reduce(
    (total, { text }) =>
      total +
      text
        .replace(/`[^`]*`/g, " ")
        .split(/\s+/)
        .filter((word) => /[\p{L}\p{N}]/u.test(word)).length,
    0,
  );
  if (words > HOME_WORD_BUDGET)
    failures.push(
      `${HOME_FILE}:1: word budget rule: the home page copy is ${words} words, over the ${HOME_WORD_BUDGET} the budget allows.`,
    );
}

// No internal word on the home page. /install and /faq may use them.
const INTERNAL_WORDS = /\b(pool|cap|recon|hunt|coverage|proven|runner)\b/i;
for (const item of [...homeConstantCopy, ...homeLiteralCopy, ...pictureLabels]) {
  const word = item.text.replace(/`[^`]*`/g, " ").match(INTERNAL_WORDS);
  if (word)
    failures.push(
      `${locate(item)}: internal word rule: "${word[0]}" in "${item.text.slice(0, 60)}" is on the home page (only /install and /faq may use it).`,
    );
}

// No link to the audit skill's repository from the home page or its copy. /open-source may link it.
{
  const SKILL_REPO = /cloudflare\/security-audit-skill/i;
  for (const name of new Set([...homeImports, "NAV", "FOOTER"]))
    if (SKILL_REPO.test(JSON.stringify(site[name] ?? "")))
      failures.push(
        `${SITE_FILE}:${lineAt(siteSource, `export const ${name}`) || 1}: audit skill link rule: ${name} links the audit skill's repository (only /open-source may).`,
      );
  if (SKILL_REPO.test(homeSource) || homeSource.includes("CLOUDFLARE_SKILL_URL"))
    failures.push(
      `${HOME_FILE}:${lineAt(homeSource, "CLOUDFLARE_SKILL_URL") || lineAt(homeSource, "security-audit-skill") || 1}: audit skill link rule: the home page links the audit skill's repository (only /open-source may).`,
    );
}

if (failures.length > 0) {
  console.error(failures.join("\n"));
  process.exit(1);
}
