#!/usr/bin/env node
"use strict";

/**
 * Elise's own script, not part of the upstream skill. The app that runs a Scan on a person's computer runs it for each
 * hunter group; the agent never does.
 * Usage: node pick-more-blocks.cjs <hunt-pack.md> <more-blocks.md>
 * Reads the Hunt pack of a hunter group (a `## <path>` heading, then the file's text) and writes the More to check
 * blocks of ATTACK-CLASSES.md, and the "More attack classes" blocks of the companion files, that the words of the code
 * select (upstream's `companionSection` rules and limits, from attack-classes.cjs). Writes nothing when none is selected.
 */

const fs = require("node:fs");
const { COMPANION_LIMITS, MORE_FILE, codeWords, companionParts, companionScores, moreChecks } = require("./attack-classes.cjs");

/** The files of a Hunt pack: [{ path, text }]. */
function packFiles(pack) {
  const files = [];
  for (const line of pack.split("\n")) {
    const heading = /^## (.+?)( \(path only\))?$/.exec(line);
    if (heading) files.push({ path: heading[1], text: "" });
    else if (files.length) files[files.length - 1].text += `${line}\n`;
  }
  return files;
}

/** The More blocks the code of `files` selects: [{ file, name, text }], highest score first, within moreBytes. */
function pickMoreBlocks(files, dir = __dirname) {
  const words = codeWords(files);
  const known = [...words.keys()];
  const uses = new Map();
  const count = (w) => {
    if (!uses.has(w)) uses.set(w, Math.min(known.reduce((n, k) => n + (k.startsWith(w) ? words.get(k) : 0), 0), COMPANION_LIMITS.perWord));
    return uses.get(w);
  };
  const used = (blocks, file) =>
    blocks
      .map((b, order) => ({ ...b, file, order, used: b.words.filter((w) => count(w) > 0).length, score: b.words.reduce((n, w) => n + count(w), 0) }))
      .filter((b) => b.used >= COMPANION_LIMITS.moreWords)
      .sort((a, b) => b.score - a.score || a.order - b.order)
      .slice(0, COMPANION_LIMITS.more);
  const parts = companionParts(dir);
  const scored = companionScores(files, dir).filter((s) => s.score >= COMPANION_LIMITS.threshold).slice(0, COMPANION_LIMITS.files);
  const pool = [...scored.flatMap((s) => used(parts.get(s.file).more, s.file)), ...used(moreChecks(dir), MORE_FILE)]
    .map((b, i) => ({ b, i }))
    .sort((x, y) => y.b.score - x.b.score || x.i - y.i);
  while (pool.reduce((n, x) => n + Buffer.byteLength(x.b.text) + 1, 0) > COMPANION_LIMITS.moreBytes) pool.pop();
  return pool.map((x) => x.b);
}

function render(blocks) {
  const files = [...new Set(blocks.map((b) => b.file))];
  const out = [
    "More to check, chosen from the words of the code in your pack. They are hints for what to look for in the code that fits them, not units: name no coverage unit after one.",
    "",
  ];
  for (const file of files) {
    out.push(`From ${file}:`, "", ...blocks.filter((b) => b.file === file).flatMap((b) => [b.text, ""]));
  }
  return out.join("\n").trim();
}

if (require.main === module) {
  const [packFile, moreFile] = process.argv.slice(2);
  if (!packFile || !moreFile) {
    console.error("Usage: node pick-more-blocks.cjs <hunt-pack.md> <more-blocks.md>");
    process.exit(2);
  }
  const blocks = pickMoreBlocks(packFiles(fs.readFileSync(packFile, "utf8")));
  if (blocks.length) fs.writeFileSync(moreFile, `${render(blocks)}\n`);
}

module.exports = { packFiles, pickMoreBlocks };
