import { index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { platformMasterPlans } from "./platform-master-plans";
import { tenants } from "./tenant";

// -----
// One row for each paid Lifetime payment (ADR 0020), keyed by its
// Stripe PaymentIntent. revoked_at is set while the payment is fully
// refunded or disputed. An Account holds a Lifetime while it has a row
// with no revoked_at, and each such Account takes one of the places.
// An Account can have two rows: it paid twice, and one is refunded by
// hand. The webhook rebuilds the tenant_subscriptions row from these,
// so a Plan change by hand (Solo to Business) updates plan_id here as
// well as there.
// -----
export const tenantLifetimePurchases = pgTable(
  "tenant_lifetime_purchases",
  {
    paymentIntentId: text("payment_intent_id").primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    planId: uuid("plan_id")
      .notNull()
      .references(() => platformMasterPlans.id, { onDelete: "restrict" }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (t) => ({
    idxTenant: index("idx_tenant_lifetime_purchases_tenant_id").on(t.tenantId),
  }),
);

export type TTenantLifetimePurchase = typeof tenantLifetimePurchases.$inferSelect;
