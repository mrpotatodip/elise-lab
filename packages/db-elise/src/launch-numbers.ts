import { and, count, countDistinct, eq, inArray, notInArray, or, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { authUser, partyRoles, scans, tenants, tenantSubscriptions } from "./schema";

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

async function countLaunchNumbers(db: LaunchNumbersDb, own: string[]) {
  const mine = await findOwn(db, own);
  const [signups] = await db
    .select({ n: count() })
    .from(authUser)
    .where(and(eq(authUser.emailVerified, true), notInArray(authUser.partyId, mine.parties)));
  const week = sql`date_trunc('week', ${scans.createdAt} at time zone 'UTC')`;
  const scanned = await db
    .select({ weeks: countDistinct(week) })
    .from(scans)
    .where(and(eq(scans.status, "succeeded"), eq(scans.isDemo, false), notInArray(scans.tenantId, mine.accounts)))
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
  };
}

export const readLaunchNumbers = (db: LaunchNumbersDb, own: string[]) =>
  db.transaction((tx) => countLaunchNumbers(tx, own), { accessMode: "read only", isolationLevel: "repeatable read" });
