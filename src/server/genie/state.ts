import type { Db } from "../db.ts";

export interface Option { id: string; name: string; price: number; restaurant: string }
export interface State {
  diet?: "veg" | "jain" | "eggetarian";
  allergens: string[];
  maxTotal?: number;
  maxEta?: number;
  pending?: { confirmation_id: string; total: number; high: boolean; acked: boolean };
  replace?: { dish_id: string; quantity: number; name: string };
  question?: string; // the message we asked a clarifying question about
  lastDish?: string;
  options?: Option[];
  wantQty?: number;
}
export const freshState = (): State => ({ allergens: [] });

export async function loadState(db: Db, userId: number): Promise<State> {
  const [row] = await db.query<{ state: State }>("SELECT state FROM chat_state WHERE user_id=$1", [userId]);
  return row ? { ...freshState(), ...row.state } : freshState();
}
export const saveState = (db: Db, userId: number, s: State) => db.query(
  "INSERT INTO chat_state (user_id,state) VALUES ($1,$2) ON CONFLICT (user_id) DO UPDATE SET state=$2", [userId, JSON.stringify(s)]);
