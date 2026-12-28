import {
  boolean,
  foreignKey,
  index,
  integer,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { scans } from "./scans";
import { tenantRunners } from "./tenant-runners";
import { tenants } from "./tenant";

// -----
// The pull request check of one repo of a Source install (spec #1150).
// A Runner owner turns it on and names the Runner that pays; owner_user_id
// is that person. The check is on while `enabled` is true and the Runner
// is not revoked. budget_cap_usd is the Budget cap of every pull request
// Scan of the repo.
// -----
export const tenantSourceRepoChecks = pgTable(
  "tenant_source_repo_checks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    installId: text("install_id").notNull(),
    repo: text("repo").notNull(),
    runnerId: uuid("runner_id")
      .notNull()
      .references(() => tenantRunners.id, { onDelete: "cascade" }),
    ownerUserId: text("owner_user_id").notNull(),
    budgetCapUsd: numeric("budget_cap_usd", { precision: 10, scale: 2 }).notNull().default("24.00"),
    enabled: boolean("enabled").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    uqRepo: uniqueIndex("uq_tenant_source_repo_checks_repo").on(t.tenantId, t.installId, t.repo),
    idxRunner: index("idx_tenant_source_repo_checks_runner_id").on(t.runnerId),
  }),
);

// -----
// The diff Scan a pull request started. One row for each head commit and
// base branch of a pull request: the unique key is what makes a webhook
// delivered twice start one Scan. scan_id is empty only while the Scan is
// being started. The newest row of a pull request is the one whose
// status counts.
// -----
export const tenantSourcePullScans = pgTable(
  "tenant_source_pull_scans",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    installId: text("install_id").notNull(),
    repo: text("repo").notNull(),
    prNumber: integer("pr_number").notNull(),
    headSha: text("head_sha").notNull(),
    baseRef: text("base_ref").notNull(),
    scanId: text("scan_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    uqPullHead: uniqueIndex("uq_tenant_source_pull_scans_head").on(
      t.installId,
      t.repo,
      t.prNumber,
      t.headSha,
      t.baseRef,
    ),
    idxPull: index("idx_tenant_source_pull_scans_pull").on(t.installId, t.repo, t.prNumber),
    idxScan: index("idx_tenant_source_pull_scans_scan_id").on(t.scanId),
    fkScanTenant: foreignKey({
      name: "tenant_source_pull_scans_scan_tenant_fk",
      columns: [t.scanId, t.tenantId],
      foreignColumns: [scans.id, scans.tenantId],
    }).onDelete("cascade"),
  }),
);

// -----
// A pull request of a repo with the check on, as the last webhook said it:
// the head, the base and where the head lives. The Elise page behind the
// card's buttons starts a Scan from this row, so a link carries no head
// of its own. head_repo is empty when the payload did not say; same_repo is
// true only when it said the head is in the base repository. Kept and marked
// closed when the pull request closes, so a late or repeated delivery starts
// nothing; only reopened clears the mark. base_checked_at and
// status_checked_at say when a cron last took the pull request: each run
// takes a limited number, the longest unchecked first.
// -----
export const tenantSourcePulls = pgTable(
  "tenant_source_pulls",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    installId: text("install_id").notNull(),
    repo: text("repo").notNull(),
    prNumber: integer("pr_number").notNull(),
    headSha: text("head_sha").notNull(),
    headRef: text("head_ref").notNull(),
    baseRef: text("base_ref").notNull(),
    headRepo: text("head_repo"),
    sameRepo: boolean("same_repo").notNull(),
    draft: boolean("draft").notNull().default(false),
    closed: boolean("closed").notNull().default(false),
    baseCheckedAt: timestamp("base_checked_at", { withTimezone: true }),
    statusCheckedAt: timestamp("status_checked_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    uqPull: uniqueIndex("uq_tenant_source_pulls_pull").on(t.tenantId, t.installId, t.repo, t.prNumber),
  }),
);

export type TTenantSourceRepoCheck = typeof tenantSourceRepoChecks.$inferSelect;
export type TTenantSourcePullScan = typeof tenantSourcePullScans.$inferSelect;
export type TTenantSourcePull = typeof tenantSourcePulls.$inferSelect;
