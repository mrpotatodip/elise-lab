#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";

const SLOW_SECONDS = 60;
const LARGE_CHARS = 20_000;
const REPEATS = 3;

const root = join(homedir(), ".claude", "projects");
const slug = process.cwd().split("/.claude/worktrees/")[0].replace(/[^a-zA-Z0-9]/g, "-");

const sessions = readdirSync(root)
  .filter((dir) => dir === slug || dir.startsWith(`${slug}--claude-worktrees-`))
  .flatMap((dir) =>
    readdirSync(join(root, dir))
      .filter((file) => file.endsWith(".jsonl"))
      .map((file) => join(root, dir, file)),
  )
  .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);

function pick(args) {
  if (args[0] === "--last") return sessions.slice(0, Number(args[1]) || 10);
  const wanted = args.length ? args : [process.env.CLAUDE_CODE_SESSION_ID ?? basename(sessions[0] ?? "", ".jsonl")];
  return wanted.map((arg) => {
    const found = existsSync(arg) ? arg : sessions.find((path) => basename(path).startsWith(arg));
    if (!found) throw new Error(`no session matches "${arg}" under ${root}/${slug}*`);
    return found;
  });
}

const oneLine = (text, max) => String(text).replace(/\s+/g, " ").trim().slice(0, max);

function userText(entry) {
  const content = entry.message?.content;
  const text = Array.isArray(content) ? content.filter((b) => b.type === "text").map((b) => b.text) : [content ?? ""];
  const joined = text.join(" ").trim();
  const command = joined.match(/<command-name>(.*?)<\/command-name>/);
  if (command) return `${command[1]} ${joined.match(/<command-args>([\s\S]*?)<\/command-args>/)?.[1] ?? ""}`;
  const injected = [
    "<",
    "Base directory for this skill",
    "This session is being continued",
    "Update on pull request",
    "[Request interrupted",
  ];
  return injected.some((start) => joined.startsWith(start)) ? "" : joined;
}

function read(path, where, found) {
  const calls = new Map();
  readFileSync(path, "utf8")
    .split("\n")
    .forEach((raw, index) => {
      if (!raw) return;
      let entry;
      try {
        entry = JSON.parse(raw);
      } catch {
        return;
      }
      const ref = `${where}:${index + 1}`;
      if (entry.timestamp) found.times.push(Date.parse(entry.timestamp));
      if (entry.subtype === "compact_boundary") found.compactions += 1;
      const content = entry.message?.content;
      if (entry.type === "user" && !entry.isMeta && !entry.isCompactSummary && where === "main") {
        const text = userText(entry);
        if (text) found.users.push(`${ref} ${oneLine(text, 200)}`);
      }
      if (!Array.isArray(content)) return;
      for (const block of content) {
        if (block.type === "tool_use") {
          const input = block.input ?? {};
          const head = oneLine(input.command ?? input.file_path ?? input.skill ?? JSON.stringify(input), 120);
          calls.set(block.id, { name: block.name, head, at: Date.parse(entry.timestamp) });
          found.tools += 1;
          const key = `${block.name} ${head} ${JSON.stringify(input)}`;
          found.repeats.set(key, (found.repeats.get(key) ?? 0) + 1);
        }
        if (block.type !== "tool_result") continue;
        const call = calls.get(block.tool_use_id);
        if (!call) continue;
        const output = Array.isArray(block.content)
          ? block.content.map((part) => part.text ?? "").join(" ")
          : String(block.content ?? "");
        const seconds = Math.round((Date.parse(entry.timestamp) - call.at) / 1000);
        const line = `${ref} ${call.name}: ${call.head}`;
        if (block.is_error) {
          const denied = /doesn't want to proceed|denied|hook (blocked|error)/i.test(output.slice(0, 400));
          (denied ? found.denied : found.errors).push(`${line} => ${oneLine(output, 160)}`);
        }
        if (seconds >= SLOW_SECONDS) found.slow.push({ rank: seconds, text: `${seconds}s ${line}` });
        if (output.length >= LARGE_CHARS || output.startsWith("<persisted-output>")) {
          found.large.push({ rank: output.length, text: `${output.length} chars ${line}` });
        }
      }
    });
}

function section(title, rows, cap) {
  if (!rows.length) return;
  console.log(`\n### ${title} (${rows.length})`);
  for (const row of rows.slice(0, cap)) console.log(row);
  if (rows.length > cap) console.log(`+${rows.length - cap} more`);
}

const picked = pick(process.argv.slice(2));
const cap = Math.max(3, Math.floor(30 / picked.length));
const ranked = (rows) => rows.sort((a, b) => b.rank - a.rank).map((row) => row.text);

for (const path of picked) {
  const found = { times: [], users: [], errors: [], denied: [], slow: [], large: [], repeats: new Map() };
  Object.assign(found, { tools: 0, compactions: 0 });
  read(path, "main", found);
  const agents = join(path.replace(/\.jsonl$/, ""), "subagents");
  const children = existsSync(agents) ? readdirSync(agents).filter((file) => file.endsWith(".jsonl")) : [];
  for (const file of children) read(join(agents, file), basename(file, ".jsonl"), found);

  const minutes = Math.round((Math.max(...found.times) - Math.min(...found.times)) / 60_000);
  const day = new Date(Math.min(...found.times)).toISOString().slice(0, 10);
  console.log(`\n## ${basename(path, ".jsonl")} ${day}`);
  console.log(
    `${minutes} min wall, ${found.tools} tool calls, ${children.length} subagents, ${found.compactions} compactions`,
  );
  console.log(path);
  section("User messages", found.users, cap * 2);
  section("Denied or blocked", found.denied, cap);
  section("Failed calls", found.errors, cap);
  section(`Calls of ${SLOW_SECONDS}s or more`, ranked(found.slow), cap);
  section("Large or truncated outputs", ranked(found.large), cap);
  const repeated = [...found.repeats]
    .filter(([, count]) => count >= REPEATS)
    .sort((a, b) => b[1] - a[1])
    .map(([key, count]) => `${count}x ${oneLine(key.slice(0, key.indexOf(" {")), 140)}`);
  section("Repeated identical calls", repeated, cap);
}
