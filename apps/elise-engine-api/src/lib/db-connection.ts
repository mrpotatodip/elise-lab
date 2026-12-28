import { createDb, createPoolDb, createTenantDb } from "@repo/db-elise/client";
import type * as schema from "@repo/db-elise/schema";
import { sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

export type DbConnectType = ReturnType<typeof createDb>;
export type PoolDbType = ReturnType<typeof createPoolDb>["db"];

export const dbConnect = (url: string): DbConnectType => createDb(url);

export const poolConnect = (url: string) => createPoolDb(url);

export type TenantDbType = Parameters<Parameters<ReturnType<typeof createTenantDb>["db"]["transaction"]>[0]>[0];

export type AppDbType = Pick<
  PgDatabase<PgQueryResultHKT, typeof schema>,
  "select" | "selectDistinct" | "selectDistinctOn" | "insert" | "update" | "delete" | "$with" | "with"
>;

export type AppTxDbType = AppDbType & Pick<PgDatabase<PgQueryResultHKT, typeof schema>, "transaction">;

export type LockDbType = Pick<PgDatabase<PgQueryResultHKT, typeof schema>, "execute">;

export const withTenant = async <T>(
  connectionString: string,
  waitUntil: (promise: Promise<unknown>) => void,
  accountId: string,
  run: (db: TenantDbType) => Promise<T>,
): Promise<T> => {
  const { db, connect, close } = createTenantDb(connectionString);
  try {
    await connect();
    return await db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.tenant_id', ${accountId}, true)`);
      return run(tx);
    });
  } finally {
    waitUntil(close());
  }
};

export const withPool = async <T>(
  url: string,
  waitUntil: (promise: Promise<unknown>) => void,
  run: (db: PoolDbType) => Promise<T>,
): Promise<T> => {
  const { db, close } = poolConnect(url);
  try {
    return await run(db);
  } finally {
    waitUntil(close());
  }
};
