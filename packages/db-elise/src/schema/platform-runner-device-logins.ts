import { sql } from "drizzle-orm";
import { boolean, check, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import {
  CLI_ACCESS_SCOPE_VALUES,
  RUNNER_LOGIN_STATE_VALUES,
  type CliAccessScopeValue,
  type RunnerLoginStateValue,
} from "@repo/contracts/elise";
import { partyPersons } from "./party";
import { tenantRunners } from "./tenant-runners";
import { tenants } from "./tenant";

const inList = (values: readonly string[]) => sql.raw(values.map((value) => `'${value}'`).join(", "));

// -----
// A Runner login from the terminal, from start until collected. It
// has no Account until a member approves it, so it sits outside
// per-Account row-level security, like enroll and claim. Only the
// hashes of the two codes are stored. Approving fills the Account,
// the Runner row (made with no token), the approver and the approver's
// IP; the first check after that makes the token and marks it collected.
// Each check stamps last_checked_at, and one that comes sooner than
// check_interval_seconds adds 5 seconds to it (RFC 8628 slow_down).
// -----
export const platformRunnerDeviceLogins = pgTable(
  "platform_runner_device_logins",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userCodeHash: text("user_code_hash").notNull(),
    deviceCodeHash: text("device_code_hash").notNull(),
    suggestedName: text("suggested_name").notNull(),
    os: text("os").notNull(),
    cpu: text("cpu").notNull(),
    runnerVersion: text("runner_version").notNull(),
    requestIp: text("request_ip").notNull(),
    state: text("state").$type<RunnerLoginStateValue>().notNull().default("pending"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }),
    runnerId: uuid("runner_id").references(() => tenantRunners.id, { onDelete: "cascade" }),
    approvedBy: uuid("approved_by").references(() => partyPersons.partyId, { onDelete: "restrict" }),
    approverIp: text("approver_ip"),
    // -----
    // The approval's choices: whether a Runner is connected, the CLI
    // access scope to give (null: none) and whether that access may
    // record decisions. approved_name is the name the member chose,
    // for the CLI access made when the login is collected.
    // -----
    runScans: boolean("run_scans").notNull().default(true),
    cliScope: text("cli_scope").$type<CliAccessScopeValue>(),
    cliMayRecordDecisions: boolean("cli_may_record_decisions").notNull().default(false),
    approvedName: text("approved_name"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    collectedAt: timestamp("collected_at", { withTimezone: true }),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
    checkIntervalSeconds: integer("check_interval_seconds").notNull().default(5),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    uqUserCodeHash: uniqueIndex("uq_platform_runner_device_logins_user_code_hash").on(t.userCodeHash),
    uqDeviceCodeHash: uniqueIndex("uq_platform_runner_device_logins_device_code_hash").on(t.deviceCodeHash),
    chkState: check("platform_runner_device_logins_state", sql`${t.state} in (${inList(RUNNER_LOGIN_STATE_VALUES)})`),
    chkCliScope: check(
      "platform_runner_device_logins_cli_scope",
      sql`${t.cliScope} is null or ${t.cliScope} in (${inList(CLI_ACCESS_SCOPE_VALUES)})`,
    ),
    idxExpires: index("idx_platform_runner_device_logins_expires_at").on(t.expiresAt),
  }),
);

export type TPlatformRunnerDeviceLogin = typeof platformRunnerDeviceLogins.$inferSelect;
