export const SOURCE_APP_POWER = "company:source_app:create";

export const SOURCE_APP_COPY = {
  title: "TanStack Source app",
  description:
    "Install the Elise app on TanStack Source to tie its repositories to this account. Elise keeps only the install ID: it asks for no read access to your code.",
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
} as const;
