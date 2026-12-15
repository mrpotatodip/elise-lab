import { sql } from "drizzle-orm";
import { check, index, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { RUNNER_JOB_STATE_VALUES, type RunnerJobStateValue } from "@repo/contracts/elise";
import { tenantProjects } from "./tenant-projects";
import { tenantRunners } from "./tenant-runners";
import { tenants } from "./tenant";

const inList = (values: readonly string[]) => sql.raw(values.map((value) => `'${value}'`).join(", "));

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
    reason: text("reason"),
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
    uqActivePerProject: uniqueIndex("uq_scan_cross_check_jobs_active_project")
      .on(t.projectId)
      .where(sql`${t.state} in ('queued', 'claimed')`),
  }),
);

export type TCrossCheckRunnerJob = typeof crossCheckRunnerJobs.$inferSelect;
