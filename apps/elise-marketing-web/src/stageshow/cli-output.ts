// What the Elise CLI printed in a real run (Runner 0.18.0, 2026-12-10; the install output is from
// Runner 0.24.0, 2026-12-20), for the hero scene. The hero
// reads its terminal lines from this file, and its Scan page changes as these lines print (the
// timeline in hero-parts.tsx), so the CLI's words live in one place. The text below is the captured
// output, word for word, except these swaps. Each real
// value was replaced by a made-up one of the same shape, and the real ones are kept nowhere here:
//
//   repository             acme/notes-app
//   Scan id                k7m2p9x4w-3b8e1f52-9c4d-4a7e-b261-58f0d3c9a7e4 (nine base-36 characters, a UUID)
//   Runner name            maya-macbook.local
//   cost                   $2.4173 (`elise scan` prints four decimals)
//   commit                 7e3a1c8
//   start and run time     Nov 12, 9:42 AM; 5m 08s
//   Phase times (Trace)    41s, 2m 12s, 1m 34s, 2s
//
// The summary, the closing line and the findings come from one `elise scan --wait` run; the `--run`
// log lines from a second, quick Scan of the same repo. Left out: the `\r` line ends, and the findings table's DECISION and ID
// columns (DECISION was empty; the IDs do not fit). Titles longer than the terminal's width end
// in "…", and on a phone the LOCATION column is dropped too. The model line of `elise scan show`
// is not used: the pictures name no model.
//
// The step pictures' lines (Steps.tsx, #866) are at the foot of this file, with their own sources
// and swaps. Some of them come from the CLI's source and were not captured: they are marked so.

import { RUNNER as RUNNER_COPY } from "../constants/site";

export const REPO = "acme/notes-app";
export const SCAN_ID = "k7m2p9x4w-3b8e1f52-9c4d-4a7e-b261-58f0d3c9a7e4";
export const SHORT_ID = SCAN_ID.slice(0, 9);
export const RUNNER = "maya-macbook.local";
export const COST = "$2.4173";
export const COMMIT = "7e3a1c8";
export const STARTED = "Nov 12, 9:42 AM";
export const TOOK = "5m 08s";
const LINK = `https://app.eliselab.com/scans/${SCAN_ID}`;

// The commands the coding agent runs. The scan command is the one the Elise skill gives it after the
// person's yes (`elise scan . --branch <b> ... --yes --run --require-pushed`), then `elise findings
// --scan <id>`.
export const SCAN_COMMAND = "elise scan . --branch main --yes --run --require-pushed";
export const FINDINGS_COMMAND = `elise findings --scan ${SCAN_ID}`;

// `elise scan`: the summary (with `--yes` there is no y/N prompt), then the queued Scan.
export const SCAN_SUMMARY = [
  `Repo:    ${REPO}`,
  "Branch:  main",
  "Cap:     $24.00 (the default)",
  "Folders: all",
  `Runner:  ${RUNNER}`,
  `Scan queued: ${SCAN_ID}`,
  `Link: ${LINK}`,
];

// `--run` runs the Scan on this computer and prints the Runner's log, each line headed by the repo and
// the full Scan id. Captured (Runner 0.18.0, 2026-12-10). Swapped: what each Phase spent
// and the Pool left after it (a Scan's cap is $24.00); the spends add up to COST.
const RUN = `[${REPO} ${SCAN_ID}]`;
export const RUN_CLAIMED = `${RUN} Scan claimed`;
const PHASE_SPENT = [
  ["$0.2104", "$23.7896"],
  ["$0.6417", "$23.1479"],
  ["$1.5652", "$21.5827"],
  ["$0.00", "$21.5827"],
];
const PHASE_NAMES = ["recon", "hunt", "check", "report"];
/** The line each Phase starts with, in order: the hero moves the Scan page to that Phase on it. */
export const PHASE_LINES = PHASE_NAMES.map((phase) => `${RUN} the ${phase} phase started`);
/** Each Phase's started line and its ended line, in the order the CLI prints them. */
export const PHASE_LOG = PHASE_NAMES.flatMap((phase, i) => [
  PHASE_LINES[i],
  `${RUN} the ${phase} phase ended: spent ${PHASE_SPENT[i][0]}, ${PHASE_SPENT[i][1]} left of the Pool`,
]);
export const RUN_ENDED = [`${RUN} result sent to Elise`, `${RUN} Scan succeeded.`];

// After the run, `elise scan` reads the Scan's state once more and prints it.
export const SCAN_SUCCEEDED = `Scan ${SCAN_ID}: succeeded`;

// The closing line, captured from the same run once the Scan ended.
export const SCAN_CLOSING = `Scan succeeded. Cost ${COST}. ${LINK}`;

// `elise findings --scan`: the table, worst first. Severity "-" is a finding that is not rated yet.
export type Finding = { severity: string; status: string; title: string; location: string };
export const FINDINGS: Finding[] = [
  {
    severity: "critical",
    status: "confirmed",
    title: "Unauthenticated GET /admin/users discloses all users' emails, roles and bearer tokens",
    location: "server/src/index.js:42",
  },
  {
    severity: "high",
    status: "confirmed",
    title: "User and admin credentials are fixed, predictable literals in source",
    location: "server/src/data.js:3",
  },
  {
    severity: "high",
    status: "confirmed",
    title: "JavaScript injection via new Function in GET /search",
    location: "server/src/index.js:15",
  },
  {
    severity: "-",
    status: "needs validation",
    title:
      "Raw HTML rendering of note bodies could let a member run script in another user's note view through the /search injection",
    location: "client/src/App.jsx:19",
  },
  {
    severity: "-",
    status: "needs validation",
    title:
      "GET /notes/:id returns any user's note to any signed-in user; the source conflicts on whether that is allowed (possible IDOR)",
    location: "server/src/index.js:29",
  },
  {
    severity: "-",
    status: "needs validation",
    title: "Default Express error handling may return stack traces to anonymous callers",
    location: "server/src/index.js:5",
  },
];

// The table as the CLI lays it out (columns two spaces apart, padded to the widest cell), fitted to
// `cols` characters: the TITLE column takes what is left and long titles end in "…". Under 72
// columns the LOCATION column goes.
export function findingsTable(cols: number): string[] {
  const withLocation = cols >= 72;
  const sevW = Math.max("SEVERITY".length, ...FINDINGS.map((f) => f.severity.length));
  const statW = Math.max("STATUS".length, ...FINDINGS.map((f) => f.status.length));
  const locW = Math.max("LOCATION".length, ...FINDINGS.map((f) => f.location.length));
  const fixed = sevW + 2 + statW + 2 + (withLocation ? 2 + locW : 0);
  const longest = Math.max(...FINDINGS.map((f) => f.title.length));
  const titleW = Math.min(longest, cols - fixed);
  const fit = (text: string) => (text.length > titleW ? `${text.slice(0, titleW - 1).trimEnd()}…` : text);
  const row = (sev: string, stat: string, title: string, loc: string) =>
    [
      sev.padEnd(sevW),
      stat.padEnd(statW),
      withLocation ? fit(title).padEnd(titleW) : fit(title),
      withLocation ? loc : "",
    ]
      .join("  ")
      .trimEnd();
  return [
    row("SEVERITY", "STATUS", "TITLE", "LOCATION"),
    ...FINDINGS.map((f) => row(f.severity, f.status, f.title, f.location)),
  ];
}

// `elise scan show` and the Trace (`elise trace`), for the Scan page behind the terminal. The Trace
// entries are the first few of each Phase as captured, grouped the way the dashboard's Trace groups
// them; the times are made up (see the swaps).
export const PHASES = ["Recon", "Hunt", "Check", "Report"] as const;
export const PHASE_TIMES = ["41s", "2m 12s", "1m 34s", "2s"];
export type TraceLabel = "reading_files" | "reasoning" | "searching" | "calling_tool";
export const TRACE: { label: TraceLabel; count: number }[][] = [
  [
    { label: "reading_files", count: 8 },
    { label: "reasoning", count: 1 },
    { label: "calling_tool", count: 1 },
  ],
  [
    { label: "reading_files", count: 4 },
    { label: "reasoning", count: 1 },
    { label: "searching", count: 1 },
    { label: "calling_tool", count: 1 },
  ],
  [
    { label: "reading_files", count: 4 },
    { label: "reasoning", count: 1 },
    { label: "calling_tool", count: 1 },
    { label: "searching", count: 1 },
  ],
  [],
];

/* ---- the step pictures (Steps.tsx, #866) ---- */

// Step 1 shows three commands in one terminal. Their sources and swaps:
//
//   install command        the one "Get the Runner" shows (RUNNER.command in site.ts)
//   install output         captured (Runner 0.24.0, 2026-12-20). Swap: the user name in the path
//                          is maya. Left out: the curl progress bar.
//   `elise login` output   FROM THE CLI SOURCE, NOT CAPTURED: the strings `login` in
//                          apps/elise-runner-cli/cli/src/commands.rs prints on a first login that
//                          pairs this computer and grants CLI access, with the token places
//                          `Slot::describe` gives for the system keychain (service names from
//                          core/src/store.rs) and the link the engine builds (`/device?code=`, an
//                          8-character code in two groups of 4). Made up: the code R4WN-8KPF, the
//                          Account Acme, the scope start. Left out: the line before "Now run
//                          `elise run`", which names a coding agent product as its example.
//   `elise skill install`  captured (Runner 0.18.0, 2026-12-10). Swaps: the folder is
//                          ~/agent-skills/elise, given with --dir (the run wrote to a scratch
//                          folder), and the user name in the path is maya. Left out: in the
//                          snippet's first line, the second file name, which names a coding agent
//                          product; and the snippet's last two lines, which do not fit.
const HOME = "/Users/maya";
const SKILL_DIR = "~/agent-skills/elise";
const SKILL_PATH = `${HOME}/agent-skills/elise`;
const LOGIN_CODE = "R4WN-8KPF";
const ACCOUNT = "Acme";

export const INSTALL_COMMAND = RUNNER_COPY.command;
export const INSTALL_OUTPUT = [
  "Downloading elise-runner-darwin-arm64 from release elise-runner-v0.24.0",
  `Installed elise (elise-runner-v0.24.0) to ${HOME}/.local/bin/elise`,
  "Next, run: elise login",
];

export const LOGIN_COMMAND = "elise login";
// FROM THE CLI SOURCE, NOT CAPTURED (see above): printed before the person approves.
export const LOGIN_PROMPT = [
  "Open this link and approve this computer in Elise:",
  `  https://app.eliselab.com/device?code=${LOGIN_CODE}`,
  `Code: ${LOGIN_CODE}`,
  "Waiting for approval. Stop with Ctrl-C.",
];
// FROM THE CLI SOURCE, NOT CAPTURED (see above): printed once the person approves in the browser.
export const LOGIN_DONE = [
  `Logged in as Runner "${RUNNER}" in ${ACCOUNT}. The Runner token is kept in the system keychain (service com.eliselab.runner.headless).`,
  `CLI access (start) for ${ACCOUNT} is kept in the system keychain (service com.eliselab.runner.headless.cli-access).`,
  "Now run `elise run` and keep it open.",
];

export const SKILL_COMMAND = `elise skill install --dir ${SKILL_DIR}`;
export const SKILL_OUTPUT = [
  `Wrote ${SKILL_PATH}/SKILL.md`,
  `Wrote ${SKILL_PATH}/commands.md`,
  "",
  "For AGENTS.md, add:",
  "",
  "## Elise CLI",
  "",
  `To scan, report or fix with Elise, first read ${SKILL_PATH}/SKILL.md and follow it.`,
  "For other work with the `elise` command, run `elise commands` for the list, then `elise commands <name> --json` for one command (`elise commands --json` prints all, which is long).",
];

// Step 2 is the hero's Scan seen from the coding agent's terminal: the hero's command and lines
// above (SCAN_COMMAND, SCAN_SUMMARY, RUN_CLAIMED, PHASE_LOG, RUN_ENDED, SCAN_SUCCEEDED,
// SCAN_CLOSING). The coding agent's prose there is invented (Steps.tsx).

// Step 3 is the dashboard, not the CLI: the Fix check of the hero's Scan, as the Scan page shows it
// (scan-fix-check-card.tsx on the dashboard). The findings are the hero's six. Made up: the answer
// each one gets, its evidence or reason, the fix branch's commit and its times. The branch is named
// the way the Elise skill names it (`elise-fix/<short ID of the first Scan>`).
/* ---- How it works: the one terminal (Steps.tsx, HowItWorksTerminal, 2026-12-20) ---- */

// The three steps in one terminal. Step 1 is `elise login` (LOGIN_PROMPT, LOGIN_DONE above, from
// the CLI source). Step 2 is the hero's scan command and its first and closing lines. Step 3 is
// `elise diff` on the fix check's Scan, FROM THE CLI SOURCE, NOT CAPTURED: `print_fix_check` and
// `print_verified` in apps/elise-runner-cli/cli/src/results.rs (a fix check that verifies only:
// "It looked for no new problems.", then each answer with its count, worst first, and `stopped by`
// under a fix seen). Made up: the fix check's Scan id and which finding gets which answer; no
// reason lines are printed under Still there and Can't tell. Titles longer than the line end in
// "…", as in the findings table. The coding agent's prose is invented.
export const FIX_SCAN_ID = "p3x8n1v6q-7d2a9e41-0b5c-4f3e-a812-c64e90b17d25";
export const DIFF_COMMAND = `elise diff ${FIX_SCAN_ID}`;

const PROBLEM_COLS = 108;
function problemLine(finding: Finding) {
  const fixed = `  ${finding.severity}    ${finding.location}`.length;
  const room = PROBLEM_COLS - fixed;
  const title = finding.title.length > room ? `${finding.title.slice(0, room - 1).trimEnd()}…` : finding.title;
  return `  ${finding.severity}  ${title}  ${finding.location}`;
}

export const FIX_CHECK_OUTPUT = [
  `Scan ${FIX_SCAN_ID} is a fix check of ${SCAN_ID}`,
  "It looked for no new problems.",
  "Fix seen (1):",
  problemLine(FINDINGS[0]),
  "      stopped by server/src/auth.js:12",
  "Elise still lists it as open until you decide it.",
  "Still there (1):",
  problemLine(FINDINGS[2]),
  "Can't tell (1):",
  problemLine(FINDINGS[1]),
];

export type FixAnswer = "still_there" | "cant_tell" | "fix_seen";
export const FIX_BRANCH = `elise-fix/${SHORT_ID}`;
export const FIX_COMMIT = "b91d4e0";
export const FIX_TOOK = "4m 46s";
export const FIX_ANSWERS: { answer: FixAnswer; evidence: string }[] = [
  { answer: "fix_seen", evidence: "Stopped by the code at server/src/auth.js:12" },
  { answer: "cant_tell", evidence: "The values now come from a file that is not in the repository" },
  { answer: "still_there", evidence: "The search text still reaches new Function" },
];

// Step 3 also runs `elise finding <fingerprint>` before the fix, to see where it goes. Only the
// "How it happens" part is shown. Shape CAPTURED (Runner 0.24.0, 2026-12-20, colours stripped): the
// marks ● step, ◆ the step where the fix goes, ○ a step the fix stops, ✖ the harm; the rail │ up to
// the fix and ┊ after it; the fix text cut at a whole word within 60 characters, then " · file:line";
// the badges "changed" and "Stopped" right-aligned to the longest badged label plus 3 spaces; the
// legend. On a terminal the ◆ title is green and the ✖ title red (the CLI paints only the mark and
// the title, not the badge). ALL WORDS MADE UP, for the hero's first finding (FINDINGS[0]) in
// acme/notes-app: the fingerprint prefix (the CLI takes 8 or more hex digits), the three step
// labels, the fix text, the file and line numbers, and the harm sentence (short, so the picture
// stays narrow). Left out: the lines before and after "How it happens". It is its own small
// picture beside the step 3 text (RailPicture in Steps.tsx), not part of the How it works terminal.
export const FINDING_FINGERPRINT = "9c2e41a7";
export const FINDING_COMMAND = `elise finding ${FINDING_FINGERPRINT}`;

/** One printed line of the rail. `toned` is how many leading characters the CLI paints. */
export type RailLine = { text: string; tone?: "fix" | "harm"; toned?: number };

const FIX_TEXT = "Require an admin sign-in";
const cutFixText = (text: string, max = 60) => {
  if (text.length <= max) return text;
  const cut = text.slice(0, max + 1).replace(/\s+\S*$/, "");
  return `${cut}…`;
};
const RAIL_CARDS: { mark: string; label: string; lead: string; place: string; badge?: string }[] = [
  { mark: "●", label: "Visitor opens the user list", lead: "where it starts", place: "server/src/index.js:38" },
  {
    mark: "◆",
    label: "Route skips the sign-in check",
    lead: cutFixText(FIX_TEXT),
    place: "server/src/index.js:42",
    badge: "changed",
  },
  {
    mark: "○",
    label: "Every user record is returned",
    lead: "where the harm happens",
    place: "server/src/index.js:43",
    badge: "Stopped",
  },
];
const HARM_TEXT = "A stranger can read every user's email and token.";

export const FINDING_RAIL: RailLine[] = (() => {
  const fixAt = RAIL_CARDS.findIndex((card) => card.mark === "◆");
  const rail = (i: number) => (i <= fixAt ? "│" : "┊");
  const width = Math.max(...RAIL_CARDS.filter((c) => c.badge).map((c) => c.label.length));
  const lines: RailLine[] = [{ text: "How it happens" }, { text: "" }];
  RAIL_CARDS.forEach((card, i) => {
    const title = `  ${card.mark}  ${card.label}`;
    const pad = card.badge ? " ".repeat(width + 3 - card.label.length) + card.badge : "";
    lines.push(card.mark === "◆" ? { text: title + pad, tone: "fix", toned: title.length } : { text: title + pad });
    lines.push({ text: `  ${rail(i)}  ${card.lead} · ${card.place}` });
    lines.push({ text: `  ${rail(i + 1)}` });
  });
  const harm = "  ✖  What goes wrong";
  lines.push({ text: harm, tone: "harm", toned: harm.length });
  lines.push({ text: `     ${HARM_TEXT}` });
  lines.push({ text: "" });
  lines.push({ text: "  ● step  ◆ fix  ○ stopped by the fix" });
  return lines;
})();
