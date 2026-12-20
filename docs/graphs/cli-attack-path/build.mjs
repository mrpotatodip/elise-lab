// Builds the "Attack path in the elise CLI" proposal graph; run: node build.mjs <outDir>
// A proposal: cards marked `new` or `changed` do not exist yet. It builds on
// `elise finding <fingerprint>` from spec #1048 (ticket #1056).
import fs from "node:fs";
import path from "node:path";

const E = "apps/elise-engine-api/src/modules/";
const R = "apps/elise-runner-cli/";
const W = "apps/elise-frontend-web/src/modules/scan/";
const out = process.argv[2];

const edge = (from, to, label, style) => ({
  id: `${from}--${to}`,
  from,
  to,
  ...(label && { label }),
  ...(style && { style }),
});

const graph = {
  title: "Attack path in the elise CLI (proposal)",
  summary:
    "How `elise finding <fingerprint>` could print a Finding's Attack path as the same numbered column the dashboard draws. The Engine already sends `attackPath` and `plain` on GET /findings; the CLI drops them today. Cards marked new or changed are the work.",
  nodes: [
    {
      id: "cli-finding",
      kind: "page",
      label: "elise finding",
      status: "new",
      summary: "The command that prints one Finding in full, Attack path included.",
      source: "issue #1056 (spec #1048), prefix rule from apps/elise-runner-cli/cli/src/triage.rs:32",
      badges: ["Runner CLI"],
      steps: [
        { n: 1, text: "A person or an agent runs `elise finding <fingerprint>`, with `--repo` when needed." },
        { n: 2, text: "The CLI checks the fingerprint: the full value or a prefix of 8 or more characters." },
        { n: 3, text: "A shorter prefix stops the command with exit 2 and a usage error.", error: true },
        {
          n: 11,
          text: "The CLI keeps the Findings whose fingerprint starts with the prefix.",
          source: `${R}cli/src/triage.rs:73`,
        },
        { n: 12, text: "No match stops the command with its own exit code: no such Finding.", error: true },
        {
          n: 13,
          text: "Matches in several repos stop the command with exit 2 and a list; the person adds `--repo`.",
          error: true,
          source: `${R}cli/src/triage.rs:88`,
        },
      ],
      details:
        "Spec #1048 already plans this command for agents. The Attack path is one more part of its output, so no new command is needed.\n\n`elise findings` (the list) does **not** print paths: 51 Findings with paths would flood a terminal and an agent's context.",
    },
    {
      id: "cli-results",
      kind: "service",
      label: "Findings client",
      status: "changed",
      summary: "The CLI's reader for GET /findings; it learns to keep `attackPath` and `plain`.",
      source: `${R}core/src/cli_results.rs:89`,
      steps: [
        {
          n: 4,
          text: "The client reads the Findings of the default branches from GET /findings, page by page.",
          source: `${R}core/src/cli_results.rs:197`,
        },
        { n: 10, text: "The client reads `attackPath` and `plain` into two new `FindingRow` fields." },
      ],
      details:
        "Today `FindingRow` has no `attack_path` or `plain` field, so serde drops both.\n\nNew fields, both `Option`:\n\n- `attack_path: Option<Vec<AttackPathStep>>` with `kind`, `label`, `file`, `line`, `fix`\n- `plain: Option<FindingPlain>` (only `what_happens` and `fix` are needed here)\n\nRows parsed from an old `findings.json` file get `None`.",
    },
    {
      id: "findings-route",
      kind: "endpoint",
      label: "List Findings",
      status: "unchanged",
      method: "GET",
      path: "/findings",
      summary: "The Engine route that lists Findings; it already returns each one's Attack path.",
      source: `${E}findings/api/findings.ts:16`,
      steps: [
        { n: 5, text: "The route checks the Runner token and the `x-account-id` header." },
        { n: 6, text: "A bad token gets 401; the CLI prints its access error and the next step.", error: true },
        {
          n: 9,
          text: "The route returns the page in `{ data, error }`, each Finding with `attackPath` and `plain`.",
        },
      ],
      details:
        "Query: `repo`, `scanId`, `severity`, `status`, `triage`, `limit` (max 100), `cursor`. No Engine change is needed.",
    },
    {
      id: "list-query",
      kind: "service",
      label: "Findings query",
      status: "unchanged",
      summary: "Selects the tenant's Finding rows and opens their sealed fields.",
      source: `${E}findings/queries/findings-queries.ts:54`,
      steps: [
        { n: 7, text: "The query selects the Finding rows of the Account." },
        {
          n: 8,
          text: "The query opens the sealed Attack path; a missing or unreadable path becomes no path.",
          source: `${E}sealed-data/utils/unsealer.ts:72`,
        },
      ],
      details:
        "A Finding has no path when the Scan recorded none: older Scans, or a trace with an incomplete step (`scan-records/utils/full-finding-row.ts:16` keeps a path only when every step has kind, label, file and line).",
    },
    {
      id: "findings-table",
      kind: "data",
      label: "scan_findings table",
      status: "unchanged",
      summary: "Holds each Finding, with its Attack path sealed in `attack_path_json`.",
      source: "packages/db-elise/src/schema/scans.ts:313",
    },
    {
      id: "path-builder",
      kind: "service",
      label: "Path cards (Rust)",
      status: "new",
      summary: "Turns the raw path into numbered cards by the dashboard's rules.",
      source: `proposed ${R}core/src/attack_path.rs, rules from ${W}utils/scan-attack-path-graph.ts:38`,
      steps: [
        { n: 17, text: "The builder returns no cards when the path is missing or empty." },
        { n: 18, text: 'A `needs_validation` Finding ends in "Not proven yet" and gets no fix card.' },
        { n: 19, text: 'The builder adds a "Fix goes here" card after the first step with `fix: true`.' },
        { n: 20, text: 'The last card is the harm: `plain.what_happens`, else "The harm happens here".' },
        { n: 21, text: "The builder numbers every card but the last and marks the cards after the fix as Stopped." },
      ],
      details:
        "A port of `attackPathGraph()` from the dashboard. One rule set in two languages can drift, so keep a shared fixture: a few `attackPath` inputs and the expected card text, read by both the vitest test and a Rust test (list the file in `externalReads`).",
    },
    {
      id: "text-printer",
      kind: "component",
      label: "Path printer",
      status: "new",
      summary: 'Prints the cards on a timeline rail under a "How it happens" heading.',
      source: `proposed, beside ${R}cli/src/results.rs:152`,
      steps: [
        { n: 14, text: "The printer prints the Finding head: severity, title, place and decision." },
        { n: 15, text: "The printer asks the builder for the cards." },
        {
          n: 22,
          text: "The printer puts each card on a rail: a mark and the label, then its kind and `file:line` below.",
        },
        {
          n: 23,
          text: "The fix card gets `◆` and `changed`; cards after it get `○`, `Stopped` and a dotted rail.",
        },
        { n: 24, text: 'Without cards, the printer prints "No Attack path for this Finding" and goes on.' },
      ],
      details:
        "Example:\n\n```\nHow it happens\n\n  ●  Request body reaches /api/upload\n  │  where it starts · src/routes/upload.ts:14\n  │\n  ◆  Fix goes here                    changed\n  │  check the file name · src/lib/files.ts:31\n  ┊\n  ○  Name passed to fs.writeFile      Stopped\n  ┊  where the harm happens · src/lib/files.ts:40\n  ┊\n  ✖  What goes wrong\n     An attacker writes any file on the server\n\n  ● step  ◆ fix  ○ stopped by the fix\n```\n\nMarks: `●` step, `◆` fix, `○` stopped, `✖` harm, `?` not proven yet. The rail is solid up to the fix and dotted after it. On a terminal the fix is green and the harm red; when stdout is not a terminal (`stdout_is_terminal`, results.rs:506) or `NO_COLOR` is set, the printer uses plain ASCII (`*`, `+`, `o`, `x`, `|`, `:`) with no color, so a pipe or a CI log stays readable.",
    },
    {
      id: "json-printer",
      kind: "component",
      label: "JSON output",
      status: "new",
      summary: "With `--json`, prints the Finding with its raw `attackPath` and `plain`.",
      source: `proposed, beside ${R}cli/src/results.rs:53`,
      steps: [
        { n: 16, text: "With `--json`, the CLI prints the Finding with `attackPath` as the Engine sent it." },
        {
          n: 25,
          text: "`elise findings --json` stays byte for byte; the path shows only in `elise finding --json`.",
        },
      ],
      details:
        "ADR 0017: today's `--json` output stays as it is. An agent reads the raw steps; `fix: true` already marks where the fix goes, so no card list is added to JSON.",
    },
    {
      id: "dashboard-path",
      kind: "page",
      label: "Dashboard path",
      status: "unchanged",
      summary: "The dashboard's Attack path column and full-screen graph, the picture the CLI copies.",
      source: `${W}components/scan-attack-path.tsx:24`,
    },
    {
      id: "path-words",
      kind: "data",
      label: "Attack path words",
      status: "unchanged",
      summary: "The card words both apps print, kept in one copy file.",
      source: `${W}constants/scan-attack-path-copy.ts:7`,
      details:
        '"How it happens", "Fix goes here", "Not proven yet", "The harm happens here", "What goes wrong", "changed", "Stopped". Kinds: entrypoint "Where it starts", propagation "Passed along", sink "Where the harm happens".',
    },
  ],
  edges: [
    edge("cli-finding", "cli-results", "fingerprint prefix, --repo"),
    edge("cli-results", "findings-route", "GET /findings?repo="),
    edge("findings-route", "list-query", "handled by", "link"),
    edge("list-query", "findings-table", "attack_path_json (sealed)"),
    edge("cli-finding", "text-printer", "no --json"),
    edge("cli-finding", "json-printer", "--json"),
    edge("text-printer", "path-builder", "attackPath, plain, status"),
    edge("path-builder", "path-words", "same words"),
    edge("dashboard-path", "path-words", "same words"),
    edge("dashboard-path", "path-builder", "same card rules", "link"),
  ],
};

fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, "index.json"), JSON.stringify(graph, null, 2));
