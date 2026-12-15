import { sql } from "drizzle-orm";
import { check, index, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { OWNER_TRANSFER_RESOLUTION_VALUES, type OwnerTransferResolutionValue } from "@repo/contracts/elise";
import { partyPersons } from "./party";
import { tenants } from "./tenant";

const inList = (values: readonly string[]) => sql.raw(values.map((value) => `'${value}'`).join(", "));

// -----
// A transfer of the Account owner (ADR 0041). At most one is waiting
// for each Tenant: a row with no resolution. Ending it sets the
// resolution and the time; the rows stay as history.
// -----
export const tenantOwnerTransfers = pgTable(
  "tenant_owner_transfers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    fromPartyId: uuid("from_party_id")
      .notNull()
      .references(() => partyPersons.partyId, { onDelete: "restrict" }),
    toPartyId: uuid("to_party_id")
      .notNull()
      .references(() => partyPersons.partyId, { onDelete: "restrict" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    resolution: text("resolution").$type<OwnerTransferResolutionValue>(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    uqWaiting: uniqueIndex("uq_tenant_owner_transfers_waiting")
      .on(t.tenantId)
      .where(sql`${t.resolution} is null`),
    chkResolution: check(
      "tenant_owner_transfers_resolution",
      sql`${t.resolution} is null or ${t.resolution} in (${inList(OWNER_TRANSFER_RESOLUTION_VALUES)})`,
    ),
    idxTenant: index("idx_tenant_owner_transfers_tenant_id").on(t.tenantId),
  }),
);

export type TTenantOwnerTransfer = typeof tenantOwnerTransfers.$inferSelect;
