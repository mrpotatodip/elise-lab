import { and, count, countDistinct, eq, inArray, isNotNull, notInArray, or, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { authUser, finishedScanSql, partyRoles, scans, tenants, tenantSubscriptions } from "./schema";

export type LaunchNumbersDb = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

async function findOwn(db: LaunchNumbersDb, own: string[]) {
  const values = own.map((value) => value.trim().toLowerCase());
  const logins = await db
    .select({ email: sql<string>`lower(${authUser.email})`, partyId: authUser.partyId })
    .from(authUser)
    .where(inArray(sql`lower(${authUser.email})`, values));
  const named = await db
    .select({ id: tenants.id })
    .from(tenants)
    .where(inArray(sql`${tenants.id}::text`, values));

  const found = new Set([...logins.map((login) => login.email), ...named.map((account) => account.id)]);
  const unknown = values.flatMap((value, index) => (found.has(value) ? [] : [index + 1]));
  if (unknown.length > 0) throw new Error(`--own values ${unknown.join(", ")} match no login email or Account ID`);

  const loginParties = logins.map((login) => login.partyId);
  const roles = await db
    .select({ accountId: partyRoles.tenantId, partyId: partyRoles.partyId })
    .from(partyRoles)
    .where(
      or(
        inArray(partyRoles.partyId, loginParties),
        inArray(
          partyRoles.tenantId,
          named.map((account) => account.id),
        ),
      ),
    );
  const accounts = new Set([
    ...named.map((account) => account.id),
    ...roles.flatMap((role) => (role.accountId ? [role.accountId] : [])),
  ]);
  const members = await db
    .select({ partyId: partyRoles.partyId })
    .from(partyRoles)
    .where(inArray(partyRoles.tenantId, [...accounts]));
  return { accounts: [...accounts], parties: [...new Set([...loginParties, ...members.map((row) => row.partyId)])] };
}

const FOUR_WEEKS_MS = 28 * 24 * 60 * 60 * 1000;

type StartRow = {
  tenantId: string;
  createdAt: Date;
  cli: boolean;
  hasHint: boolean;
  agentLike: boolean;
  fixCheck: boolean;
};

function summarizeStarts(rows: StartRow[]) {
  const firsts = new Map<string, Date>();
  for (const row of rows) {
    const first = firsts.get(row.tenantId);
    if (row.cli && row.agentLike && (!first || row.createdAt < first)) firsts.set(row.tenantId, row.createdAt);
  }
  return {
    cli: rows.filter((row) => row.cli).length,
    cliWithoutHint: rows.filter((row) => row.cli && !row.hasHint).length,
    agentLike: rows.filter((row) => row.cli && row.agentLike).length,
    agentAccounts: [...firsts.values()].map((date) => date.toISOString().slice(0, 10)).sort(),
    fixChecks: rows.filter((row) => row.fixCheck).length,
  };
}

// A Scan with no hint is never an agent's. A terminal-less Scan or a known agent name is.
async function countStarts(db: LaunchNumbersDb, accounts: string[], now: Date) {
  const hint = sql`${scans.startHint}`;
  const rows: StartRow[] = await db
    .select({
      tenantId: scans.tenantId,
      createdAt: scans.createdAt,
      cli: sql<boolean>`${scans.startChannel} = 'cli'`,
      hasHint: sql<boolean>`${scans.startHint} is not null`,
      agentLike: sql<boolean>`coalesce((${hint}->>'terminal') = 'false' or (${hint}->>'agent') <> 'unknown', false)`,
      fixCheck: sql<boolean>`${scans.fixCheckOf} is not null`,
    })
    .from(scans)
    .where(
      and(
        eq(scans.isDemo, false),
        notInArray(scans.tenantId, accounts),
        or(eq(scans.startChannel, "cli"), isNotNull(scans.fixCheckOf)),
      ),
    );
  const since = new Date(now.getTime() - FOUR_WEEKS_MS);
  return {
    last4Weeks: summarizeStarts(rows.filter((row) => row.createdAt >= since)),
    total: summarizeStarts(rows),
  };
}

async function countLaunchNumbers(db: LaunchNumbersDb, own: string[], now: Date) {
  const mine = await findOwn(db, own);
  const [signups] = await db
    .select({ n: count() })
    .from(authUser)
    .where(and(eq(authUser.emailVerified, true), notInArray(authUser.partyId, mine.parties)));
  const week = sql`date_trunc('week', ${scans.createdAt} at time zone 'UTC')`;
  const scanned = await db
    .select({ weeks: countDistinct(week) })
    .from(scans)
    .where(and(finishedScanSql(), notInArray(scans.tenantId, mine.accounts)))
    .groupBy(scans.tenantId);
  const [paying] = await db
    .select({ n: count() })
    .from(tenantSubscriptions)
    .where(
      and(
        eq(tenantSubscriptions.source, "stripe"),
        inArray(tenantSubscriptions.status, ["active", "past_due"]),
        notInArray(tenantSubscriptions.tenantId, mine.accounts),
      ),
    );
  return {
    signups: signups.n,
    finishedAScan: scanned.length,
    scannedInALaterWeek: scanned.filter((account) => account.weeks > 1).length,
    paying: paying.n,
    ownAccountsLeftOut: mine.accounts.length,
    starts: await countStarts(db, mine.accounts, now),
  };
}

export const readLaunchNumbers = (db: LaunchNumbersDb, own: string[], now = new Date()) =>
  db.transaction((tx) => countLaunchNumbers(tx, own, now), {
    accessMode: "read only",
    isolationLevel: "repeatable read",
  });
