import express, { type NextFunction, type Request, type Response, Router } from "express";
import { z } from "zod";
import { createEvalUser, issueToken, login, revokeKind, revokeToken, signup, userForToken } from "../auth.ts";
import { config } from "../config.ts";
import type { Db } from "../db.ts";
import { addToCart, shareCode, viewCart } from "../domain/cart.ts";
import { baseName, category, getMenu, getRestaurant, publicDish, publicRestaurant, search, type Dish } from "../domain/catalog.ts";
import { ALLERGENS, DIETS, normaliseAllergen, tighten } from "../domain/constraints.ts";
import { AppError } from "../domain/errors.ts";
import { CITIES, istHour } from "../domain/geo.ts";
import { cancelOrder, getOrder, listOrders, orderEvents, placeOrder, previewOrder } from "../domain/orders.ts";
import { getProfile, saveProfile } from "../domain/profile.ts";
import { safeText } from "../domain/sanitize.ts";
import { chat } from "../genie/agent.ts";

const DAY = 24 * 3600_000;

/** Small fixed-window limiter for endpoints that can be abused. */
function limit(max: number, windowMs: number, key: (req: Request) => string = (r) => r.ip ?? "?") {
  const hits = new Map<string, { n: number; reset: number }>();
  return (req: Request, _res: Response, next: NextFunction) => {
    const k = key(req), now = Date.now();
    if (hits.size > 10_000) hits.clear();
    const h = hits.get(k);
    if (!h || h.reset < now) hits.set(k, { n: 1, reset: now + windowMs });
    else if (++h.n > max) return next(new AppError("RATE_LIMITED", "Too many requests, please wait a minute", 429));
    next();
  };
}

export function apiRoutes(db: Db, selfUrl: () => string) {
  const api = Router();
  const num = z.coerce.number().optional();

  const setSession = async (res: Response, userId: number) => {
    res.cookie("tg_session", await issueToken(db, userId, "session"), {
      httpOnly: true, sameSite: "lax", secure: config.production, maxAge: 30 * DAY,
    });
  };

  // State-changing requests must be JSON, which cross-site forms cannot send.
  api.use((req, _res, next) => {
    if (!["GET", "HEAD"].includes(req.method) && !req.is("application/json") && Number(req.headers["content-length"] || 0) > 0)
      return next(new AppError("BAD_CONTENT_TYPE", "Send application/json", 415));
    next();
  });

  api.get("/health", (_req, res) => res.json({ ok: true, engine: config.llm.apiKey ? config.llm.model : "rules" }));
  api.get("/meta", (_req, res) => res.json({ cities: Object.keys(CITIES), allergens: ALLERGENS, diets: DIETS }));

  api.post("/auth/signup", limit(20, 60_000), async (req, res) => {
    const id = await signup(db, req.body);
    await setSession(res, id);
    res.status(201).json({ ok: true });
  });
  api.post("/auth/login", limit(10, 60_000), async (req, res) => {
    await setSession(res, await login(db, req.body));
    res.json({ ok: true });
  });
  api.post("/auth/logout", async (req, res) => {
    if (req.cookies.tg_session) await revokeToken(db, req.cookies.tg_session);
    res.clearCookie("tg_session").json({ ok: true });
  });

  if (config.enableEvalToken)
    api.post("/eval/token", limit(300, 60_000), async (req, res) => {
      res.json({ token: (await createEvalUser(db, req.body)).token });
    });

  /* Group ordering: possession of the share code is the permission. */
  const hostFor = async (code: string) => {
    const [c] = await db.query<{ user_id: number; restaurant_id: string | null; name: string }>(
      "SELECT c.user_id, c.restaurant_id, u.name FROM carts c JOIN users u ON u.id=c.user_id WHERE c.share_code=$1", [code]);
    if (!c) throw new AppError("BAD_LINK", "This group order link is not valid", 404);
    return c;
  };
  const guestInput = z.object({
    name: z.string().trim().regex(/^[\p{L}\p{M} .'-]{1,30}$/u, "Name: letters only, up to 30"),
    diet: z.enum(DIETS), allergens: z.array(z.string().transform(normaliseAllergen)).max(10).default([]),
  });
  api.get("/group/:code", limit(120, 60_000), async (req, res) => {
    const host = await hostFor(String(req.params.code));
    const cart = await viewCart(db, host.user_id);
    let menu = null;
    if (cart.restaurant) {
      const p = await getProfile(db, host.user_id);
      const q = z.object({ diet: z.enum(DIETS).default("nonveg"), allergens: z.string().default("") }).parse(req.query);
      const m = await getMenu(db, p, { diet: q.diet, allergens: q.allergens.split(",").filter(Boolean).map(normaliseAllergen) }, cart.restaurant.id);
      menu = m.dishes;
    }
    res.json({
      host: safeText(host.name), restaurant: cart.restaurant?.name ?? null, menu,
      items: cart.items.map((i) => ({ name: i.name, quantity: i.quantity, for_name: i.for_name || host.name, line_total: i.line_total })),
      total: cart.total,
    });
  });
  api.post("/group/:code/items", limit(30, 60_000), async (req, res) => {
    const host = await hostFor(String(req.params.code));
    const body = z.object({ guest: guestInput, dish_id: z.string(), quantity: z.number().int().min(-10).max(10) }).parse(req.body);
    const cart = await viewCart(db, host.user_id);
    if (!cart.restaurant) throw new AppError("EMPTY_CART", "The host needs to add the first item", 409);
    const [dish] = await db.query<Dish>("SELECT * FROM dishes WHERE id=$1 AND restaurant_id=$2", [body.dish_id, cart.restaurant.id]);
    if (!dish) throw new AppError("DISH_NOT_FOUND", "Pick a dish from this restaurant", 404);
    await addToCart(db, host.user_id, { dish_id: body.dish_id, quantity: body.quantity, guest: body.guest });
    orderEvents.emit("cart", { userId: host.user_id });
    res.json({ ok: true });
  });

  /* Everything below needs a signed-in user (session cookie, or a bearer token for API clients). */
  api.use(async (req, _res, next) => {
    const bearer = req.headers.authorization?.match(/^Bearer (.+)$/i)?.[1];
    const id = await userForToken(db, bearer ?? req.cookies.tg_session, bearer ? ["mcp", "session"] : ["session"]);
    if (!id) throw new AppError("UNAUTHENTICATED", "Please sign in", 401);
    req.userId = id;
    next();
  });
  const uid = (req: Request) => req.userId!;

  api.get("/me", async (req, res) => {
    const [u] = await db.query("SELECT email, name FROM users WHERE id=$1", [uid(req)]);
    res.json({ ...u, profile: await getProfile(db, uid(req)) });
  });
  api.put("/profile", async (req, res) => res.json(await saveProfile(db, uid(req), req.body)));
  api.post("/mcp-token", async (req, res) => {
    await revokeKind(db, uid(req), "mcp");
    res.json({ token: await issueToken(db, uid(req), "mcp", 24 * 30) });
  });

  api.get("/restaurants", async (req, res) => {
    const q = z.object({
      query: z.string().optional(), cuisine: z.string().optional(), dish_query: z.string().optional(),
      veg_only: z.enum(["true", "false"]).optional().transform((v) => v === "true"),
      max_price: num, min_rating: num, max_eta_minutes: num, sort: z.enum(["rating", "eta", "price"]).optional(), limit: num,
    }).parse(req.query);
    const p = await getProfile(db, uid(req));
    res.json({ restaurants: await search(db, p, p, q) });
  });
  api.get("/restaurants/:id/menu", async (req, res) => {
    const p = await getProfile(db, uid(req));
    res.json(await getMenu(db, p, p, String(req.params.id)));
  });

  api.get("/cart", async (req, res) => res.json(await viewCart(db, uid(req))));
  api.post("/cart/items", async (req, res) => {
    const body = z.object({
      dish_id: z.string(), quantity: z.number().int(), mode: z.enum(["add", "set"]).optional(), replace_cart: z.boolean().optional(),
    }).parse(req.body);
    res.json(await addToCart(db, uid(req), body));
  });
  api.post("/cart/share", async (req, res) => res.json({ code: await shareCode(db, uid(req)) }));
  api.delete("/cart/items", async (req, res) => {
    await db.query("DELETE FROM cart_items WHERE user_id=$1", [uid(req)]);
    res.json(await viewCart(db, uid(req)));
  });

  api.post("/orders/preview", async (req, res) => res.json(await previewOrder(db, uid(req), {})));
  api.post("/orders", async (req, res) => {
    const body = z.object({ confirmation_id: z.string(), acknowledge_high_value: z.boolean().optional() }).parse(req.body);
    res.status(201).json(await placeOrder(db, uid(req), body.confirmation_id, body.acknowledge_high_value));
  });
  api.get("/orders", async (req, res) => res.json({ orders: await listOrders(db, uid(req)) }));
  api.get("/orders/:id", async (req, res) => res.json(await getOrder(db, uid(req), String(req.params.id))));
  api.post("/orders/:id/cancel", async (req, res) => res.json(await cancelOrder(db, uid(req), String(req.params.id))));

  const sse = (res: Response) => {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", "x-accel-buffering": "no" });
    res.flushHeaders();
    return (data: unknown) => { if (!res.writableEnded) res.write(`data: ${JSON.stringify(data)}\n\n`); };
  };

  /* Live order status and group-cart updates. */
  api.get("/events", (req, res) => {
    const send = sse(res);
    const status = (e: any) => { if (e.userId === uid(req)) send({ type: "status", order_id: e.order_id, status: e.status }); };
    const cart = (e: any) => { if (e.userId === uid(req)) send({ type: "cart_changed" }); };
    orderEvents.on("status", status).on("cart", cart);
    const beat = setInterval(() => res.write(": ping\n\n"), 25_000);
    req.on("close", () => { clearInterval(beat); orderEvents.off("status", status).off("cart", cart); });
  });

  api.post("/chat", limit(30, 60_000, (r) => String(r.userId)), async (req, res) => {
    const { message } = z.object({ message: z.string().trim().min(1).max(500) }).parse(req.body);
    const send = sse(res);
    try {
      const out = await chat(db, uid(req), message, `${selfUrl()}/mcp`, send);
      send({ type: "done", reply: out.reply, meta: out.meta, trace: out.trace, preview: out.preview, order: out.order });
    } catch (e: any) {
      console.error("chat:", e);
      send({ type: "error", message: "Genie hit a problem. Please try again." });
    }
    res.end();
  });
  api.get("/chat", async (req, res) => {
    const rows = await db.query("SELECT role, content, meta FROM chat_messages WHERE user_id=$1 ORDER BY id DESC LIMIT 40", [uid(req)]);
    res.json({ messages: rows.reverse() });
  });
  api.delete("/chat", async (req, res) => {
    await db.query("DELETE FROM chat_messages WHERE user_id=$1", [uid(req)]);
    await db.query("DELETE FROM chat_state WHERE user_id=$1", [uid(req)]);
    res.json({ ok: true });
  });

  /* Suggestions from time of day, live weather (Open-Meteo, no key) and past orders. */
  api.get("/suggestions", async (req, res) => {
    const p = await getProfile(db, uid(req));
    const hour = istHour();
    const meal = hour < 11 ? "breakfast" : hour < 16 ? "lunch" : hour < 19 ? "an evening snack" : "dinner";
    const chips = hour < 11 ? ["Get me a dosa", "Light healthy meal under ₹300"]
      : hour < 16 ? ["Lunch under ₹350", "Chicken biryani for two"]
      : hour < 19 ? ["An evening snack under ₹200", "A dessert under ₹150"]
      : ["Spicy dinner under ₹400 in 40 minutes", "A dessert under ₹150"];
    if (p.diet !== "nonveg") chips.forEach((c, i) => (chips[i] = c.replace("Chicken biryani", "Paneer butter masala")));
    let weather: string | null = null;
    try {
      const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${p.lat}&longitude=${p.lng}&current=temperature_2m,precipitation`,
        { signal: AbortSignal.timeout(2500) });
      const { current } = (await r.json()) as any;
      if (current.precipitation > 0) { weather = "It's raining"; chips.unshift("Something spicy and hot"); }
      else if (current.temperature_2m >= 32) { weather = `${Math.round(current.temperature_2m)}°C out`; chips.unshift("Something light"); }
      else weather = `${Math.round(current.temperature_2m)}°C`;
    } catch { /* weather is optional */ }
    const last = (await listOrders(db, uid(req), 1))[0];
    if (last) chips.unshift(`My usual from ${last.restaurant.name}`);
    res.json({ greeting: `Time for ${meal}${weather ? ` · ${weather} in ${p.city}` : ` in ${p.city}`}`, chips: chips.slice(0, 4) });
  });

  api.use((_req, _res, next) => next(new AppError("NOT_FOUND", "No such endpoint", 404)));
  return api;
}

declare global {
  namespace Express {
    interface Request { userId?: number }
  }
}
