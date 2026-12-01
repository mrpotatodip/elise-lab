import type { CliAccessScope } from "@repo/contracts/elise";

export type CliAccessIdentity = {
  id: string;
  userId: string;
  accountId: string;
  scope: CliAccessScope;
};

export type NewCliAccess = {
  tenantId: string;
  personId: string;
  name: string;
  scope: CliAccessScope;
  tokenHash: string;
  approvedAt: Date;
};
