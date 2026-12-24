export const SOURCE_APP_POWER = "company:source_app:create";

export const SOURCE_PULL_COPY = {
  hint: "Elise checks this pull request on its owner's Runner. Only that Runner owner can start the Scan here.",
  fork: (headRepo: string) =>
    `The code comes from ${headRepo}, a fork. Elise does not scan forks, because a fork controls its own branches.`,
  headUnknown: "Source did not say where the code comes from, so Elise cannot scan it.",
  draft: "This pull request is a draft.",
  noScan: "No Scan yet.",
  openScan: "Open Scan",
  scan: "Scan",
  again: "Scan again",
  starting: "Starting",
  notOwner: "You are not the Runner owner of this check. Ask them to start the Scan.",
  checkOff: "The check is off for this repo, or its Runner was removed.",
  back: "Go to Elise",
} as const;

export const SOURCE_APP_COPY = {
  name: "TanStack Source",
  summary: "Scan each pull request on your Runner and post the result.",
  manage: "Manage",
  setUp: "Set up",
  notInstalled: "Not installed",
  title: "TanStack Source app",
  description:
    "Install the Elise app on TanStack Source to tie its repositories to this account. Elise keeps only the install ID and asks for no read access to your code.",
  installAction: "Install on TanStack Source",
  noSlug: "The install link is not set up yet. Set SOURCE_APP_SLUG for this dashboard to the app's slug.",
  none: "No installs yet.",
  installed: "Installed",
  removed: "Uninstalled",
  setupTitle: "Connect the TanStack Source app",
  setupHint: "Source sent you here to finish the install. Connect it to this account.",
  connect: "Connect to this account",
  connecting: "Connecting",
  doneTitle: "The app is connected",
  doneHint: "The install now shows on this account.",
  doneAction: "See the installs",
  missingTitle: "This link can't be used",
  missingHint: "Start again from the install page. A setup code works once and only for ten minutes.",
  missingAction: "Go to the installs",
  checksTitle: (installId: string) => `Pull request check, install ${installId}`,
  checksHint:
    "Turn it on for a repo and each pull request gets a Scan on the Runner you pick. Only you can turn on your own check. You or an admin can turn it off. The Budget cap is in dollars, at most 24.",
  noRepos: "No repositories in this install.",
  noRunner: "No connected Runner of yours",
  checkOn: "On",
  checkOff: "Off",
  checkOffHint: "Turned off, or its Runner was removed. Pick a Runner and turn it on again.",
  turnOn: "Turn on",
  save: "Save",
  turnOff: "Turn off",
} as const;
