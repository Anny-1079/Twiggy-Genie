import { config } from "./config.ts";

export interface Db {
  query<T = any>(sql: string, params?: unknown[]): Promise<T[]>;
  exec(sql: string): Promise<void>;
  tx<T>(fn: (db: Pick<Db, "query">) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** Real Postgres when DATABASE_URL is set; embedded Postgres (PGlite) otherwise. Same SQL for both. */
export async function openDb(url = config.databaseUrl, dataDir = config.pgDataDir): Promise<Db> {
  if (url) {
    const { default: pg } = await import("pg");
    const pool = new pg.Pool({ connectionString: url, max: 10 });
    return {
      query: async (sql, params) => (await pool.query(sql, params as any[])).rows,
      exec: async (sql) => void (await pool.query(sql)),
      async tx(fn) {
        const client = await pool.connect();
        try {
          await client.query("BEGIN");
          const out = await fn({ query: async (s, p) => (await client.query(s, p as any[])).rows });
          await client.query("COMMIT");
          return out;
        } catch (e) {
          await client.query("ROLLBACK");
          throw e;
        } finally {
          client.release();
        }
      },
      close: () => pool.end(),
    };
  }
  const { PGlite } = await import("@electric-sql/pglite");
  const lite = new PGlite(dataDir === "memory" ? undefined : dataDir);
  await lite.waitReady;
  return {
    query: async (sql, params) => (await lite.query(sql, params as any[])).rows as any[],
    exec: async (sql) => void (await lite.exec(sql)),
    tx: (fn) => lite.transaction((t) => fn({ query: async (s, p) => (await t.query(s, p as any[])).rows as any[] })) as any,
    close: () => lite.close(),
  };
}
