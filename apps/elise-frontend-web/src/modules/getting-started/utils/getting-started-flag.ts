export type GettingStartedFlag = "git-skipped" | "dismissed" | "demo-skipped";

export const gettingStartedFlagKey = (accountId: string, flag: GettingStartedFlag): string =>
  `elise:getting-started:${accountId}:${flag}`;
