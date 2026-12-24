import { RUNNER_OFFLINE_AFTER_MS, type RUNNER_STATE_COPY } from "../constants";
import type { CliAccess, Runner } from "../schemas";

export const runnerWhen = (iso: string, timeZone: string | undefined): string => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const text = new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone,
  }).format(date);
  return timeZone === "UTC" ? `${text} UTC` : text;
};

export const cliAccessDetail = (access: CliAccess, timeZone: string | undefined): string => {
  const approved = access.approvedByName
    ? `Approved by ${access.approvedByName}, ${runnerWhen(access.approvedAt, timeZone)}.`
    : `Approved ${runnerWhen(access.approvedAt, timeZone)}.`;
  const used = access.lastUsedAt === null ? "Not used yet." : `Last used ${runnerWhen(access.lastUsedAt, timeZone)}.`;
  return `${approved} ${used}`;
};

export const runnerShownState = (runner: Runner, nowMs: number): keyof typeof RUNNER_STATE_COPY => {
  if (runner.state !== "connected") return runner.state;
  const seenMs = runner.lastSeenAt === null ? Number.NaN : Date.parse(runner.lastSeenAt);
  return Number.isNaN(seenMs) || nowMs - seenMs > RUNNER_OFFLINE_AFTER_MS ? "offline" : "connected";
};

export const runnerPickable = (runner: Runner): boolean => runner.mine === true && runner.state === "connected";

export const runnerCanStart = (runner: Runner, nowMs: number): boolean =>
  runnerPickable(runner) && runnerShownState(runner, nowMs) === "connected";

export const runnerStartProblem = (runners: readonly Runner[], nowMs: number): string | null => {
  const mine = runners.filter(runnerPickable);
  if (mine.some((runner) => runnerCanStart(runner, nowMs))) return null;
  if (mine.length === 0) return "You have no Runner connected. Connect one to start a scan.";
  if (mine.length > 1)
    return "None of your Runners is running. Run elise run on one of those computers to start a scan.";
  return `${mine[0].name} is not running. Run elise run on that computer to start a scan.`;
};

// -----
// Who added the Runner. An older engine sends no name, and a
// person with no name on record gives null: then the line is
// left out rather than guessed.
// -----
export const runnerAddedBy = (runner: Runner): string | null =>
  runner.createdByName ? `Added by ${runner.createdByName}.` : null;

// -----
// The muted line under a Runner's name: what to do next, or
// when it was last seen. Only facts the engine sent.
// -----
export const runnerDetail = (runner: Runner, timeZone: string | undefined): string => {
  if (runner.state === "waiting" && runner.expiresAt !== null)
    return `Run elise pair with the code before ${runnerWhen(runner.expiresAt, timeZone)}.`;
  if (runner.state === "expired")
    return "The code ran out before the app used it. Remove this and add the computer again.";
  return runner.lastSeenAt === null ? "Not seen yet." : `Last seen ${runnerWhen(runner.lastSeenAt, timeZone)}.`;
};
