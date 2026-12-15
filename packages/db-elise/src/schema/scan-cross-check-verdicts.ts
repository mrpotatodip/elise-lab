import { sql } from "drizzle-orm";
import { check, foreignKey, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { CROSS_CHECK_VERDICT_VALUES, type CrossCheckCommit, type CrossCheckVerdictValue } from "@repo/contracts/elise";
import { scanRepos } from "./scans";
import { tenants } from "./tenant";

export const scanCrossCheckVerdicts = pgTable(
  "scan_cross_check_verdicts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    repoId: uuid("repo_id").notNull(),
    fingerprint: text("fingerprint").notNull(),
    fingerprintHmac: text("fingerprint_hmac"),
    verdict: text("verdict").$type<CrossCheckVerdictValue>().notNull(),
    citationsJson: text("citations_json").notNull(),
    note: text("note"),
    commitsJson: jsonb("commits_json").$type<CrossCheckCommit[]>().notNull(),
    judgedAt: timestamp("judged_at", { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    chkVerdict: check(
      "scan_cross_check_verdicts_verdict",
      sql`${t.verdict} in (${sql.raw(CROSS_CHECK_VERDICT_VALUES.map((value) => `'${value}'`).join(", "))})`,
    ),
    fkRepoTenant: foreignKey({
      name: "scan_cross_check_verdicts_repo_tenant_fk",
      columns: [t.repoId, t.tenantId],
      foreignColumns: [scanRepos.id, scanRepos.tenantId],
    }).onDelete("cascade"),
    uqFinding: uniqueIndex("uq_scan_cross_check_verdicts_finding").on(t.tenantId, t.repoId, t.fingerprint),
  }),
);

export type TScanCrossCheckVerdict = typeof scanCrossCheckVerdicts.$inferSelect;
