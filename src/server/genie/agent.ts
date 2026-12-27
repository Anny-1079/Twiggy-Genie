/**
 * One chat turn. Code owns every decision with consequences:
 *   1. constraints stated in chat are recorded (they only ever tighten),
 *   2. "yes" / "no" to a pending preview is handled without any model,
 *   3. a brain (LLM or rules) edits the cart through MCP,
 *   4. if the cart changed, code calls preview_order and asks for a yes.
 */
import { issueToken } from "../auth.ts";
import { config } from "../config.ts";
import type { Db } from "../db.ts";
import { tighten } from "../domain/constraints.ts";
import { baseName } from "../domain/catalog.ts";
import { listOrders, type Preview } from "../domain/orders.ts";
import { getProfile } from "../domain/profile.ts";
import { llmBrain, type Usage } from "./llm.ts";
import * as nlu from "./nlu.ts";
import { type BrainContext, rulesBrain } from "./rules.ts";
import { loadState, saveState, type State } from "./state.ts";
import { type Emit, Toolbox } from "./toolbox.ts";

export interface TurnResult {
  reply: string; preview?: Preview; order?: any;
  meta: { engine: string; tool_calls: number; latency_ms: number; input_tokens: number; output_tokens: number; cost_usd: number; fallback_reason?: string };
  trace: Toolbox["trace"];
}

const locks = new Map<number, Promise<unknown>>();
const tokens = new Map<string, { token: string; until: number }>();
const catalogCache = new WeakMap<Db, Promise<Pick<BrainContext, "restaurants" | "dishes" | "vocabulary">>>();

function catalog(db: Db) {
  let c = catalogCache.get(db);
  if (!c) catalogCache.set(db, (c = (async () => {
    const restaurants = await db.query("SELECT id,name,city FROM restaurants ORDER BY id");
    const dishes = await db.query<any>("SELECT name,veg_type,jain_friendly,allergens FROM dishes ORDER BY id");
    const vocabulary = new Set<string>();
    for (const d of dishes) for (const w of baseName(d.name).toLowerCase().split(" ")) if (w !== "veg" && w.length > 2) vocabulary.add(w);
    return { restaurants: restaurants as any[], dishes, vocabulary };
  })()));
  return c;
}

async function genieToken(db: Db, userId: number, key: string) {
  const hit = tokens.get(key);
  if (hit && hit.until > Date.now()) return hit.token;
  const token = await issueToken(db, userId, "genie", 2);
  tokens.set(key, { token, until: Date.now() + 3600_000 });
  return token;
}

export function chat(db: Db, userId: number, text: string, mcpUrl: string, emit: Emit = () => {}): Promise<TurnResult> {
  const run = (locks.get(userId) ?? Promise.resolve()).catch(() => {}).then(() => turn(db, userId, text, mcpUrl, emit));
  locks.set(userId, run);
  return run.finally(() => { if (locks.get(userId) === run) locks.delete(userId); });
}

async function turn(db: Db, userId: number, text: string, mcpUrl: string, emit: Emit): Promise<TurnResult> {
  const started = Date.now();
  const usage: Usage = { input: 0, output: 0 };
  const history = (await db.query<{ role: string; content: string }>(
    "SELECT role, content FROM chat_messages WHERE user_id=$1 ORDER BY id DESC LIMIT 8", [userId])).reverse();
  await db.query("INSERT INTO chat_messages (user_id,role,content) VALUES ($1,'user',$2)", [userId, text]);
  const state = await loadState(db, userId);
  const tools = await Toolbox.connect(mcpUrl, await genieToken(db, userId, `${mcpUrl}#${userId}`), emit);
  let engine = "code", fallback: string | undefined, preview: Preview | undefined, order: any, reply = "";
  const say = (s: string) => { reply += (reply ? "\n" : "") + s; emit({ type: "text", delta: (reply === s ? "" : "\n") + s }); };

  const previewNow = async () => {
    const r = await tools.call("preview_order", {
      max_total: state.maxTotal, max_eta_minutes: state.maxEta, diet: state.diet,
      exclude_allergens: state.allergens.length ? state.allergens : undefined,
    });
    if (!r.ok) {
      state.pending = undefined;
      if (r.error!.code !== "EMPTY_CART") say(`I can't order this yet: ${r.error!.message}`);
      return;
    }
    preview = r.data as Preview;
    state.pending = { confirmation_id: preview.confirmation_id, total: preview.total, high: preview.requires_high_value_confirmation, acked: false };
    emit({ type: "preview", preview });
    const items = preview.items.map((i) => `${i.quantity} × ${i.name}${i.for_name ? ` (for ${i.for_name})` : ""} ₹${i.line_total}`).join(", ");
    const notes = preview.warnings.filter((w) => /budget|above ₹/.test(w)).join(" ");
    say(`Cart preview: ${items}. Total ₹${preview.total} from ${preview.restaurant.name}, about ${preview.eta_minutes} min to ${preview.delivery_address}.${notes ? ` ${notes}` : ""} Reply "yes" to place the order.`);
  };

  const cartSignature = async () =>
    JSON.stringify(await db.query("SELECT dish_id,quantity,for_name FROM cart_items WHERE user_id=$1 ORDER BY dish_id,for_name", [userId]));

  try {
    if (state.replace && nlu.isYes(text)) {
      const r = await tools.call("add_to_cart", { dish_id: state.replace.dish_id, quantity: state.replace.quantity, replace_cart: true, diet: state.diet, exclude_allergens: state.allergens });
      if (r.ok) { state.lastDish = state.replace.dish_id; say(`Replaced the cart with ${state.replace.quantity} × ${state.replace.name}.`); await previewNow(); }
      else say(r.error!.message);
      state.replace = undefined;
    } else if (state.replace && nlu.isNo(text)) {
      state.replace = undefined;
      say("Okay, I kept your current cart.");
    } else if (state.pending && nlu.isYes(text)) {
      const p = state.pending;
      if (p.high && !p.acked) {
        p.acked = true;
        say(`Please check: this order is ₹${p.total}, above ₹${config.highValueThreshold}. Reply "yes" once more to place it.`);
      } else {
        const r = await tools.call("place_order", { confirmation_id: p.confirmation_id, acknowledge_high_value: p.high ? true : undefined });
        if (r.ok) {
          order = r.data;
          state.pending = undefined; state.maxTotal = state.maxEta = undefined; state.lastDish = undefined; state.options = undefined;
          emit({ type: "order", order });
          say(`Order placed! ${order.order_id} from ${order.restaurant.name}, ₹${order.total}, about ${order.eta_minutes} min. I'll post status updates here.`);
        } else if (["CONFIRMATION_EXPIRED", "CART_CHANGED", "CONFIRMATION_USED"].includes(r.error!.code)) {
          say("The earlier preview is no longer valid, so here is a fresh one.");
          await previewNow();
        } else { state.pending = undefined; say(`I couldn't place it: ${r.error!.message}`); }
      }
    } else if (state.pending && nlu.isNo(text)) {
      state.pending = undefined;
      say("Okay, I won't place it. Your cart is saved.");
    } else if (nlu.isYes(text)) {
      await previewNow();
      if (!preview && !reply) say("There's nothing to confirm yet. What would you like to eat?");
    } else if (nlu.wantsCancelOrder(text)) {
      const t = await tools.call("track_order");
      const r = t.ok ? await tools.call("cancel_order", { order_id: t.data.order_id }) : t;
      say(r.ok ? `Cancelled order ${r.data.order_id}.` : r.error!.message);
    } else if (nlu.wantsTrack(text)) {
      const r = await tools.call("track_order");
      if (r.ok) { order = r.data; emit({ type: "order", order }); say(`Order ${order.order_id} from ${order.restaurant.name} is ${order.status.replaceAll("_", " ").toLowerCase()}.`); }
      else say(r.error!.message);
    } else {
      // Record constraints. A new food request replaces the earlier price and time limits.
      const { vocabulary, restaurants, dishes } = await catalog(db);
      const isEdit = nlu.wantsSwap(text) || nlu.wantsRemove(text) || /make (?:it|that)|^(?:also )?add\b/i.test(text);
      const combined = state.question && !(nlu.wantsSwap(text) || nlu.wantsRemove(text)) ? `${state.question} ${text}` : text;
      const f = nlu.food(combined, vocabulary);
      if (!isEdit && (f.terms.length || f.category || f.cuisine)) state.maxTotal = state.maxEta = undefined;
      state.maxTotal = nlu.maxTotal(combined) ?? state.maxTotal;
      state.maxEta = nlu.maxEta(combined) ?? state.maxEta;
      const stated = JSON.stringify([state.diet, state.allergens]);
      state.allergens = [...new Set([...state.allergens, ...nlu.statedAllergens(combined)])];
      state.diet = nlu.statedDiet(combined) ?? state.diet;

      // A new allergy or diet makes any earlier preview unsafe to confirm.
      const tightened = stated !== JSON.stringify([state.diet, state.allergens]);
      if (tightened) state.pending = undefined;

      const before = await cartSignature();
      const cartEmpty = before === "[]";
      const needsContext = /^(?:please )?make (?:it|that|them)\b/i.test(text.trim()) && cartEmpty;
      const vague = cartEmpty && !state.options?.length && !nlu.isSpecific(text, f) && !nlu.wantsGreeting(text)
        && !/recommend|surprise|anything|kuch bhi/i.test(text);

      if (!state.question && (needsContext || vague)) {
        state.question = text;
        say(needsContext
          ? "Two of what? Your cart is empty, so tell me which dish you mean."
          : "Happy to help. What are you in the mood for: a meal, a snack or a dessert, and is there a budget?");
      } else {
        state.question = undefined;
        state.replace = undefined;
        const profile = await getProfile(db, userId);
        const ctx: BrainContext = {
          text: combined, tools, state, profile, restaurants, dishes, vocabulary,
          constraints: tighten(profile, { diet: state.diet, allergens: state.allergens }),
          orders: await listOrders(db, userId, 10),
        };
        if (config.llm.apiKey) {
          engine = config.llm.model;
          let streamed = false;
          try {
            const out = await llmBrain({ ...ctx, text }, history, (e) => { streamed ||= e.type === "text"; emit(e); }, usage);
            reply = out;
            if (!streamed) emit({ type: "text", delta: out });
          } catch (e: any) {
            console.error("LLM failed, using rule engine:", e.message);
            fallback = e.message;
            engine = "rules (LLM unavailable)";
            say(await rulesBrain(ctx));
          }
        } else {
          engine = "rules";
          say(await rulesBrain(ctx));
        }
        const after = await cartSignature();
        if (after !== before || (tightened && after !== "[]")) {
          state.pending = undefined;
          if (after !== "[]") await previewNow();
        }
      }
    }
  } finally {
    await saveState(db, userId, state);
    await tools.close().catch(() => {});
  }

  const meta = {
    engine, tool_calls: tools.calls, latency_ms: Date.now() - started, input_tokens: usage.input, output_tokens: usage.output,
    cost_usd: (usage.input * config.llm.priceIn + usage.output * config.llm.priceOut) / 1e6, fallback_reason: fallback,
  };
  await db.query("INSERT INTO chat_messages (user_id,role,content,meta) VALUES ($1,'assistant',$2,$3)",
    [userId, reply, JSON.stringify({ trace: tools.trace, preview, order, ...meta })]);
  return { reply, preview, order, meta, trace: tools.trace };
}
