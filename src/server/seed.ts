import { readFileSync } from "node:fs";
import type { Db } from "./db.ts";
import { SCHEMA } from "./schema.ts";

const load = (f: string) => JSON.parse(readFileSync(new URL(`../../data/${f}`, import.meta.url), "utf8"));

/** Creates tables and loads the Twiggy dataset. Safe to run on every boot. */
export async function migrateAndSeed(db: Db): Promise<void> {
  await db.exec(SCHEMA);
  const [{ n }] = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM dishes");
  if (n >= 3000) return;
  const insert = async (table: string, cols: string[], rows: any[]) => {
    for (let i = 0; i < rows.length; i += 200) {
      const chunk = rows.slice(i, i + 200);
      const values = chunk.map((_, r) => `(${cols.map((_, c) => `$${r * cols.length + c + 1}`).join(",")})`).join(",");
      await db.query(
        `INSERT INTO ${table} (${cols.join(",")}) VALUES ${values} ON CONFLICT (id) DO NOTHING`,
        chunk.flatMap((row) => cols.map((c) => row[c])),
      );
    }
  };
  await insert("restaurants", ["id","name","city","cuisine","description","lat","lng","rating","open_hours","is_open","price_band"], load("restaurants.json"));
  await insert("dishes", ["id","restaurant_id","name","veg_type","jain_friendly","spice_level","allergens","price","prep_minutes","rating"], load("dishes.json"));
}
