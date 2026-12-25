// Made-up answers for the reads that need a signed-in person: the engine answers the service token
// 401 there. The shapes are the response schemas in `@repo/contracts/elise`; the dashboard parses
// every answer, so a shape that fell behind shows as an error on the screen.
export const PERSON_ID = "1f5bd4ac-31c4-4b0a-9f0e-0a6d3f7f1b01";
const COLLEAGUE_ID = "1f5bd4ac-31c4-4b0a-9f0e-0a6d3f7f1b02";
const GROUP_ID = "1f5bd4ac-31c4-4b0a-9f0e-0a6d3f7f1b03";
const RUNNER_ID = "1f5bd4ac-31c4-4b0a-9f0e-0a6d3f7f1b04";
const DAY_MS = 86_400_000;

const day = (offset) => new Date(Date.now() + offset * DAY_MS).toISOString();
const owner = { partyId: PERSON_ID, name: "Screen Check", isCaller: true };
const team = {
  key: "team",
  label: "Team",
  monthlyPriceUsd: 12,
  yearlyPriceUsd: 120,
  includedCreditUsd: 0,
  maxMembers: 10,
};

const answers = {
  "/runners": () => [
    {
      id: RUNNER_ID,
      name: "Mac mini",
      state: "connected",
      createdAt: day(-20),
      expiresAt: null,
      pairedAt: day(-20),
      lastSeenAt: day(0),
      createdByName: "Screen Check",
      mine: true,
    },
  ],
  "/cli-access": () => [
    {
      id: RUNNER_ID,
      name: "Mac mini",
      scope: "start",
      approvedByName: "Screen Check",
      approvedAt: day(-5),
      lastUsedAt: day(-1),
    },
  ],
  "/team": () => ({
    owner,
    members: [
      {
        partyId: PERSON_ID,
        name: "Screen Check",
        email: "check@example.test",
        role: "tenant_admin",
        roleLabel: "Account admin",
        groupIds: [GROUP_ID],
        twoFactorEnabled: true,
      },
      {
        partyId: COLLEAGUE_ID,
        name: "Ada Lovelace",
        email: "ada@example.test",
        role: "member",
        roleLabel: "Member",
        groupIds: [],
        twoFactorEnabled: false,
      },
    ],
    invites: [],
  }),
  "/team/roles": () => [
    { key: "tenant_admin", label: "Account admin", description: "Manages people, billing and every repository." },
    { key: "member", label: "Member", description: "Starts Scans and decides on findings." },
  ],
  "/team/owner-transfer": () => ({ owner, ownerTransfer: null }),
  "/team/two-factor-requirement": () => ({ required: false }),
  "/groups": () => [{ id: GROUP_ID, name: "Security reviewers", memberIds: [PERSON_ID], createdAt: day(-9) }],
  "/usage/plan": () => ({
    plan: { ...team, carryCapUsd: null, keySource: "account", scanAllowance: null },
    status: "active",
    source: "stripe",
    interval: "month",
    currentPeriodEnd: day(12),
    cancelAtPeriodEnd: false,
    scans: 12,
    seats: { members: 2, pendingInvites: 0 },
    owner,
  }),
  "/usage/plan/offers": () => [team],
  "/findings/comments": () => ({ events: [] }),
  "/source-app/installs": () => ({ installs: [] }),
};

export const personAnswer = (path) => answers[path]?.();
