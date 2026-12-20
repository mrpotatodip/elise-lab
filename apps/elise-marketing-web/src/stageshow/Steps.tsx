import { ChevronUp, GitBranch, LoaderCircle, TriangleAlert } from "lucide-react";
import { Caret, Collapse, Stage, Stream, Swap, Window, type Act } from "./kit";
import { DASHBOARD_LOOK } from "./look";
import { Pill, type PillTone } from "./Pill";
import { Card } from "./scenes";
import { ASK, ASK_REPLY } from "./hero-parts";
import {
  FINDINGS,
  FIX_ANSWERS,
  FIX_BRANCH,
  FIX_COMMIT,
  FIX_TOOK,
  INSTALL_COMMAND,
  INSTALL_OUTPUT,
  LOGIN_COMMAND,
  LOGIN_DONE,
  LOGIN_PROMPT,
  PHASE_LOG,
  RUN_CLAIMED,
  RUN_ENDED,
  SCAN_CLOSING,
  SCAN_COMMAND,
  SCAN_ID,
  SCAN_SUCCEEDED,
  SCAN_SUMMARY,
  SKILL_COMMAND,
  SKILL_OUTPUT,
  DIFF_COMMAND,
  FINDING_COMMAND,
  FINDING_RAIL,
  FIX_CHECK_OUTPUT,
  type FixAnswer,
} from "./cli-output";
import { STEPS } from "../constants/site";
import "./daylight.css";
import "./card.css";
import "./scenes.css";
import "./runner.css";
import "./hero.css";
import "./steps.css";

// The three "How it works" pictures, in the hero's family (#866): the same plain dark terminal and
// the same dashboard parts. 1, a terminal: install, `elise login`, `elise skill install`. 2, the
// coding agent's terminal: the ask, "Start?", yes, and the Scan's Phases. 3, the dashboard's Fix
// check of the hero's Scan. Each window sits whole inside its stage, all four corners rounded, as
// the owner asked for the hero. Each plays once when it scrolls into view and ends on its payoff,
// which is also its poster and reduced-motion still. Every Elise line comes from cli-output.ts.

// One size for all three, so the pictures line up down the page. A whole desktop window stays
// landscape (at least 1.25 wide to 1 tall): 836 by 668 here, 326 by 260 at phone width.
const SIZE = { width: 900, height: 732, compact: { below: 560, width: 358, height: 292 } } as const;

/* ---- a terminal transcript ---- */

// `you` is the person typing to the coding agent ("›"), `cmd` a shell command ("$"), `agent` the
// coding agent's prose, `out` a program's output, `note` a shell comment ("#") that names the step.
// `gap` starts a block with a blank line.
type Kind = "you" | "cmd" | "agent" | "out" | "note";
type Line = {
  kind: Kind;
  text: string;
  gap?: boolean;
  /** Time after the line prints, ms. */
  hold?: number;
  /** A command that is pasted whole rather than typed. */
  paste?: boolean;
  mark?: string;
};

type Term = {
  /** Lines printed in full. */
  shown: number;
  /** Characters typed (you, cmd) or words streamed (agent) of the line being written, line `shown`. */
  part: number;
};

const words = (text: string) => text.split(" ").length;

function termScript(lines: Line[]) {
  return async (a: Act<Term>) => {
    await a.wait(600);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.mark) a.mark(line.mark);
      if ((line.kind === "cmd" || line.kind === "you") && !line.paste) {
        for (let n = 1; n <= line.text.length; n++) {
          a.put({ part: n });
          await a.wait(42);
        }
        await a.wait(350);
      } else if (line.kind === "agent") {
        for (let n = 1; n <= words(line.text); n++) {
          a.put({ part: n });
          await a.wait(55);
        }
      } else if (line.paste) {
        a.put({ part: line.text.length });
        await a.wait(500);
      }
      a.put({ shown: i + 1, part: 0 });
      await a.wait(line.hold ?? 90);
    }
    await a.wait(2000);
  };
}

function Transcript({ lines, s }: { lines: Line[]; s: Term }) {
  return (
    <div className="hx-log sx-log">
      {lines.map((line, i) => {
        const writing = i === s.shown && s.part > 0;
        const open = i < s.shown || writing;
        const sigil = line.kind === "you" ? "›" : line.kind === "cmd" ? "$" : line.kind === "note" ? "#" : null;
        const typed = line.kind === "you" || line.kind === "cmd";
        return (
          <Collapse key={i} open={open}>
            <div className={`hx-line hx-line--${line.kind}${line.gap ? " hx-gap" : ""}`}>
              {sigil && <span className="hx-sigil">{sigil}</span>}
              {line.kind === "agent" ? (
                <Stream text={line.text} count={writing ? s.part : words(line.text)} />
              ) : writing && typed ? (
                <>
                  {line.text.slice(0, s.part)}
                  <Caret still />
                </>
              ) : (
                line.text || " "
              )}
            </div>
          </Collapse>
        );
      })}
    </div>
  );
}

/* ---- 1. Install Elise and sign in ---- */

const out = (texts: string[], hold = 90): Line[] => texts.map((text) => ({ kind: "out", text, hold }));

const INSTALL_LINES: Line[] = [
  { kind: "cmd", text: INSTALL_COMMAND, paste: true, hold: 700, mark: "install" },
  { kind: "out", text: INSTALL_OUTPUT[0], hold: 1100 },
  ...out(INSTALL_OUTPUT.slice(1), 250),
  { kind: "cmd", text: LOGIN_COMMAND, gap: true, hold: 400, mark: "login" },
  ...out(LOGIN_PROMPT.slice(0, -1), 60),
  // The person approves this computer in the browser while the CLI waits.
  { kind: "out", text: LOGIN_PROMPT[LOGIN_PROMPT.length - 1], hold: 1800 },
  { kind: "out", text: LOGIN_DONE[0], hold: 250, mark: "approved" },
  ...out(LOGIN_DONE.slice(1), 250),
  { kind: "cmd", text: SKILL_COMMAND, gap: true, hold: 400, mark: "skill" },
  ...out(SKILL_OUTPUT, 70),
];

export function InstallStep() {
  return <TermStepView lines={INSTALL_LINES} title="~" />;
}

/* ---- 2. Tell your coding agent to scan ---- */

// The coding agent's lines are invented, as the section note says; the Elise lines are the hero's.

const SCAN_LINES: Line[] = [
  { kind: "you", text: ASK, hold: 450, mark: "ask" },
  { kind: "agent", text: ASK_REPLY, gap: true, hold: 900, mark: "reply" },
  { kind: "you", text: "yes", gap: true, hold: 500, mark: "yes" },
  { kind: "cmd", text: SCAN_COMMAND, gap: true, paste: true, hold: 450, mark: "scan" },
  ...out(SCAN_SUMMARY.slice(0, -1), 70),
  { kind: "out", text: SCAN_SUMMARY[SCAN_SUMMARY.length - 1], hold: 700 },
  { kind: "out", text: RUN_CLAIMED, hold: 500 },
  ...PHASE_LOG.map((text, i): Line => ({
    kind: "out",
    text,
    hold: i % 2 ? 300 : 900,
    mark: i === 0 ? "phases" : undefined,
  })),
  ...out(RUN_ENDED, 300),
  { kind: "out", text: SCAN_SUCCEEDED, hold: 300, mark: "succeeded" },
  { kind: "out", text: SCAN_CLOSING, hold: 200 },
];

export function ScanStep() {
  return <TermStepView lines={SCAN_LINES} title="notes-app" />;
}

function TermStepView({ lines, title }: { lines: Line[]; title: string }) {
  return (
    <Stage
      {...SIZE}
      initial={{ shown: 0, part: 0 }}
      poster={{ shown: lines.length, part: 0 }}
      script={termScript(lines)}
      play="once"
      tokens={DASHBOARD_LOOK}
      className="dl ed-card hx sx"
    >
      {(s) => (
        <Window chrome="terminal" lights="grey" title={title} className="sx-term">
          <Transcript lines={lines} s={s} />
        </Window>
      )}
    </Stage>
  );
}

/* ---- 3. It fixes, then Elise checks the fixes ---- */

// scan-fix-check.ts on the dashboard: each answer's title, note and tone, and the two orders.
const RESULTS: Record<FixAnswer, { word: string; title: string; note: string; tone: string }> = {
  still_there: {
    word: "still there",
    title: "Still there",
    note: "The flaw remains. Elise still lists it as open.",
    tone: "danger",
  },
  cant_tell: {
    word: "can't tell",
    title: "Can't tell",
    note: "Elise could not tell whether a fix is there. Treat it as still open.",
    tone: "warning",
  },
  fix_seen: {
    word: "fix seen",
    title: "Fix seen",
    note: "Code that stops the problem was found. Elise still lists it as open until a person records fixed.",
    tone: "success",
  },
};
const GROUP_ORDER: FixAnswer[] = ["still_there", "cant_tell", "fix_seen"];
const COUNT_ORDER: FixAnswer[] = ["fix_seen", "still_there", "cant_tell"];

const entriesOf = (answer: FixAnswer) =>
  FIX_ANSWERS.map((given, i) => ({ ...FINDINGS[i], ...given })).filter((entry) => entry.answer === answer);
const COUNTS = COUNT_ORDER.filter((key) => entriesOf(key).length > 0)
  .map((key) => `${entriesOf(key).length} ${RESULTS[key].word}`)
  .join(", ");
const GROUPS = GROUP_ORDER.filter((key) => entriesOf(key).length > 0);

const SEVERITY_TONE: Record<string, PillTone> = { critical: "critical", high: "high", medium: "medium", low: "low" };
// The dashboard's ScanFirstLink shows the first Scan's id cut to 8 characters.
const FIRST_SCAN = SCAN_ID.slice(0, 8);

type Fix = {
  done: boolean;
  /** The page has scrolled its header up under the breadcrumbs, so the whole card is in view. */
  scrolled: boolean;
  groups: number;
};

async function fixScript(a: Act<Fix>) {
  await a.wait(1200);
  a.mark("succeeded");
  a.put({ done: true });
  await a.wait(700);
  a.mark("scroll");
  a.put({ scrolled: true });
  await a.wait(700);
  for (let n = 1; n <= GROUPS.length; n++) {
    a.mark(`group-${n}`);
    a.put({ groups: n });
    await a.wait(900);
  }
  await a.wait(2400);
}

function FirstLink() {
  return (
    <>
      Fix check of Scan <span className="sx-firstlink">{FIRST_SCAN}</span>
    </>
  );
}

function Group({ answer, open, first }: { answer: FixAnswer; open: boolean; first: boolean }) {
  const result = RESULTS[answer];
  const entries = entriesOf(answer);
  return (
    <Collapse open={open}>
      <div className="sx-gap" data-first={first || undefined}>
        <div className="sx-group" data-tone={result.tone}>
          <div className="sx-group__head">
            <span className="sx-group__title">
              {answer === "cant_tell" && <TriangleAlert size={16} strokeWidth={1.5} />}
              <span>{result.title}</span>
              <Pill tone="outline">{entries.length}</Pill>
              <ChevronUp className="sx-group__chev" size={16} strokeWidth={1.5} />
            </span>
            <span className="sx-group__note">{result.note}</span>
          </div>
          <ul className="sx-group__rows">
            {entries.map((f) => (
              <li key={f.title} className="sx-row">
                {f.severity === "-" ? (
                  <Pill tone="outline">Not rated</Pill>
                ) : (
                  <Pill tone={SEVERITY_TONE[f.severity] ?? "neutral"} dot>
                    {f.severity[0].toUpperCase() + f.severity.slice(1)}
                  </Pill>
                )}
                <span className="sx-row__title">{f.title}</span>
                <span className="sx-row__file">{f.location}</span>
                <span className="sx-row__evidence">{f.evidence}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Collapse>
  );
}

export function FixCheckStep() {
  return (
    <Stage
      {...SIZE}
      initial={{ done: false, scrolled: false, groups: 0 }}
      poster={{ done: true, scrolled: true, groups: GROUPS.length }}
      script={fixScript}
      play="once"
      tokens={DASHBOARD_LOOK}
      className="dl ed-card rn hx sx"
    >
      {(s) => (
        <Window url="app.eliselab.com" className="ed-window sx-win" body={{ className: "ed-body" }}>
          <div className="dash sx-dash">
            <div className="dash-sky" aria-hidden />
            <div className="dash-col">
              {/* No breadcrumbs: the whole card has to fit a landscape window once the page scrolls. */}
              <div className="sx-page" data-scrolled={s.scrolled || undefined}>
                <div className="sx-head">
                  <h3 className="dash-title">
                    <span className="dt-owner">acme/</span>notes-app
                  </h3>
                  <span className="pg-meta">
                    <Swap id={s.done ? "done" : "run"}>
                      {s.done ? (
                        <Pill tone="success" dot>
                          Succeeded
                        </Pill>
                      ) : (
                        <Pill tone="info" dot pulse>
                          Running
                        </Pill>
                      )}
                    </Swap>
                    <span className="pg-chip hx-chip">
                      <GitBranch size={14} strokeWidth={1.5} />
                      <span className="dt-mono">{FIX_BRANCH}</span>
                    </span>
                    <span>
                      <Swap id={s.done ? "took" : "run"}>{s.done ? `Took ${FIX_TOOK}` : "Running for 4m 12s"}</Swap>
                    </span>
                    <span className="sx-wide-only" aria-hidden>
                      ·
                    </span>
                    <span className="sx-wide-only">
                      Commit <span className="dt-mono">{FIX_COMMIT}</span>
                    </span>
                  </span>
                  {/* Until the Scan succeeds, the header names the first Scan; then the card does. */}
                  <Collapse open={!s.done}>
                    <span className="sx-firstline">
                      <FirstLink />
                    </span>
                  </Collapse>
                </div>
                <Collapse open={!s.done}>
                  <div className="sx-next">
                    <div className="sx-alert">
                      <LoaderCircle className="sx-spin" size={16} strokeWidth={1.5} />
                      <span className="sx-alert__text">
                        <span className="sx-alert__title">Scanning.</span>
                        <span>
                          A scan usually takes a few minutes. This page updates by itself. You can leave and come back.
                        </span>
                      </span>
                    </div>
                  </div>
                </Collapse>
                <Collapse open={s.done}>
                  <div className="sx-next">
                    <Card
                      className="sx-groups-card"
                      title="Fix check"
                      sub={
                        <>
                          <FirstLink />: {COUNTS}.
                          <span className="sx-groups-card__note">
                            This fix check did not look for new problems: run an ordinary Scan before you ship. Record a
                            problem as fixed yourself, after the merge.
                          </span>
                        </>
                      }
                    >
                      <div className="sx-groups">
                        {GROUPS.map((answer, i) => (
                          <Group key={answer} answer={answer} open={s.groups > i} first={i === 0} />
                        ))}
                      </div>
                    </Card>
                  </div>
                </Collapse>
              </div>
            </div>
          </div>
        </Window>
      )}
    </Stage>
  );
}

/* ---- How it works in one terminal (2026-12-20) ---- */

// The three steps of the section in one terminal, each opened by a shell comment that is the
// step's own words (STEPS in site.ts): `elise login`, then the coding agent asked to scan, then the
// coding agent's fixes and `elise diff` on the fix check. It plays once when it scrolls into view;
// the poster is the whole transcript. The window sits whole inside its stage, as the other step
// pictures do. The coding agent's prose is invented; every Elise line comes from cli-output.ts.
const HOW_SIZE = { width: 984, height: 816, compact: { below: 560, width: 358, height: 440 } } as const;

const plain = (text: string) => text.replaceAll("`", "");
const FOUND_REPLY = "6 findings: 1 critical, 2 high and 3 that need a person to check. Fix the critical and high ones?";
const FIX_REPLY = "Fixed on elise-fix/k7m2p9x4w and pushed. Elise checked the fixes:";

const HOW_LINES: Line[] = [
  { kind: "note", text: plain(STEPS.items[0]), hold: 500, mark: "step-1" },
  { kind: "cmd", text: LOGIN_COMMAND, hold: 400 },
  { kind: "out", text: LOGIN_PROMPT[0], hold: 60 },
  { kind: "out", text: LOGIN_PROMPT[1], hold: 60 },
  // The person approves this computer in the browser while the CLI waits.
  { kind: "out", text: LOGIN_PROMPT[3], hold: 1400 },
  { kind: "out", text: LOGIN_DONE[0], hold: 700 },
  { kind: "note", text: plain(STEPS.items[1]), gap: true, hold: 500, mark: "step-2" },
  { kind: "you", text: ASK, hold: 400 },
  { kind: "agent", text: ASK_REPLY, hold: 600 },
  { kind: "you", text: "yes", hold: 400 },
  { kind: "cmd", text: SCAN_COMMAND, paste: true, hold: 500 },
  { kind: "out", text: SCAN_SUMMARY[SCAN_SUMMARY.length - 2], hold: 1200 },
  { kind: "out", text: SCAN_CLOSING, hold: 500 },
  { kind: "agent", text: FOUND_REPLY, hold: 700 },
  { kind: "note", text: plain(STEPS.items[2]), gap: true, hold: 500, mark: "step-3" },
  { kind: "you", text: "yes", hold: 500 },
  { kind: "agent", text: FIX_REPLY, hold: 500 },
  { kind: "cmd", text: DIFF_COMMAND, paste: true, hold: 400 },
  ...FIX_CHECK_OUTPUT.map((text, i): Line => ({ kind: "out", text, hold: i === 0 ? 300 : 120 })),
];

// Step 3's small picture: what `elise finding` prints, so the coding agent sees where the fix goes.
// A still, in the same terminal window as the picture above.
const RAIL_SIZE = { width: 520, height: 440 } as const;

export function FindingRailPicture() {
  return (
    <Stage {...RAIL_SIZE} tokens={DASHBOARD_LOOK} className="dl ed-card hx sx">
      {() => (
        <Window chrome="terminal" lights="grey" title="notes-app" className="sx-term sx-term--rail">
          <div className="hx-log sx-log">
            <div className="hx-line hx-line--cmd">
              <span className="hx-sigil">$</span>
              {FINDING_COMMAND}
            </div>
            {FINDING_RAIL.map((rail, i) => (
              <div key={i} className="hx-line hx-line--out hx-line--rail">
                {rail.tone ? (
                  <>
                    <span className={`hx-rail-${rail.tone}`}>{rail.text.slice(0, rail.toned)}</span>
                    {rail.text.slice(rail.toned)}
                  </>
                ) : (
                  rail.text || " "
                )}
              </div>
            ))}
          </div>
        </Window>
      )}
    </Stage>
  );
}

export function HowItWorksTerminal() {
  return (
    <Stage
      {...HOW_SIZE}
      initial={{ shown: 0, part: 0 }}
      poster={{ shown: HOW_LINES.length, part: 0 }}
      script={termScript(HOW_LINES)}
      play="once"
      tokens={DASHBOARD_LOOK}
      className="dl ed-card hx sx"
    >
      {(s) => (
        <Window chrome="terminal" lights="grey" title="notes-app" className="sx-term sx-term--how">
          <Transcript lines={HOW_LINES} s={s} />
        </Window>
      )}
    </Stage>
  );
}
