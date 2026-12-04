import { describe, expect, it } from "vitest";
import { teamPeopleCap } from "#/modules/team/utils/team-people-cap";

const ENDED = {
  key: "runner",
  label: "Business",
  monthlyPriceUsd: 35,
  includedCreditUsd: 0,
  carryCapUsd: null,
  keySource: "account" as const,
  scanAllowance: null,
  maxMembers: 20,
};

const FREE = { scanLimit: 3, scansLeft: 3, resetsAt: "2027-01-01T00:00:00.000Z" };

describe("teamPeopleCap", () => {
  it.each([
    ["an ended plan on Free", { plan: ENDED, free: FREE }, { max: 1, onFree: true }],
    ["a paid plan", { plan: ENDED }, { max: 20, onFree: false }],
    ["an account with no plan and no Free", { plan: null }, { max: null, onFree: false }],
  ] as const)("reads %s", (_name, plan, cap) => {
    expect(teamPeopleCap(plan)).toEqual(cap);
  });
});
