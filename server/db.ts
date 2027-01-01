import path from "node:path";
import { drizzle as pgDrizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { migrate as pgMigrate } from "drizzle-orm/node-postgres/migrator";
import { drizzle as liteDrizzle } from "drizzle-orm/pglite";
import { migrate as liteMigrate } from "drizzle-orm/pglite/migrator";
import * as schema from "@shared/schema";
import { config } from "./config";

export type Database = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
export type Conn = Database | Tx;

export let db: Database;
let closeDb: () => Promise<void> = async () => {};

/**
 * DATABASE_URL uses a real PostgreSQL server. Without it, the same schema runs in an embedded
 * PostgreSQL stored under DATA_DIR, so a washing-station laptop needs nothing else installed.
 */
export async function openDb(options: { memory?: boolean } = {}): Promise<Database> {
  const migrationsFolder = path.resolve("migrations");
  if (config.databaseUrl && !options.memory) {
    const { default: pg } = await import("pg");
    const pool = new pg.Pool({ connectionString: config.databaseUrl });
    db = pgDrizzle(pool, { schema });
    await pgMigrate(db, { migrationsFolder });
    closeDb = () => pool.end();
  } else {
    const { PGlite } = await import("@electric-sql/pglite");
    const client = new PGlite(options.memory ? undefined : path.join(config.dataDir, "db"));
    const lite = liteDrizzle(client, { schema });
    await liteMigrate(lite, { migrationsFolder });
    db = lite as unknown as Database; // same query builder, different driver
    closeDb = () => client.close();
  }
  return db;
}

export const shutdownDb = () => closeDb();
