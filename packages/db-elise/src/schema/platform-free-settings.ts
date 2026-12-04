import { sql } from "drizzle-orm";
import { boolean, check, integer, pgTable, timestamp } from "drizzle-orm/pg-core";

// -----
// The operator's switches for Free, in the one row
// its migration writes. paused true makes an Account
// that has not finished a Scan choose a paid Plan
// first; the operator sets it with db:exec.
// alert_sent_at is when the one email about 100 Free
// Accounts was queued.
// -----
export const platformFreeSettings = pgTable(
  "platform_free_settings",
  {
    id: integer("id").primaryKey().default(1),
    paused: boolean("paused").notNull().default(false),
    alertSentAt: timestamp("alert_sent_at", { withTimezone: true }),
  },
  (t) => ({
    chkOneRow: check("platform_free_settings_one_row", sql`${t.id} = 1`),
  }),
);
