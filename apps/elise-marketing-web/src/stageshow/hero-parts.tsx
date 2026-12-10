import {
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  FileText,
  FolderGit2,
  GitBranch,
  LayoutDashboard,
  MessageSquare,
  ScanSearch,
  Search,
  ShieldCheck,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { Bar, Caret, Collapse, Stream, Swap, type Act } from "./kit";
import { Pill, type PillTone } from "./Pill";
import { Card } from "./scenes";
import {
  COMMIT,
  FINDINGS,
  FINDINGS_COMMAND,
  PHASES,
  PHASE_LINES,
  PHASE_LOG,
  PHASE_TIMES,
  REPO,
  RUNNER,
  RUN_CLAIMED,
  RUN_ENDED,
  SCAN_CLOSING,
  SCAN_COMMAND,
  SCAN_SUCCEEDED,
  SCAN_SUMMARY,
  STARTED,
  TOOK,
  TRACE,
  findingsTable,
  type TraceLabel,
} from "./cli-output";

// The coding agent story (HeroScene.tsx): a person asks their coding agent to scan the repository
// with Elise, the agent asks before it starts, runs `elise scan`, the Scan runs through its Phases,
// then the agent runs `elise findings` and reads them back. The terminal is a plain transcript: the
// person's lines start with "›", the agent's commands with "$", and every Elise line comes from
// cli-output.ts.
//
// The Scan page behind it moves in step with the terminal. One timeline (`TIMELINE`) is built from
// the CLI's lines: each beat prints the next line and applies what that line means for the page in
// the same state change, so the two can never drift apart.

export const ASK = "scan this repository with Elise";
export const ASK_REPLY = `I'll run a quick Elise scan of ${REPO} on branch main, on your Runner ${RUNNER}. It takes a few minutes. Start?`;
export const READ_BACK =
  "6 findings. The worst is GET /admin/users, which hands every user's email, role and token to anyone without a login. Two more are high, the fixed passwords in server/src/data.js and the code injection in GET /search. Three need a person to check. Shall I fix the critical one first?";

export type Status = "loading" | "queued" | "running" | "succeeded";

export type S = {
  /** The person's request, as typed. */
  ask: string;
  /** Words of the agent's first reply. */
  prose: number;
  /** The person's answer. */
  yes: string;
  /** Lines of the log (the commands and their output) shown. */
  shown: number;
  /** The Scan page: loading until `elise scan` prints the Scan's id, then the Scan's status. */
  status: Status;
  /** The running Phase: -1 before the Scan runs, 0 to 3 while one runs, 4 once all have ended. */
  phase: number;
  /** Trace entries made in the running Phase. */
  step: number;
  /** Findings on the Scan page. */
  found: number;
  /** The page's findings row matching the table row `elise findings` just printed, or -1. */
  lit: number;
  /** Words of the read-back. */
  reply: number;
};

export const initial: S = {
  ask: "",
  prose: 0,
  yes: "",
  shown: 0,
  status: "loading",
  phase: -1,
  step: 0,
  found: 0,
  lit: -1,
  reply: 0,
};

/* ---- the timeline ---- */

// The log after the person's yes, in order. `gap` starts a block with a blank line; `table` lines never wrap.
type Kind = "cmd" | "out" | "table";
type Line = { kind: Kind; text: string; gap?: boolean };

export function logLines(cols: number): Line[] {
  return [
    { kind: "cmd", text: SCAN_COMMAND, gap: true },
    ...SCAN_SUMMARY.map((text) => ({ kind: "out" as const, text })),
    ...[RUN_CLAIMED, ...PHASE_LOG, ...RUN_ENDED].map((text) => ({ kind: "out" as const, text })),
    { kind: "out", text: SCAN_SUCCEEDED },
    { kind: "out", text: SCAN_CLOSING },
    { kind: "cmd", text: FINDINGS_COMMAND, gap: true },
    ...findingsTable(cols).map((text) => ({ kind: "table" as const, text })),
  ];
}
const LOG = logLines(80);

// How many findings are on the page after each Trace beat of a Phase. They arrive while hunt, check
// and report run, worst first, the way the dashboard fills in; the last beat of report brings the
// count to the table's.
const ARRIVALS: number[][] = [[], [0, 1, 1, 2], [3, 4, 4, 5], [FINDINGS.length]];

type Beat = {
  /** Log lines this beat prints (0 for a page-only beat between two lines). */
  lines: number;
  /** What changes on the Scan page on the same beat. */
  page: Partial<S>;
  /** Time before the next beat, ms. */
  hold: number;
  mark?: string;
};

// What a line the CLI printed changes on the page, read from the line itself.
function pageFor(text: string, kind: Kind, row: number): Partial<S> {
  if (text === SCAN_SUCCEEDED) return { status: "succeeded", phase: 4, step: 0 };
  if (text.startsWith("Scan queued:")) return { status: "queued" };
  if (text === RUN_CLAIMED) return { status: "running" };
  const phase = PHASE_LINES.indexOf(text);
  if (phase >= 0) return { phase, step: 0 };
  // The header row lights nothing; each finding's row lights its row on the page.
  if (kind === "table") return { lit: row - 1 };
  return {};
}

// How long a line holds before the next beat, and the film mark it sets. Summary lines run on fast;
// a line that changes the page holds long enough to see the change.
function pace(line: Line, i: number, opensPage: boolean, phase: number): { hold: number; mark?: string } {
  if (line.kind === "cmd") return { hold: 450, mark: i === 0 ? "scan" : "findings" };
  if (opensPage) return { hold: 800, mark: "queued" };
  if (line.text === RUN_CLAIMED) return { hold: 450, mark: "running" };
  if (phase >= 0) return { hold: 380, mark: `phase-${PHASES[phase].toLowerCase()}` };
  if (line.text === SCAN_SUCCEEDED) return { hold: 500, mark: "succeeded" };
  if (line.text === SCAN_CLOSING) return { hold: 900 };
  if (line.kind === "table") return { hold: 420 };
  if (PHASE_LOG.includes(line.text) || RUN_ENDED.includes(line.text)) return { hold: 260 };
  return { hold: 70 };
}

function buildTimeline(): Beat[] {
  const beats: Beat[] = [];
  let row = 0;
  for (let i = 0; i < LOG.length; i++) {
    const line = LOG[i];
    const next = LOG[i + 1];
    let page = pageFor(line.text, line.kind, line.kind === "table" ? row++ : 0);
    let lines = 1;
    // The Scan's id and its Link print together: the page opens on the pair.
    if (next?.text.startsWith("Link:") && line.text.startsWith("Scan queued:")) {
      lines = 2;
      i++;
    }
    const phase = PHASE_LINES.indexOf(line.text);
    beats.push({ lines, page, ...pace(line, i, lines === 2, phase) });
    // While a Phase runs, the Trace makes its entries and the findings arrive, between this Phase's
    // line and the next one.
    if (phase >= 0) {
      const steps = Math.max(TRACE[phase].length, ARRIVALS[phase].length);
      for (let n = 1; n <= steps; n++) {
        page = { step: Math.min(n, TRACE[phase].length) };
        const found = ARRIVALS[phase][n - 1];
        if (found !== undefined) page.found = found;
        // The last finding holds longest, so its arrival reads before the Scan succeeds.
        const last = phase === PHASES.length - 1;
        beats.push({ lines: 0, page, hold: n < steps ? 380 : last ? 900 : 520 });
      }
    }
  }
  // The last table row's highlight fades before the read-back.
  beats.push({ lines: 0, page: { lit: -1 }, hold: 500 });
  return beats;
}

export const TIMELINE = buildTimeline();

const words = (text: string) => text.split(" ").length;

export const poster: S = {
  ask: ASK,
  prose: words(ASK_REPLY),
  yes: "y",
  shown: LOG.length,
  status: "succeeded",
  phase: 4,
  step: 0,
  found: FINDINGS.length,
  lit: -1,
  reply: words(READ_BACK),
};

async function stream(a: Act<S>, key: "prose" | "reply", text: string, interval: number) {
  for (let n = 1; n <= words(text); n++) {
    a.put({ [key]: n } as Partial<S>);
    await a.wait(interval);
  }
}

// About 25 seconds, once. No cursor: everything happens in the terminal and on the page by itself.
export async function script(a: Act<S>) {
  await a.wait(500);
  a.mark("ask");
  await a.type("ask", ASK, { interval: 38 });
  await a.wait(450);
  a.mark("reply");
  await stream(a, "prose", ASK_REPLY, 55);
  await a.wait(700);
  await a.type("yes", "y");
  await a.wait(450);

  // One clock: each beat prints its line and changes the page in the same state update.
  let shown = 0;
  for (const beat of TIMELINE) {
    shown += beat.lines;
    if (beat.mark) a.mark(beat.mark);
    a.put({ shown, ...beat.page });
    await a.wait(beat.hold);
  }

  a.mark("readback");
  await stream(a, "reply", READ_BACK, 45);
  await a.wait(3000);
}

/* ---- the terminal ---- */

/** The coding agent's session: a plain transcript, newest line at the foot. `cols` fits the findings table. */
export function Transcript({ s, cols }: { s: S; cols: number }) {
  const log = logLines(cols);
  const typing = s.ask.length < ASK.length;
  return (
    <div className="hx-log">
      <div className="hx-line hx-line--you">
        <span className="hx-sigil">›</span>
        {s.ask}
        {typing && <Caret still />}
      </div>
      <Collapse open={s.prose > 0}>
        <div className="hx-line hx-line--agent hx-gap">
          <Stream text={ASK_REPLY} count={s.prose} />
        </div>
      </Collapse>
      <Collapse open={s.yes !== ""}>
        <div className="hx-line hx-line--you hx-gap">
          <span className="hx-sigil">›</span>
          {s.yes}
        </div>
      </Collapse>
      {log.map((line, i) => (
        <Collapse key={i} open={s.shown > i}>
          <div className={`hx-line hx-line--${line.kind}${line.gap ? " hx-gap" : ""}`}>
            {line.kind === "cmd" && <span className="hx-sigil">$</span>}
            {line.text}
          </div>
        </Collapse>
      ))}
      <Collapse open={s.reply > 0}>
        <div className="hx-line hx-line--agent hx-gap">
          <Stream text={READ_BACK} count={s.reply} />
        </div>
      </Collapse>
    </div>
  );
}

/* ---- the Scan page ---- */

const TRACE_COPY: Record<TraceLabel, { label: string; icon: LucideIcon }> = {
  reading_files: { label: "Reading files", icon: FileText },
  reasoning: { label: "Reasoning", icon: MessageSquare },
  searching: { label: "Searching the code", icon: Search },
  calling_tool: { label: "Calling a tool", icon: Wrench },
};

const SEVERITY_TONE: Record<string, PillTone> = { critical: "critical", high: "high", medium: "medium", low: "low" };

const NAV = [
  { label: "Overview", icon: LayoutDashboard },
  { label: "Security status", icon: ClipboardCheck },
  { label: "Repositories", icon: FolderGit2 },
  { label: "Scans", icon: ScanSearch, on: true },
  { label: "Files", icon: FileText },
];

const CONFIRMED = FINDINGS.filter((f) => f.status === "confirmed").length;
const TO_CHECK = FINDINGS.length - CONFIRMED;

export function StatusPill({ s }: { s: S }) {
  const status = s.status;
  return (
    <Swap id={status}>
      {status === "succeeded" ? (
        <Pill tone="success" dot>
          Succeeded
        </Pill>
      ) : status === "running" ? (
        <Pill tone="info" dot pulse>
          Running
        </Pill>
      ) : (
        <Pill tone="neutral" dot>
          Queued
        </Pill>
      )}
    </Swap>
  );
}

function TracePhase({ i, s }: { i: number; s: S }) {
  const running = s.phase === i;
  const started = s.phase >= i;
  const entry = running && s.step > 0 ? TRACE[i][s.step - 1] : undefined;
  const Icon = entry ? TRACE_COPY[entry.label].icon : FileText;
  return (
    <Collapse open={started}>
      <li className="sp-node" data-last={i === 0 || undefined}>
        <span className="sp-node__head">
          <span className="sp-mark" data-state={running ? "running" : "done"}>
            {running ? <i /> : <Check size={14} strokeWidth={1.5} />}
          </span>
          <span className="sp-node__title">
            {PHASES[i]}
            <span className="sp-time hx-took" data-on={!running || undefined}>
              {PHASE_TIMES[i]}
            </span>
          </span>
        </span>
        <Collapse open={running && !!entry}>
          <div className="sp-leaves hx-leaves">
            <div className="sp-leaf" data-last>
              <Swap id={`${i}-${s.step}`}>
                <span className="hx-entry">
                  <Icon size={14} strokeWidth={1.5} />
                  {entry ? TRACE_COPY[entry.label].label : ""}
                  {entry && entry.count > 1 && <span className="sp-times">×{entry.count}</span>}
                </span>
              </Swap>
              <span className="sp-time">just now</span>
            </div>
          </div>
        </Collapse>
      </li>
    </Collapse>
  );
}

/** The dashboard's Scan page for this Scan: header, Findings, Trace, beside the sidebar. */
export function ScanPage({ s }: { s: S }) {
  const done = s.status === "succeeded";
  const open = s.status !== "loading";
  return (
    <div className="dash hx-dash">
      <div className="dash-sky" aria-hidden />
      <aside className="dash-side">
        <div className="dash-brand">
          <span className="dash-brand__name">Elise</span>
          <span className="dash-brand__tag">Security audits</span>
        </div>
        <nav className="dash-nav">
          {NAV.map(({ label, icon: Icon, on }) => (
            <div key={label} className="dash-row" data-on={on || undefined}>
              <Icon size={18} strokeWidth={1.5} />
              <span className="dash-row__label">{label}</span>
            </div>
          ))}
        </nav>
      </aside>
      <div className="dash-col">
        <header className="dash-top">
          <span className="dash-crumbs">
            <Swap id={open ? "scan" : "wait"}>
              <span className="dash-crumbs__trail">
                {(open ? ["Repositories", REPO, "main", `Scan ${COMMIT}`] : ["Repositories", REPO]).map(
                  (crumb, i, trail) => (
                    <span key={crumb} className="dash-crumb" data-last={i === trail.length - 1 || undefined}>
                      {i > 0 && <ChevronRight size={14} strokeWidth={1.5} />}
                      {crumb}
                    </span>
                  ),
                )}
              </span>
            </Swap>
          </span>
        </header>
        <div className="hx-pages">
          {/* Until `elise scan` prints the Scan's id there is no Scan to show: the page is still
            loading, drawn at the Scan page's own geometry. */}
          <div className="hx-page hx-skel" data-show={!open || undefined}>
            <Bar w={260} h={26} r={6} tone={2} />
            <span className="hx-skel__meta">
              <Bar w={96} h={22} r={11} tone={2} />
              <Bar w={72} h={28} r={8} tone={1} />
              <Bar w={180} h={10} r={5} tone={2} />
              <Bar w={120} h={10} r={5} tone={2} />
            </span>
            {[3, 2].map((rows) => (
              <div key={rows} className="dl-card hx-skel__card">
                <div className="dl-card__head">
                  <span className="hx-skel__titles">
                    <Bar w={120} h={12} r={6} tone={3} />
                    <Bar w={240} h={10} r={5} tone={2} />
                  </span>
                </div>
                <div className="dl-card__body" data-pad>
                  <span className="hx-skel__rows">
                    {[340, 280, 310].slice(0, rows).map((w) => (
                      <Bar key={w} w={w} h={10} r={5} tone={2} />
                    ))}
                  </span>
                </div>
              </div>
            ))}
          </div>
          <div className="hx-page hx-real" data-show={open || undefined}>
            <div className="pg-head">
              <div className="pg-head__text">
                <div className="pg-head__title">
                  <h3 className="dash-title">
                    <span className="dt-owner">acme/</span>notes-app
                  </h3>
                </div>
              </div>
            </div>
            <div className="pg-branch hx-branch">
              <span className="pg-meta">
                <StatusPill s={s} />
                <span className="pg-chip hx-chip">
                  <GitBranch size={14} strokeWidth={1.5} />
                  <span className="dt-mono">main</span>
                </span>
                <span>
                  Started <span className="pg-time">{STARTED}</span>
                </span>
                <span aria-hidden>·</span>
                <span>
                  <Swap id={done ? "took" : "run"}>{done ? `Took ${TOOK}` : "Running"}</Swap>
                </span>
                <span aria-hidden>·</span>
                <span>
                  Commit <span className="dt-mono">{COMMIT}</span>
                </span>
              </span>
            </div>

            <Card
              data-target="findings"
              title={done ? "Findings" : "Findings so far"}
              sub={
                <Swap id={done ? "done" : "live"}>
                  {done
                    ? `${FINDINGS.length} findings: ${CONFIRMED} confirmed, ${TO_CHECK} need a person to check.`
                    : "Found so far, still being checked."}
                </Swap>
              }
              flush
            >
              <Collapse open={s.found === 0}>
                <div className="hx-empty">
                  <span className="sp-empty__icon">
                    <ShieldCheck size={20} strokeWidth={1.5} />
                  </span>
                  <span className="hx-empty__text">
                    <span className="hx-empty__title">Nothing verified yet</span>
                    <span className="sp-empty__text">A finding shows here as soon as it is checked.</span>
                  </span>
                </div>
              </Collapse>
              <Collapse open={s.found > 0}>
                <div className="sp-table hx-table">
                  <div className="sp-tr sp-tr--head">
                    <span>Severity</span>
                    <span>Finding</span>
                    <span>Where</span>
                  </div>
                  {FINDINGS.map((f, index) => (
                    <Collapse key={f.title} open={s.found > index}>
                      <div className="sp-tr hx-row" data-lit={s.lit === index || undefined}>
                        <span className="hx-sev">
                          {f.severity === "-" ? (
                            <Pill tone="outline">Not rated</Pill>
                          ) : (
                            <Pill tone={SEVERITY_TONE[f.severity] ?? "neutral"} dot>
                              {f.severity[0].toUpperCase() + f.severity.slice(1)}
                            </Pill>
                          )}
                          {f.status === "needs validation" && <Pill tone="warning">Needs a person</Pill>}
                        </span>
                        <span className="sp-title hx-title">{f.title}</span>
                        <span className="sp-where">
                          <span className="sp-where__file">{f.location.split("/").pop()}</span>
                        </span>
                      </div>
                    </Collapse>
                  ))}
                </div>
              </Collapse>
            </Card>

            <Card
              data-target="trace"
              className="hx-tracecard"
              data-folded={done || undefined}
              title="Trace"
              sub={done ? "What the scan did, by phase." : "What the scan is doing now."}
              right={done ? <ChevronDown className="sp-node__chev" size={16} strokeWidth={1.5} /> : undefined}
              flush
            >
              <Collapse open={!done}>
                <ol className="sp-phases hx-trace">
                  {[3, 2, 1, 0].map((i) => (
                    <TracePhase key={i} i={i} s={s} />
                  ))}
                </ol>
              </Collapse>
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
}
