import { sql } from "drizzle-orm";
import { check, index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { RUNNER_JOB_STATE_VALUES, type RunnerJobStateValue } from "@repo/contracts/elise";
import { tenantProjects } from "./tenant-projects";
import { tenantRunners } from "./tenant-runners";
import { tenants } from "./tenant";

const inList = (values: readonly string[]) => sql.raw(values.map((value) => `'${value}'`).join(", "));

// -----
// The work a person's request for a Cross-check hands to a Runner
// (ADR 0038). It is not a Scan, so it has no scans row: id is its
// own handle. payload_json is the sealed job (the Project's Repos,
// their roles, their open Findings and the spend limit: Account
// text, ADR 0018), written when the request is accepted. The
// Runner claims it with one UPDATE (claimed) and sends the result
// to the Project's result route; that marks the job succeeded or
// failed. Only the Runner named in runner_id claims it.
// -----
export const crossCheckRunnerJobs = pgTable(
  "scan_cross_check_jobs",
  {
    id: text("id").primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => tenantProjects.id, { onDelete: "cascade" }),
    runnerId: uuid("runner_id")
      .notNull()
      .references(() => tenantRunners.id, { onDelete: "cascade" }),
    state: text("state").$type<RunnerJobStateValue>().notNull().default("queued"),
    payloadJson: text("payload_json").notNull(),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (t) => ({
    chkState: check("scan_cross_check_jobs_state", sql`${t.state} in (${inList(RUNNER_JOB_STATE_VALUES)})`),
    idxRunnerState: index("idx_scan_cross_check_jobs_runner_state").on(t.runnerId, t.state),
  }),
);

export type TCrossCheckRunnerJob = typeof crossCheckRunnerJobs.$inferSelect;
