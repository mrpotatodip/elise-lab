import type { FindingSeverityValue } from "@repo/contracts/elise";
import type { PullCardButton, PullStatusState } from "#/modules/source-app/types";
import { isUnprovenAboveLow } from "./pull-status";
import type { ScannedFinding } from "./introduced-findings";

export const PULL_CARD_KEY = "elise-check";
export const PULL_CARD_TITLE = "Elise pull request check";

export type PullCardInput = {
  state: PullStatusState | null;
  text: string;
  introduced: readonly ScannedFinding[] | null;
  scanId: string | null;
  offerScan?: boolean;
  dashboardUrl: string;
  install: string;
  repo: string;
  prNumber: number;
};

const SEVERITIES: readonly FindingSeverityValue[] = ["critical", "high", "medium", "low", "informational"];
const STATE_LABEL = { pending: "Pending", success: "Passed", failure: "Failed" } satisfies Record<
  PullStatusState,
  string
>;

const countsOf = (introduced: readonly ScannedFinding[]): string => {
  const parts: string[] = [];
  for (const severity of SEVERITIES) {
    const count = introduced.filter((f) => f.status === "confirmed" && f.severity === severity).length;
    if (count > 0) parts.push(`${count} ${severity}`);
  }
  const unproven = introduced.filter(isUnprovenAboveLow).length;
  if (unproven > 0) parts.push(`${unproven} unproven above low, waiting for a decision`);
  return parts.length > 0 ? parts.join(", ") : "nothing";
};

export const pullPageUrl = ({
  dashboardUrl,
  install,
  repo,
  prNumber,
}: Pick<PullCardInput, "dashboardUrl" | "install" | "repo" | "prNumber">): string =>
  `${dashboardUrl}/source-app/pull?${new URLSearchParams({ install, repo, pr: String(prNumber) }).toString()}`;

export type PullCardBody = { markdown: string; buttons: PullCardButton[] };

export const pullCardOf = (input: PullCardInput): PullCardBody => {
  const lead = input.state === null ? input.text : `**${STATE_LABEL[input.state]}.** ${input.text}`;
  const markdown =
    input.introduced === null ? lead : `${lead}\n\nIntroduced by this pull request: ${countsOf(input.introduced)}.`;
  const buttons: PullCardButton[] = [];
  if (input.scanId !== null)
    buttons.push({ id: "open-scan", label: "Open Scan", url: `${input.dashboardUrl}/scans/${input.scanId}` });
  if (input.offerScan !== false)
    buttons.push({
      id: "scan",
      label: input.scanId === null ? "Scan" : "Scan again",
      url: pullPageUrl(input),
    });
  return { markdown, buttons };
};
