import type { AppDbType } from "#/lib/db-connection";

export type AuditDb = Pick<AppDbType, "insert">;

export type AuditAction =
  | "team.invite.created"
  | "team.invite.revoked"
  | "team.invite.accepted"
  | "team.owner_transfer.started"
  | "team.owner_transfer.replaced"
  | "team.owner_transfer.cancelled"
  | "team.owner_transfer.declined"
  | "team.owner_transfer.expired"
  | "team.owner_transfer.accepted"
  | "team.two_factor.reset"
  | "team.two_factor_requirement.set"
  | "two_factor.enabled"
  | "two_factor.replaced"
  | "two_factor.disabled"
  | "two_factor.locked"
  | "group.created"
  | "group.renamed"
  | "group.deleted"
  | "group.member.added"
  | "group.member.removed"
  | "project.created"
  | "project.renamed"
  | "project.deleted"
  | "repo.project.moved"
  | "repo.project.role.set"
  | "repo.project.role.cleared"
  | "cross_check.started"
  | "finding.triage.set"
  | "finding.risk.accepted"
  | "finding.comment.deleted"
  | "repo.removed"
  | "repo.renamed"
  | "repo.restored"
  | "usage.budget.updated"
  | "anthropic.key.set"
  | "anthropic.key.removed"
  | "runner.login.approve"
  | "runner.login.deny"
  | "cli_access.revoke"
  | "signals.switched";

export type AuditDetails = {
  name?: string;
  email?: string;
  role?: string | null;
  partyId?: string;
  fromPartyId?: string;
  toPartyId?: string;
  roleChanged?: boolean;
  groupIds?: string[];
  projectId?: string | null;
  reason?: "replaced" | "revoked";
  fingerprint?: string;
  status?: string;
  note?: string | null;
  acceptedUntil?: string | null;
  duplicateOf?: string | null;
  signalId?: string | null;
  monthlyBudgetUsd?: number | null;
  lastFour?: string;
  enabled?: boolean;
  required?: boolean;
  requestIp?: string;
  approverIp?: string;
  runScans?: boolean;
  cliScope?: string | null;
  mayRecordDecisions?: boolean;
};

export type AuditEntry = {
  actorPartyId: string | null;
  action: AuditAction;
  subjectId: string;
  tenantId: string;
  before?: AuditDetails;
  after?: AuditDetails;
};
