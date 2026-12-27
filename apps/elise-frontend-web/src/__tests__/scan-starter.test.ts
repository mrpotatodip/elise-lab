import { describe, expect, it } from "vitest";
import type { ScanStatus } from "#/modules/scan/schemas";
import { scanStarterFact, scanStarterInList, scanStarterInStatus } from "#/modules/scan/utils";

type Start = Pick<ScanStatus, "startChannel" | "startedBy" | "runner">;
const runner = (ownerName?: string | null): Start["runner"] => ({
  id: "11111111-1111-4111-8111-111111111111",
  name: "Box",
  ownerName,
});

const cases: { title: string; scan: Start; status: string | null; list: string | null; fact: string | null }[] = [
  {
    title: "a dashboard Scan",
    scan: { startChannel: "dashboard", startedBy: { name: "Ana Cruz" } },
    status: "by Ana Cruz",
    list: "by Ana Cruz",
    fact: "Ana Cruz, from the dashboard",
  },
  {
    title: "a CLI Scan",
    scan: { startChannel: "cli", startedBy: { name: "Ana Cruz" } },
    status: "by Ana Cruz",
    list: "by Ana Cruz",
    fact: "Ana Cruz, from the CLI",
  },
  {
    title: "a CLI Scan whose starter has no name",
    scan: { startChannel: "cli", startedBy: { name: null } },
    status: "by a team member",
    list: "by a team member",
    fact: "a team member, from the CLI",
  },
  {
    title: "a pull request Scan on a named Runner",
    scan: { startChannel: "pull_request", startedBy: null, runner: runner("Ana Cruz") },
    status: "by a pull request, on Ana Cruz's Runner",
    list: "by a pull request",
    fact: "A pull request",
  },
  {
    title: "a pull request Scan whose Runner owner has no name",
    scan: { startChannel: "pull_request", startedBy: null, runner: runner(null) },
    status: "by a pull request, on a team member's Runner",
    list: "by a pull request",
    fact: "A pull request",
  },
  { title: "a Scan with no Start channel", scan: {}, status: null, list: null, fact: null },
  {
    title: "an old Scan with null fields",
    scan: { startChannel: null, startedBy: null },
    status: null,
    list: null,
    fact: null,
  },
];

describe("who started a Scan, as the dashboard words it", () => {
  it.each(cases)("$title", ({ scan, status, list, fact }) => {
    expect([scanStarterInStatus(scan), scanStarterInList(scan), scanStarterFact(scan)]).toEqual([status, list, fact]);
  });
});
