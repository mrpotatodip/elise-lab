import { sql } from "drizzle-orm";
import { z } from "zod";
import { asTenant, type TestDb } from "#/__tests__/test-db";
import type { AppDeps } from "#/types/variables";

const LocksSchema = z.object({ rows: z.array(z.object({ lock: z.coerce.string() })) });

export const lockWatcher = (openDb: () => TestDb) => {
  const held: string[][] = [];
  const withTenant: AppDeps["withTenant"] = (_c, accountId, run) =>
    asTenant(openDb(), accountId, async (db) => {
      const result = await run(db);
      const locks = await db.execute(
        sql`select classid || ':' || objid as lock from pg_locks where locktype = 'advisory' order by 1`,
      );
      held.push(LocksSchema.parse(locks).rows.map((row) => row.lock));
      return result;
    });
  return { withTenant, held };
};
