import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "./schema";

// -----
// An in-memory Postgres with every migration applied, for
// tests of queries. Each call is a fresh database. The
// migrations seed the master roles and party types. The
// caller names the folder, so this file needs no Node types.
// The first call in a test file runs the migrations and keeps
// a copy of the data folder; later calls start from the copy.
// -----
const migrated = new Map<string, Promise<File | Blob>>();

const migrateOnce = (migrationsFolder: string) => {
  const known = migrated.get(migrationsFolder);
  if (known) return known;
  const made = (async () => {
    const client = new PGlite();
    await migrate(drizzle(client, { schema }), { migrationsFolder });
    const copy = await client.dumpDataDir("none");
    await client.close();
    return copy;
  })();
  migrated.set(migrationsFolder, made);
  made.catch(() => migrated.delete(migrationsFolder));
  return made;
};

export async function createTestDb(migrationsFolder: string) {
  const client = new PGlite({ loadDataDir: await migrateOnce(migrationsFolder) });
  const drizzled = drizzle(client, { schema });
  // -----
  // Neon's HTTP driver has db.batch: queries that run as one
  // transaction. pglite has one connection, so begin and
  // commit around the awaited queries do the same.
  // -----
  const batch = async (queries: PromiseLike<unknown>[]) => {
    await client.exec("begin");
    try {
      const results: unknown[] = [];
      for (const query of queries) results.push(await query);
      await client.exec("commit");
      return results;
    } catch (error) {
      await client.exec("rollback");
      throw error;
    }
  };
  const db = Object.assign(drizzled, { batch });
  return { db, close: () => client.close() };
}
