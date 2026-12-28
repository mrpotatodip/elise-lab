export type TeamInviteEmail = {
  kind: "team-invite";
  inviteId?: string;
  to: string;
  accountName: string;
  inviterName: string;
  roleLabel: string;
  link: string;
  expiresAt: string;
};

export type PasswordResetEmail = {
  kind: "password-reset";
  to: string;
  link: string;
  expiresAt: string;
};

export type VerifyEmail = {
  kind: "verify-email";
  to: string;
  link: string;
  expiresAt: string;
};

export type AnthropicKeyChangedEmail = {
  kind: "anthropic-key-changed";
  to: string;
  change: "set" | "removed";
  accountName: string;
  actorName: string;
  changedAt: string;
  link: string;
};

export type PasswordResetDoneEmail = {
  kind: "password-reset-done";
  to: string;
  changedAt: string;
  link: string;
};

export type BudgetChangedEmail = {
  kind: "budget-changed";
  to: string;
  accountName: string;
  actorName: string;
  changedAt: string;
  previousBudgetUsd: number;
  budgetUsd: number;
  link: string;
};

export type RunnerNoticeEmail = {
  kind: "runner-added" | "runner-removed";
  to: string;
  accountId: string;
  runnerId: string;
  actorUserId: string;
  at: string;
  link: string;
};

export type RunnerNames = { runnerName: string; actorName: string; accountName: string };

export type TwoFactorNoticeEmail = {
  kind:
    | "two-factor-enabled"
    | "two-factor-disabled"
    | "authenticator-replaced"
    | "backup-codes-regenerated"
    | "backup-code-used";
  to: string;
  at: string;
  link: string;
};

export type TwoFactorResetEmail = {
  kind: "two-factor-reset";
  to: string;
  accountName: string;
  actorName: string;
  at: string;
  link: string;
};

export type TwoFactorRequirementEmail = {
  kind: "two-factor-requirement-changed";
  to: string;
  accountName: string;
  actorName: string;
  required: boolean;
  at: string;
  link: string;
};

export type FreeAccountsAlertEmail = {
  kind: "free-accounts-alert";
  to: string;
  accounts: number;
  link: string;
};

export type QueuedEmail =
  | FreeAccountsAlertEmail
  | TeamInviteEmail
  | VerifyEmail
  | PasswordResetEmail
  | PasswordResetDoneEmail
  | AnthropicKeyChangedEmail
  | BudgetChangedEmail
  | RunnerNoticeEmail
  | TwoFactorNoticeEmail
  | TwoFactorResetEmail
  | TwoFactorRequirementEmail;

export type LegacyInviteEmail = Omit<TeamInviteEmail, "kind">;

export type QueueBody = QueuedEmail | LegacyInviteEmail;

export type RecordInviteStatus = (inviteId: string, status: "sent" | "failed") => Promise<void>;

export type RetryRule = "backoff" | "long-wait" | "drop";
