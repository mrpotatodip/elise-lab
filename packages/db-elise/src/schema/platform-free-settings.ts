import { sql } from "drizzle-orm";
import { boolean, check, integer, pgTable, timestamp } from "drizzle-orm/pg-core";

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
