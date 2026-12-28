import type { AppTxDbType } from "#/lib/db-connection";
import type { Conflict, DbError, Forbidden, Invalid, NotFound, RateLimited } from "#/lib/effect-query";
import type { FreeSwitch } from "#/modules/billing";
import type { QueuedEmail, TeamInviteEmail } from "#/modules/email";

export type TeamFailure = Conflict | Forbidden | Invalid | NotFound | RateLimited | DbError;

// -----
// Invites
// -----
export type NewInvite = {
  env: FreeSwitch;
  tenantId: string;
  actorUserId: string;
  email: string;
  roleKey: string;
  groupIds: string[];
  tokenHash: string;
  now: Date;
  expiresAt: Date;
};

export type InviteMailer = {
  dashboardUrl: string;
  enqueue: (mail: TeamInviteEmail) => Promise<void>;
};

export type NoticeMailer = {
  dashboardUrl: string;
  enqueue: (mail: QueuedEmail) => Promise<void>;
};

export type AcceptInvite = {
  env: FreeSwitch;
  tokenHash: string;
  now: Date;
  signedInUserId: string | undefined;
  newLogin: { firstName: string; lastName: string; passwordHash: string } | undefined;
};

// -----
// Owner transfer
// -----
export type TransferTx = Parameters<Parameters<AppTxDbType["transaction"]>[0]>[0];
export type TransferFailure = NotFound | Invalid | Forbidden;
export type TransferOutcome<A> = { ok: true; value: A } | { ok: false; failure: TransferFailure };
