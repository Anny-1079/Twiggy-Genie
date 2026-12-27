import { randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import { config } from "../config.ts";
import type { Db } from "../db.ts";
import { assertCartSafe, cartHash, clearCart, type Extra, viewCart } from "./cart.ts";
import { AppError } from "./errors.ts";
import { safeText } from "./sanitize.ts";

export const LIFECYCLE = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"] as const;
export const orderEvents = new EventEmitter();
orderEvents.setMaxListeners(0);

export interface PreviewInput extends Extra { max_total?: number; max_eta_minutes?: number }

export async function previewOrder(db: Db, userId: number, input: PreviewInput = {}) {
  const cart = await viewCart(db, userId);
  if (!cart.items.length) throw new AppError("EMPTY_CART", "Your cart is empty", 409);
  await assertCartSafe(db, userId, input);
  if (input.max_total !== undefined && cart.total > input.max_total)
    throw new AppError("OVER_BUDGET", `Total ₹${cart.total} is above the ₹${input.max_total} limit for this request`, 409);
  if (input.max_eta_minutes !== undefined && cart.eta_minutes! > input.max_eta_minutes)
    throw new AppError("TOO_SLOW", `ETA ${cart.eta_minutes} min is above the ${input.max_eta_minutes} min limit`, 409);
  const id = "cnf_" + randomBytes(16).toString("hex");
  const expires = new Date(Date.now() + config.confirmationTtlSeconds * 1000).toISOString();
  await db.query("INSERT INTO confirmations (id,user_id,cart_hash,total,constraints,expires_at) VALUES ($1,$2,$3,$4,$5,$6)",
    [id, userId, cartHash(cart), cart.total, JSON.stringify({ diet: input.diet ?? null, allergens: input.allergens ?? [] }), expires]);
  return {
    confirmation_id: id, expires_at: expires, restaurant: cart.restaurant!, items: cart.items, total: cart.total,
    eta_minutes: cart.eta_minutes!, delivery_address: cart.delivery_address,
    requires_high_value_confirmation: cart.total > config.highValueThreshold, warnings: cart.warnings,
  };
}
export type Preview = Awaited<ReturnType<typeof previewOrder>>;

/** The only way an order comes into existence. Needs a live, unused confirmation for the unchanged cart. */
export async function placeOrder(db: Db, userId: number, confirmationId: string, acknowledgeHighValue = false) {
  const [conf] = await db.query<any>("SELECT * FROM confirmations WHERE id=$1 AND user_id=$2", [confirmationId, userId]);
  if (!conf) throw new AppError("INVALID_CONFIRMATION", "Unknown confirmation id. Call preview_order first.", 409);
  if (conf.used_at) throw new AppError("CONFIRMATION_USED", "This confirmation was already used", 409);
  if (new Date(conf.expires_at).getTime() <= Date.now())
    throw new AppError("CONFIRMATION_EXPIRED", "Confirmation expired. Call preview_order again.", 409);
  const extra: Extra = typeof conf.constraints === "string" ? JSON.parse(conf.constraints) : conf.constraints;
  await assertCartSafe(db, userId, extra);
  const cart = await viewCart(db, userId);
  if (cartHash(cart) !== conf.cart_hash)
    throw new AppError("CART_CHANGED", "The cart or address changed after the preview. Call preview_order again.", 409);
  if (cart.total > config.highValueThreshold && !acknowledgeHighValue)
    throw new AppError("HIGH_VALUE_CONFIRMATION_REQUIRED",
      `Total ₹${cart.total} is above ₹${config.highValueThreshold}. Ask the user to confirm this amount again, then retry with acknowledge_high_value=true.`, 409);

  const orderId = "ord_" + randomBytes(8).toString("hex");
  await db.tx(async (t) => {
    // Atomic single use: two concurrent calls cannot both claim the confirmation.
    const claimed = await t.query("UPDATE confirmations SET used_at=now() WHERE id=$1 AND used_at IS NULL RETURNING id", [confirmationId]);
    if (!claimed.length) throw new AppError("CONFIRMATION_USED", "This confirmation was already used", 409);
    await t.query(`INSERT INTO orders (id,user_id,restaurant_id,total,status,address,eta_minutes,confirmation_id)
      VALUES ($1,$2,$3,$4,'PLACED',$5,$6,$7)`,
      [orderId, userId, cart.restaurant!.id, cart.total, cart.delivery_address, cart.eta_minutes, confirmationId]);
    for (const i of cart.items)
      await t.query("INSERT INTO order_items (order_id,dish_id,name,price,quantity,for_name) VALUES ($1,$2,$3,$4,$5,$6)",
        [orderId, i.dish_id, i.name, i.price, i.quantity, i.for_name]);
    await t.query("INSERT INTO order_events (order_id,status) VALUES ($1,'PLACED')", [orderId]);
    await clearCart(t, userId);
  });
  orderEvents.emit("status", { userId, order_id: orderId, status: "PLACED" });
  return getOrder(db, userId, orderId);
}

export async function getOrder(db: Db, userId: number, orderId?: string) {
  const [o] = await db.query<any>(
    `SELECT o.*, r.name AS restaurant_name FROM orders o JOIN restaurants r ON r.id=o.restaurant_id
     WHERE o.user_id=$1 AND ($2::text IS NULL OR o.id=$2) ORDER BY o.placed_at DESC LIMIT 1`, [userId, orderId ?? null]);
  if (!o) throw new AppError("ORDER_NOT_FOUND", orderId ? `No order ${orderId}` : "You have no orders yet", 404);
  const items = await db.query<any>("SELECT dish_id,name,price,quantity,for_name FROM order_items WHERE order_id=$1", [o.id]);
  const events = await db.query<any>("SELECT status, at FROM order_events WHERE order_id=$1 ORDER BY at", [o.id]);
  return {
    order_id: o.id as string, status: o.status as string,
    restaurant: { id: o.restaurant_id as string, name: safeText(o.restaurant_name) },
    items, total: o.total as number, eta_minutes: o.eta_minutes as number, delivery_address: o.address as string,
    placed_at: new Date(o.placed_at).toISOString(),
    timeline: events.map((e) => ({ status: e.status as string, at: new Date(e.at).toISOString() })),
  };
}
export type OrderView = Awaited<ReturnType<typeof getOrder>>;

export async function listOrders(db: Db, userId: number, limit = 10) {
  const ids = await db.query<{ id: string }>("SELECT id FROM orders WHERE user_id=$1 ORDER BY placed_at DESC LIMIT $2", [userId, limit]);
  return Promise.all(ids.map((o) => getOrder(db, userId, o.id)));
}

export async function cancelOrder(db: Db, userId: number, orderId: string) {
  await getOrder(db, userId, orderId);
  const done = await db.query(
    "UPDATE orders SET status='CANCELLED', updated_at=now() WHERE id=$1 AND user_id=$2 AND status IN ('PLACED','ACCEPTED') RETURNING id",
    [orderId, userId]);
  if (!done.length) throw new AppError("CANNOT_CANCEL", "Orders can only be cancelled before preparation starts", 409);
  await db.query("INSERT INTO order_events (order_id,status) VALUES ($1,'CANCELLED')", [orderId]);
  orderEvents.emit("status", { userId, order_id: orderId, status: "CANCELLED" });
  return getOrder(db, userId, orderId);
}

/** Advance every order that has spent SIM_STEP_SECONDS in its current state. */
export async function tickOrders(db: Db, stepSeconds = config.simStepSeconds) {
  for (let i = LIFECYCLE.length - 2; i >= 0; i--) {
    const moved = await db.query<{ id: string; user_id: number }>(
      `UPDATE orders SET status=$2, updated_at=now() WHERE status=$1 AND updated_at <= now() - make_interval(secs => $3)
       RETURNING id, user_id`, [LIFECYCLE[i], LIFECYCLE[i + 1], stepSeconds]);
    for (const o of moved) {
      await db.query("INSERT INTO order_events (order_id,status) VALUES ($1,$2)", [o.id, LIFECYCLE[i + 1]]);
      orderEvents.emit("status", { userId: o.user_id, order_id: o.id, status: LIFECYCLE[i + 1] });
    }
  }
}

export function startSimulator(db: Db) {
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try { await tickOrders(db); } catch (e) { console.error("simulator:", e); } finally { busy = false; }
  }, 1000);
  timer.unref();
  return () => clearInterval(timer);
}
