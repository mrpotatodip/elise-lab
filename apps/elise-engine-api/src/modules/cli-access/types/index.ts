import type { CliAccessScope } from "@repo/contracts/elise";

export type CliAccessIdentity = {
  id: string;
  userId: string;
  accountId: string;
  scope: CliAccessScope;
  mayRecordDecisions: boolean;
};

export type CliCaller = Pick<CliAccessIdentity, "id" | "accountId" | "mayRecordDecisions">;

export type NewCliAccess = {
  tenantId: string;
  personId: string;
  name: string;
  scope: CliAccessScope;
  mayRecordDecisions: boolean;
  tokenHash: string;
  approvedAt: Date;
};
