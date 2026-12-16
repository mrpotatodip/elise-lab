import { ApproveRunnerLoginBodySchema, CLI_ADMIN_POWERS, type MeAccount } from "@repo/contracts/elise";
import { describe, expect, it } from "vitest";
import { DEVICE_COPY } from "#/modules/device/constants";
import { approvalBody, approvedMessage, clampChoices, deviceAccounts, deviceLimitNext } from "#/modules/device/utils";

const account = (id: string, name: string, powers: string[]): MeAccount => ({
  id,
  name,
  slug: name,
  role: "member",
  roleLabel: "Member",
  powers,
});

const ADMIN = account("11111111-1111-4111-8111-111111111111", "Acme", [
  "company:runners:create",
  "company:dashboard:read",
]);
const WATCHER = account("22222222-2222-4222-8222-222222222222", "Beta", ["company:summary:read"]);
const NOTHING = account("33333333-3333-4333-8333-333333333333", "Gamma", ["company:team:members:read"]);

describe("what each Account lets this login approve", () => {
  it("offers Runner and read and start where the Role holds the Powers", () => {
    expect(deviceAccounts([ADMIN])).toEqual([{ id: ADMIN.id, name: "Acme", runScans: true, maxCli: "start" }]);
  });

  it("offers admin only where the Role holds every admin Power", () => {
    const manager = account("44444444-4444-4444-8444-444444444444", "Delta", [...CLI_ADMIN_POWERS]);
    const almost = account("55555555-5555-4555-8555-555555555555", "Eps", CLI_ADMIN_POWERS.slice(0, -1));
    expect(deviceAccounts([manager, almost]).map(({ maxCli }) => maxCli)).toEqual(["admin", "start"]);
  });

  it("gives a Watcher read only and no Runner", () => {
    expect(deviceAccounts([WATCHER])).toEqual([{ id: WATCHER.id, name: "Beta", runScans: false, maxCli: "read" }]);
  });

  it("leaves out an Account that allows neither choice", () => {
    expect(deviceAccounts([NOTHING])).toEqual([]);
  });
});

describe("what a Free limit refusal offers", () => {
  it.each([
    ["the upgrade for an admin of the dashboard's own Account", "here", "upgrade"],
    ["to ask the owner where the person cannot manage the plan", "member", "askOwner"],
    ["nothing for an admin of another Account, which checkout would not reach", "elsewhere", "none"],
  ] as const)("offers %s", (_name, picked, next) => {
    const plans = { sessionAccountId: "here", planAdminOf: ["here", "elsewhere"] };

    expect(deviceLimitNext(plans, picked)).toBe(next);
  });
});

describe("what the page sends", () => {
  it.each([
    { runScans: true, cli: "none" as const, cliScope: null },
    { runScans: true, cli: "read" as const, cliScope: "read" },
    { runScans: false, cli: "start" as const, cliScope: "start" },
  ])("runScans $runScans and CLI $cli sends cliScope $cliScope", ({ runScans, cli, cliScope }) => {
    const body = approvalBody({ userCode: "K7QM-4TXD", name: "Build box", runScans, cli, mayRecordDecisions: false });
    expect(ApproveRunnerLoginBodySchema.parse(body)).toEqual({
      userCode: "K7QM-4TXD",
      name: "Build box",
      runScans,
      cliScope,
      mayRecordDecisions: false,
    });
  });

  it("sends the choice to record decisions when the person made it", () => {
    const choices = { runScans: false, cli: "start" as const, mayRecordDecisions: true };

    const body = approvalBody({ userCode: "K7QM-4TXD", name: "Build box", ...choices });

    expect(ApproveRunnerLoginBodySchema.parse(body).mayRecordDecisions).toBe(true);
  });

  it.each([
    { maxCli: "admin" as const, cli: "admin" as const, kept: true },
    { maxCli: "start" as const, cli: "start" as const, kept: true },
    { maxCli: "start" as const, cli: "read" as const, kept: false },
    { maxCli: "start" as const, cli: "none" as const, kept: false },
    { maxCli: "read" as const, cli: "start" as const, kept: false },
  ])("keeps the decisions choice for CLI $cli up to $maxCli: $kept", ({ maxCli, cli, kept }) => {
    const sent = clampChoices({ runScans: true, maxCli }, { runScans: true, cli, mayRecordDecisions: true });

    expect(sent.mayRecordDecisions).toBe(kept);
  });

  it.each([
    {
      limits: { runScans: false, maxCli: "read" as const },
      asked: { runScans: true, cli: "start" as const },
      sent: { runScans: false, cli: "read" },
    },
    {
      limits: { runScans: true, maxCli: "none" as const },
      asked: { runScans: true, cli: "read" as const },
      sent: { runScans: true, cli: "none" },
    },
    {
      limits: { runScans: true, maxCli: "start" as const },
      asked: { runScans: true, cli: "admin" as const },
      sent: { runScans: true, cli: "start" },
    },
    {
      limits: { runScans: true, maxCli: "read" as const },
      asked: { runScans: true, cli: "admin" as const },
      sent: { runScans: true, cli: "read" },
    },
    {
      limits: { runScans: true, maxCli: "none" as const },
      asked: { runScans: true, cli: "admin" as const },
      sent: { runScans: true, cli: "none" },
    },
    {
      limits: { runScans: true, maxCli: "admin" as const },
      asked: { runScans: true, cli: "admin" as const },
      sent: { runScans: true, cli: "admin" },
    },
  ])("clamps $asked to what the Account allows", ({ limits, asked, sent }) => {
    expect(clampChoices(limits, { ...asked, mayRecordDecisions: false })).toEqual({
      ...sent,
      mayRecordDecisions: false,
    });
  });
});

describe("what the page says", () => {
  it("offers the two choices in the words of the glossary", () => {
    expect([DEVICE_COPY.runScansLabel, DEVICE_COPY.cliLegend, DEVICE_COPY.cliRead, DEVICE_COPY.cliStart]).toEqual([
      "Run Scans on this computer",
      "Start and read Scans from this CLI",
      "Read only",
      "Read and start",
    ]);
  });

  it.each([
    { runScans: true, cliScope: null, text: "Build box is now a Runner of Acme." },
    { runScans: false, cliScope: "read" as const, text: "Build box can now read Scans of Acme from the Elise CLI." },
    {
      runScans: true,
      cliScope: "start" as const,
      text: "Build box is now a Runner of Acme, and can start and read Scans from the Elise CLI.",
    },
  ])("says $text", ({ runScans, cliScope, text }) => {
    expect(approvedMessage({ name: "Build box", accountName: "Acme", runScans, cliScope })).toBe(text);
  });
});
