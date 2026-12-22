import { index, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { tenants } from "./tenant";

// -----
// An install of the Elise app on TanStack Source, tied to one
// Account by Source's one-time setup code. Only Source's install
// ID is stored. The app secret and the webhook secret are Worker
// secrets, and no token is kept. install_id is unique over all
// Accounts, so a second Account cannot take the same install.
// uninstalled_at is set by Source's `installation` webhook.
// -----
export const tenantSourceAppInstalls = pgTable(
  "tenant_source_app_installs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    installId: text("install_id").notNull(),
    uninstalledAt: timestamp("uninstalled_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    uqInstallId: uniqueIndex("uq_tenant_source_app_installs_install_id").on(t.installId),
    idxTenant: index("idx_tenant_source_app_installs_tenant_id").on(t.tenantId),
  }),
);

export type TTenantSourceAppInstall = typeof tenantSourceAppInstalls.$inferSelect;
