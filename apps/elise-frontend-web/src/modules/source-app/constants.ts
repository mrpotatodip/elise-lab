import { SOURCE_REPO_CHECK_MAX_CAP_USD } from "@repo/contracts/elise";

export const SOURCE_APP_POWER = "company:source_app:create";

export const SOURCE_PULL_POLL_MS = 10_000;

export const SOURCE_CAP_HELP_ID = "source-cap-help";

export const SOURCE_CHECK_CAP_ERROR = `Enter an amount from $1 to $${SOURCE_REPO_CHECK_MAX_CAP_USD}, like 12 or 7.50.`;

export const SOURCE_PULL_COPY = {
  hint: "Elise scans what this pull request changes and posts the result on TanStack Source.",
  fork: (headRepo: string) =>
    `The code comes from ${headRepo}, a fork. Elise does not scan forks, because a fork controls its own branches.`,
  headUnknown: "Source did not say where the code comes from, so Elise cannot scan it.",
  draft: "This pull request is a draft.",
  noScan: "This pull request has not been scanned yet.",
  onSource: "View on TanStack Source",
  openScan: "Open Scan",
  scan: "Scan",
  again: "Scan again",
  starting: "Starting",
  againTitle: "Scan this pull request again?",
  againHint:
    "The Scan runs on your Runner and can cost up to the Budget cap set for this repository. It replaces the current result.",
  cancel: "Cancel",
  notOwner: "Only the owner of this check's Runner can start a Scan here.",
  checkOff: "The check is off for this repository, or its Runner was removed.",
  back: "Go to Elise",
  forbiddenTitle: "Your role can't open this check",
  forbiddenHint: "Ask an admin of the account to change your role.",
  missingTitle: "No check for this pull request",
  missingHint: "The pull request may be closed, or its repository has no check turned on.",
  missingAction: "Go to TanStack Source settings",
} as const;

type CheckRunner = { name: string; createdByName?: string | null };

export const SOURCE_APP_COPY = {
  name: "TanStack Source",
  summary: "Scan each pull request on your Runner and post the result.",
  manage: "Manage",
  setUp: "Set up",
  installed: "Installed",
  notInstalled: "Not installed",
  statusUnknown: "We couldn't read which repositories are checked.",
  description:
    "Turn the check on for a repository. Each pull request then gets a Scan on your Runner, and the result shows on TanStack Source.",
  installAction: "Install on TanStack Source",
  installAnother: "Add another install",
  noSlug: "The install link is not available right now. Contact support and we will help you install the app.",
  noneTitle: "Install the Elise app",
  noneHint:
    "Choose the repositories on TanStack Source, then come back here to turn on their checks. Elise keeps only the install ID and asks for no read access to your code.",
  uninstallHint: "To remove an install, uninstall the Elise app on TanStack Source.",
  removedTitle: "Past installs",
  setupTitle: "Connect the TanStack Source app",
  setupHint: (account: string) => `The install will belong to ${account} in Elise.`,
  connect: (account: string) => `Connect to ${account}`,
  connecting: "Connecting",
  doneTitle: "The app is connected",
  doneHint: "Next, turn on the pull request check for your repositories.",
  doneAction: "Choose repositories",
  missingTitle: "This link can't be used",
  missingHint: "Start again from the install page. A setup code works once and only for ten minutes.",
  missingAction: "Go to TanStack Source settings",
  noRepos: "This install has no repositories yet. Add one to the Elise app on TanStack Source.",
  reposFailed: "We couldn't read the repositories of this install.",
  tryAgain: "Try again",
  runnerLabel: "Runner",
  capLabel: "Budget cap per Scan",
  capHint: `Each Scan stops at its Budget cap, from $1 to $${SOURCE_REPO_CHECK_MAX_CAP_USD}.`,
  noRunner: "The check runs on a Runner of yours, and none is connected.",
  connectRunner: "Connect a Runner",
  runnerStopped: (name: string) => `${name} is not running, so new pull requests are not scanned.`,
  othersCheck: (runner: CheckRunner | undefined, cap: string) => {
    if (!runner) return `Runs on another person's Runner, up to $${cap} per Scan. Only they can change it.`;
    const owner = runner.createdByName ? `${runner.createdByName}'s Runner` : "another person's Runner";
    return `Runs on ${runner.name}, ${owner}, up to $${cap} per Scan. Only they can change it.`;
  },
  checkOn: "On",
  checkOff: "Off",
  checkOffHint: "This check was turned off, or its Runner was removed.",
  turnOn: "Turn on",
  save: "Save changes",
  saving: "Saving",
  turnOff: "Turn off",
  turningOff: "Turning off",
  turnOffHint: "New pull requests in this repository will no longer be scanned. You can turn the check on again.",
  keepOn: "Keep it on",
} as const;
