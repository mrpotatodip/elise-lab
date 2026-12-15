import { sql } from "drizzle-orm";
import { check, foreignKey, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { CROSS_CHECK_VERDICT_VALUES, type CrossCheckCommit, type CrossCheckVerdictValue } from "@repo/contracts/elise";
import { scanRepos } from "./scans";
import { tenants } from "./tenant";

// -----
// What a Cross-check said of one Finding (ADR 0038), kept per Repo
// and fingerprint like a decision, and only the latest one. A hint:
// it never changes a Finding, a decision or the Verdict. The
// citations (with their file names) and the note are Account text,
// so both are sealed (ADR 0018); the citations are one sealed JSON
// list. commits_json holds the commit of each Repo the check read.
// judged_at is when the verdict was last written, so a Scan made
// after it with another commit makes it out of date.
// -----
export const scanCrossCheckVerdicts = pgTable(
  "scan_cross_check_verdicts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    repoId: uuid("repo_id").notNull(),
    fingerprint: text("fingerprint").notNull(),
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
