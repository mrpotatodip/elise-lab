import { eq } from "drizzle-orm";
import { accessAuditLog, authUser } from "@repo/db-elise";
import type { AppDbType } from "#/lib/db-connection";
import type { AuditDb, AuditEntry } from "#/modules/audit-trail/types";

export const insertAuditEntry = (db: AuditDb, entry: AuditEntry): Promise<void> =>
  db
    .insert(accessAuditLog)
    .values({
      actorPartyId: entry.actorPartyId,
      action: entry.action,
      subjectId: entry.subjectId,
      before: entry.before ?? null,
      after: { tenantId: entry.tenantId, ...entry.after },
    })
    .then(() => undefined);

export const actorPartyOf = (db: Pick<AppDbType, "select">, userId: string): Promise<string | null> =>
  db
    .select({ partyId: authUser.partyId })
    .from(authUser)
    .where(eq(authUser.id, userId))
    .then(([login]) => login?.partyId ?? null);
