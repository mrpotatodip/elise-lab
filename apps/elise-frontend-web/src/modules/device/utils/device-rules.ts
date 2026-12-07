import { CLI_ADMIN_POWERS, hasAccessPower, type MeAccount } from "@repo/contracts/elise";
import { DEVICE_DASHBOARD_POWER, DEVICE_RUNNER_POWER, DEVICE_SUMMARY_POWER } from "../constants";
import type { DeviceAccount, DeviceChoices, DeviceCli, DevicePlans } from "../schemas";

const CLI_RANK = { none: 0, read: 1, start: 2, admin: 3 } satisfies Record<DeviceAccount["maxCli"], number>;

const maxCliOf = (powers: readonly string[]): DeviceAccount["maxCli"] => {
  if (CLI_ADMIN_POWERS.every((power) => hasAccessPower(powers, power))) return "admin";
  if (hasAccessPower(powers, DEVICE_DASHBOARD_POWER)) return "start";
  return hasAccessPower(powers, DEVICE_SUMMARY_POWER) ? "read" : "none";
};

// -----
// The Accounts the person may approve something in: where their Role holds
// the Runner Power or a read Power for the CLI. An engine that sends no
// powers lists nothing, so the page never offers what the engine refuses.
// -----
export const deviceAccounts = (accounts: readonly MeAccount[]): DeviceAccount[] =>
  accounts
    .map(({ id, name, powers }) => ({
      id,
      name,
      runScans: hasAccessPower(powers ?? [], DEVICE_RUNNER_POWER),
      maxCli: maxCliOf(powers ?? []),
    }))
    .filter((account) => account.runScans || account.maxCli !== "none");

export const devicePlans = (accounts: readonly MeAccount[]): DevicePlans => ({
  sessionAccountId: accounts[0]?.id ?? null,
  planAdminOf: accounts.filter(({ powers }) => hasAccessPower(powers ?? [], "company:plan:manage")).map(({ id }) => id),
});

export const deviceLimitNext = (plans: DevicePlans, accountId: string) => {
  if (!plans.planAdminOf.includes(accountId)) return "askAdmin" as const;
  return accountId === plans.sessionAccountId ? ("upgrade" as const) : ("none" as const);
};

export const mayChooseDecisions = (cli: DeviceCli): boolean => CLI_RANK[cli] >= CLI_RANK.start;

export const clampChoices = (
  limits: Pick<DeviceAccount, "runScans" | "maxCli">,
  asked: DeviceChoices,
): DeviceChoices => {
  const cli = CLI_RANK[asked.cli] > CLI_RANK[limits.maxCli] ? limits.maxCli : asked.cli;
  return {
    runScans: asked.runScans && limits.runScans,
    cli,
    mayRecordDecisions: asked.mayRecordDecisions && mayChooseDecisions(cli),
  };
};

export const approvalBody = (input: DeviceChoices & { userCode: string; name: string }) => ({
  userCode: input.userCode,
  name: input.name,
  runScans: input.runScans,
  cliScope: input.cli === "none" ? null : input.cli,
  mayRecordDecisions: input.mayRecordDecisions,
});

export const approvedMessage = (input: {
  name: string;
  accountName: string;
  runScans: boolean;
  cliScope: "read" | "start" | "admin" | null;
}): string => {
  const { name, accountName, runScans, cliScope } = input;
  if (!cliScope) return `${name} is now a Runner of ${accountName}.`;
  if (!runScans) return `${name} can now read Scans of ${accountName} from the Elise CLI.`;
  const what = cliScope === "admin" ? "manage" : cliScope === "start" ? "start and read" : "read";
  return `${name} is now a Runner of ${accountName}, and can ${what} Scans from the Elise CLI.`;
};

// -----
// One Account is chosen for the person. With several, the person picks:
// approving into the wrong one is worth one deliberate click.
// -----
export const preselectedAccountId = (accounts: readonly DeviceAccount[]): string =>
  accounts.length === 1 ? (accounts[0]?.id ?? "") : "";

// -----
// Denying needs an Account whose Role holds the Power, because the engine
// checks it and writes the Audit trail entry there. The one the person
// picked counts if it is listed; otherwise the first listed one.
// -----
export const denyAccountId = (accounts: readonly DeviceAccount[], picked: string): string =>
  accounts.find((account) => account.id === picked)?.id ?? accounts[0]?.id ?? "";

// -----
// The flag shows only when both IPs are known and differ. A request with
// no readable IP of the person's own flags nothing.
// -----
export const ipDiffers = (requestIp: string, yourIp: string | null): boolean =>
  yourIp !== null && yourIp !== "" && yourIp !== requestIp;

export const displayCode = (code: string): string => code.trim().toUpperCase();
