import { createHash, randomBytes } from "node:crypto";
import type { Db } from "../db.ts";
import { type Dish, getDish, getRestaurant, isRestaurantOpen, publicRestaurant, type Restaurant } from "./catalog.ts";
import { type Constraints, dishAllergens, tighten, violations } from "./constraints.ts";
import { AppError } from "./errors.ts";
import { getProfile, type Profile } from "./profile.ts";
import { safeText } from "./sanitize.ts";
import { config } from "../config.ts";

export interface Extra { diet?: string | null; allergens?: string[] | null }
export interface Guest { name: string; diet: string; allergens: string[] }
type Row = Dish & { item_id: number; quantity: number; for_name: string; for_diet: string | null; for_allergens: string[] | null };

const rows = (db: Pick<Db, "query">, userId: number) => db.query<Row>(
  `SELECT d.*, c.id AS item_id, c.quantity, c.for_name, c.for_diet, c.for_allergens
   FROM cart_items c JOIN dishes d ON d.id = c.dish_id WHERE c.user_id = $1 ORDER BY c.id`, [userId]);

/** Guest items are checked against the guest's needs; everything else against the account holder's. */
const constraintsFor = (row: Row, p: Profile, extra?: Extra): Constraints =>
  row.for_name ? { diet: (row.for_diet ?? "nonveg") as Constraints["diet"], allergens: row.for_allergens ?? [] } : tighten(p, extra);

export async function viewCart(db: Db, userId: number, extra?: Extra) {
  const p = await getProfile(db, userId);
  const [cart] = await db.query<{ restaurant_id: string | null; share_code: string | null }>("SELECT * FROM carts WHERE user_id=$1", [userId]);
  const items = await rows(db, userId);
  const restaurant = items.length && cart?.restaurant_id ? publicRestaurant(await getRestaurant(db, cart.restaurant_id), p) : null;
  const total = items.reduce((s, i) => s + i.price * i.quantity, 0);
  const warnings: string[] = [];
  if (total > p.budget) warnings.push(`Total ₹${total} is above your default budget of ₹${p.budget}.`);
  if (total > config.highValueThreshold) warnings.push(`Total is above ₹${config.highValueThreshold}; a second confirmation is needed.`);
  if (restaurant && !restaurant.is_open) warnings.push("This restaurant is closed right now.");
  return {
    restaurant: restaurant && { id: restaurant.id, name: restaurant.name, is_open: restaurant.is_open },
    items: items.map((i) => ({
      dish_id: i.id, name: safeText(i.name), quantity: i.quantity, price: i.price, line_total: i.price * i.quantity,
      veg_type: i.veg_type, spice_level: i.spice_level, allergens: dishAllergens(i), for_name: i.for_name,
    })),
    total,
    eta_minutes: restaurant ? Math.max(...items.map((i) => i.prep_minutes)) + restaurant.travel_minutes : null,
    delivery_address: p.address,
    budget: p.budget,
    share_code: cart?.share_code ?? null,
    warnings,
  };
}
export type CartView = Awaited<ReturnType<typeof viewCart>>;

export interface AddInput {
  dish_id: string; quantity?: number; mode?: "add" | "set"; replace_cart?: boolean; extra?: Extra; guest?: Guest;
}

export async function addToCart(db: Db, userId: number, input: AddInput): Promise<CartView> {
  const { dish_id, quantity = 1, mode = "add", guest } = input;
  if (!Number.isInteger(quantity) || Math.abs(quantity) > 50) throw new AppError("BAD_QUANTITY", "Quantity must be a whole number up to 50");
  const p = await getProfile(db, userId);
  const dish = await getDish(db, dish_id);
  const forName = guest?.name ?? "";
  const [existing] = await db.query<{ quantity: number }>(
    "SELECT quantity FROM cart_items WHERE user_id=$1 AND dish_id=$2 AND for_name=$3", [userId, dish_id, forName]);
  const next = mode === "set" ? quantity : (existing?.quantity ?? 0) + quantity;

  if (next <= 0) {
    await db.query("DELETE FROM cart_items WHERE user_id=$1 AND dish_id=$2 AND for_name=$3", [userId, dish_id, forName]);
    return viewCart(db, userId);
  }
  if (next > 50) throw new AppError("BAD_QUANTITY", "At most 50 of one dish");

  // Removal is always allowed; everything that adds or keeps food is checked.
  const restaurant: Restaurant = await getRestaurant(db, dish.restaurant_id);
  if (!isRestaurantOpen(restaurant)) throw new AppError("RESTAURANT_CLOSED", `${restaurant.name} is closed and cannot take orders`, 409);
  if (restaurant.city !== p.city) throw new AppError("NOT_DELIVERABLE", `${restaurant.name} is in ${restaurant.city}; you are in ${p.city}`, 409);
  const c: Constraints = guest ? tighten({ diet: "nonveg", allergens: [] }, guest) : tighten(p, input.extra);
  const bad = violations(dish, c);
  if (bad.length) throw new AppError("CONSTRAINT_VIOLATION", `Not added: ${dish.name} ${bad.join(" and ")}`, 409);

  await db.tx(async (t) => {
    await t.query("INSERT INTO carts (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING", [userId]);
    const [cart] = await t.query<{ restaurant_id: string | null }>("SELECT restaurant_id FROM carts WHERE user_id=$1 FOR UPDATE", [userId]);
    const others = await t.query("SELECT 1 FROM cart_items WHERE user_id=$1 LIMIT 1", [userId]);
    if (others.length && cart.restaurant_id !== dish.restaurant_id) {
      if (!input.replace_cart || guest)
        throw new AppError("DIFFERENT_RESTAURANT", "Cart has items from another restaurant. Pass replace_cart=true to start over.", 409);
      await t.query("DELETE FROM cart_items WHERE user_id=$1", [userId]);
    }
    await t.query("UPDATE carts SET restaurant_id=$2 WHERE user_id=$1", [userId, dish.restaurant_id]);
    await t.query(
      `INSERT INTO cart_items (user_id,dish_id,quantity,for_name,for_diet,for_allergens) VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (user_id,dish_id,for_name) DO UPDATE SET quantity=$3, for_diet=$5, for_allergens=$6`,
      [userId, dish_id, next, forName, guest ? c.diet : null, guest ? c.allergens : null]);
  });
  return viewCart(db, userId);
}

export const clearCart = (db: Pick<Db, "query">, userId: number) => db.query("DELETE FROM cart_items WHERE user_id=$1", [userId]);

/** Fingerprint of exactly what the user was shown. Any change invalidates the confirmation. */
export const cartHash = (view: CartView) => createHash("sha256")
  .update(JSON.stringify([view.restaurant?.id, view.items.map((i) => [i.dish_id, i.quantity, i.price, i.for_name]), view.total, view.delivery_address]))
  .digest("hex");

/** Re-checks every line against current constraints (the profile may have changed since it was added). */
export async function assertCartSafe(db: Db, userId: number, extra?: Extra) {
  const p = await getProfile(db, userId);
  for (const row of await rows(db, userId)) {
    const bad = violations(row, constraintsFor(row, p, extra));
    if (bad.length) throw new AppError("CONSTRAINT_VIOLATION", `${row.name} ${bad.join(" and ")}. Remove it first.`, 409);
    const r = await getRestaurant(db, row.restaurant_id);
    if (!isRestaurantOpen(r)) throw new AppError("RESTAURANT_CLOSED", `${r.name} is closed and cannot take orders`, 409);
    if (r.city !== p.city) throw new AppError("NOT_DELIVERABLE", `${r.name} does not deliver to ${p.city}`, 409);
  }
}

export async function shareCode(db: Db, userId: number): Promise<string> {
  await db.query("INSERT INTO carts (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING", [userId]);
  const [c] = await db.query<{ share_code: string }>(
    "UPDATE carts SET share_code = COALESCE(share_code, $2) WHERE user_id=$1 RETURNING share_code",
    [userId, randomBytes(9).toString("base64url")]);
  return c.share_code;
}
