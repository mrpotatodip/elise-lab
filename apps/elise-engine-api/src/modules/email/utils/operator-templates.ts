import type { FreeAccountsAlertEmail } from "#/modules/email/types";
import { renderEmailLayout } from "./layout";

const pauseCommand = (paused: boolean) =>
  `pnpm -s --filter @repo/db-elise db:exec "update platform_free_settings set paused = ${paused}"`;

export const renderFreeAccountsAlert = (mail: FreeAccountsAlertEmail) =>
  renderEmailLayout({
    subject: `${mail.accounts} Free Accounts have finished a Scan on EliseLAB`,
    preheader: "Check what Free costs, and pause new Free Accounts if you need to.",
    heading: `${mail.accounts} Free Accounts`,
    intro: [
      {
        text: `${mail.accounts} Accounts on Free have finished a Scan. Check what they cost. While the pause is on, an Account that has not finished a Scan needs a paid plan for its first one.`,
      },
    ],
    facts: [
      { label: "Pause", value: pauseCommand(true) },
      { label: "Undo", value: pauseCommand(false) },
    ],
    button: { label: "Open the dashboard", url: mail.link },
    footer: "This email is sent once.",
  });
