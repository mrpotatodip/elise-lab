#!/usr/bin/env node
// The mechanical rules of DESIGN.md "Text and spacing": no text under 14px in the site's own
// styles, no em dash in the copy, and the words rule below. The stageshow pictures redraw the dashboard and are exempt.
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

// The words rule (spec #857): "agent" is only ever "coding agent", the person's own tool. The one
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
const textOf = (line) => [
  ...[...line.matchAll(/\b(?:title|description|alt|aria-label)="([^"]*)"/g)].map((match) => match[1]),
  ...stripBraces(line)
    .replace(/<[^>]*>?/g, "\n")
    .replace(/^[^<]*>/, "\n")
    .split("\n"),
];

const copyOf = (file, source) => {
  const lines = source.split("\n");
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
])
  failures.push(...checkCopy(file, fs.readFileSync(file, "utf8")));

// No link may point at the old setup anchor: the full setup is on /install.
for (const file of ["src/constants/site.ts", "src/pages/index.astro", "src/pages/install.astro"])
  if (fs.readFileSync(file, "utf8").includes("#get-the-runner"))
    failures.push(`${file}: link to #get-the-runner (the full setup is on /install).`);

if (failures.length > 0) {
  console.error(failures.join("\n"));
  process.exit(1);
}
