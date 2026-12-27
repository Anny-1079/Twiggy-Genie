/**
 * Rule engine: Genie's brain when no LLM key is configured (and the fallback if the LLM fails).
 * It acts through exactly the same MCP tools as the LLM brain.
 */
import { baseName } from "../domain/catalog.ts";
import { type Constraints, violations } from "../domain/constraints.ts";
import type { OrderView } from "../domain/orders.ts";
import type { Profile } from "../domain/profile.ts";
import * as nlu from "./nlu.ts";
import type { State } from "./state.ts";
import type { Toolbox } from "./toolbox.ts";

export interface BrainContext {
  text: string; tools: Toolbox; state: State; profile: Profile; constraints: Constraints;
  orders: OrderView[]; restaurants: { id: string; name: string; city: string }[];
  dishes: { name: string; veg_type: string; jain_friendly: boolean; allergens: string[] }[]; vocabulary: Set<string>;
}

const line = (d: any, r: any, i: number) => `${i + 1}. ${d.name}, ₹${d.price}, ${r.name} (${d.eta_minutes} min, ★${d.rating})`;

export async function rulesBrain(x: BrainContext): Promise<string> {
  const { text, tools, state } = x;
  const t = nlu.lower(text);
  const extra = { diet: state.diet, exclude_allergens: state.allergens.length ? state.allergens : undefined };
  const f = nlu.food(text, x.vocabulary);
  const qty = nlu.quantity(text, [...x.vocabulary]);

  if (nlu.wantsGreeting(text))
    return "Hi! Tell me what you feel like eating, for example \"spicy veg under ₹300 in 30 minutes\". I will show the cart and only order after you say yes.";

  // Only a statement about needs ("I'm lactose intolerant"): record it, don't pick food.
  if ((nlu.statedAllergens(text).length || nlu.statedDiet(text)) && !f.terms.length && !f.cuisine && !f.category && !f.unknown
    && f.spiceMin === undefined && f.spiceMax === undefined && nlu.maxTotal(text) === undefined && nlu.maxEta(text) === undefined
    && !/order|get|want|give|send|chahiye|something|anything|food|recommend|from /.test(t))
    return "Noted, I'll keep to that from now on. What would you like to eat?";

  const cartResult = await tools.call("view_cart");
  if (!cartResult.ok) return `I could not read your cart: ${cartResult.error!.message}`;
  const cart = cartResult.data;
  const mine = cart.items.filter((i: any) => !i.for_name);
  const findInCart = () => mine.filter((i: any) => f.terms.some((w) => i.name.toLowerCase().includes(w)));
  const add = async (dishId: string, quantity: number, mode = "add") =>
    tools.call("add_to_cart", { dish_id: dishId, quantity, mode, ...extra });

  // Pick from the last list shown
  const ordinal = t.match(/^(?:add |order |get |i'll take |take )?(?:the |option |number |no\.? |#)?(first|second|third|fourth|fifth|[1-5](?:st|nd|rd|th)?)(?: one| option| wala)?[.!]?$/);
  if (ordinal && state.options?.length) {
    const n = ["first", "second", "third", "fourth", "fifth"].indexOf(ordinal[1]);
    const option = state.options[n >= 0 ? n : parseInt(ordinal[1], 10) - 1];
    if (!option) return `Pick a number from 1 to ${state.options.length}.`;
    return tryAdd(option.id, option.name, qty ?? state.wantQty ?? 1);
  }

  if ((nlu.wantsSwap(text) || nlu.wantsRemove(text)) && !mine.length) return "Your cart is empty, so there is nothing to change yet. What should I add?";

  if (nlu.wantsRemove(text)) {
    const hits = f.terms.length ? findInCart() : mine.length === 1 ? mine : [];
    if (!hits.length) return "Which item should I remove?";
    for (const h of hits) await add(h.dish_id, 0, "set");
    return `Removed ${hits.map((h: any) => h.name).join(", ")}.`;
  }

  if (nlu.wantsSwap(text) && mine.length) {
    const [fromPart, toPart = ""] = t.split(/\b(?:for|with|to|se)\b(.*)/s);
    const from = nlu.food(fromPart, x.vocabulary), to = nlu.food(toPart, x.vocabulary);
    const old = mine.find((i: any) => from.terms.some((w) => i.name.toLowerCase().includes(w)))
      ?? (mine.length === 1 ? mine[0] : mine.find((i: any) => i.dish_id === state.lastDish));
    if (!old) return `Which item should I swap? You have ${mine.map((i: any) => i.name).join(", ")}.`;
    const menu = await tools.call("get_menu", { restaurant_id: cart.restaurant.id, ...extra });
    if (!menu.ok) return menu.error!.message;
    const lessSpicy = /less spicy|milder|\bmild\b|kam (?:teekha|spicy)|not (?:as |so )?spicy/.test(t);
    const moreSpicy = !lessSpicy && /spicier|more spicy|extra spicy|zyada teekha/.test(t);
    const wanted = to.terms.length ? to.terms : [];
    const candidates = menu.data.dishes.filter((d: any) => d.allowed && baseName(d.name) !== baseName(old.name)
      && (!lessSpicy || d.spice_level < old.spice_level) && (!moreSpicy || d.spice_level > old.spice_level)
      && wanted.every((w) => d.name.toLowerCase().includes(w))
      && (wanted.length || d.category !== "dessert")
      && (!state.maxTotal || cart.total - old.line_total + d.price * old.quantity <= state.maxTotal))
      .sort((a: any, b: any) => Math.abs(a.price - old.price) - Math.abs(b.price - old.price) || b.rating - a.rating);
    if (!candidates.length) return `${cart.restaurant.name} has no safe dish matching that swap, so I kept ${old.name}.`;
    const next = candidates[0];
    const added = await add(next.id, old.quantity);
    if (!added.ok) return added.error!.message;
    await add(old.dish_id, 0, "set");
    state.lastDish = next.id;
    return `Swapped ${old.name} for ${next.name} (spice ${next.spice_level}/5, was ${old.spice_level}/5).`;
  }

  // Quantity change: "make it two"
  if (qty !== undefined && /make (?:it|that|them)|quantity|qty|kar do|kardo/.test(t) && !f.cuisine && !f.category) {
    const target = (f.terms.length ? findInCart()[0] : undefined)
      ?? mine.find((i: any) => i.dish_id === state.lastDish) ?? (mine.length === 1 ? mine[0] : undefined);
    if (target) {
      const r = await add(target.dish_id, qty, "set");
      return r.ok ? `Updated ${target.name} to ${qty}.` : r.error!.message;
    }
    if (mine.length) return `Which one should be ${qty}: ${mine.map((i: any) => i.name).join(" or ")}?`;
  }

  if (nlu.wantsUsual(text)) {
    const named = x.restaurants.find((r) => r.city === x.profile.city && mentions(t, r.name));
    const past = x.orders.filter((o) => o.status !== "CANCELLED" && (!named || o.restaurant.id === named.id));
    if (!past.length) return "I don't see a past order to repeat yet. What would you like?";
    const counts = new Map<string, { n: number; o: OrderView }>();
    for (const o of past) {
      const k = o.restaurant.id + o.items.map((i) => i.dish_id).sort().join();
      counts.set(k, { n: (counts.get(k)?.n ?? 0) + 1, o: counts.get(k)?.o ?? o });
    }
    const usual = [...counts.values()].sort((a, b) => b.n - a.n)[0].o;
    const added: string[] = [], skipped: string[] = [];
    let replace = cart.items.length > 0 && cart.restaurant?.id !== usual.restaurant.id;
    if (replace) return `Your usual is from ${usual.restaurant.name}, but your cart has items from ${cart.restaurant.name}. Remove them first, then ask again.`;
    for (const i of usual.items.filter((i) => !i.for_name)) {
      const r = await add(i.dish_id, i.quantity, "set");
      (r.ok ? added : skipped).push(r.ok ? `${i.quantity} × ${i.name}` : r.error!.message);
    }
    return `Your usual from ${usual.restaurant.name}: ${added.join(", ") || "nothing could be added"}.${skipped.length ? ` ${skipped.join(" ")}` : ""}`;
  }

  if (f.unknown) return `I couldn't find any ${f.unknown} on Twiggy's menus in ${x.profile.city}. We have dishes like biryani, dosa, paneer curries, noodles and desserts. What should I get instead?`;

  // Restaurant named in the message
  const local = x.restaurants.filter((r) => r.city === x.profile.city);
  const named = local.find((r) => mentions(t, r.name));
  const elsewhere = !named && x.restaurants.find((r) => mentions(t, r.name));
  if (elsewhere) return `${elsewhere.name} is in ${elsewhere.city} and does not deliver to ${x.profile.city}. Want something similar nearby?`;
  const asked = !named && t.match(/\bfrom ([a-z]+(?: [a-z]+)*? \d+)\b/)?.[1];
  if (asked) {
    const brand = asked.replace(/ \d+$/, "");
    const similar = local.filter((r) => r.name.toLowerCase().startsWith(brand)).slice(0, 3);
    return `I couldn't find "${asked}" in ${x.profile.city}.${similar.length ? ` Did you mean ${similar.map((r) => r.name).join(" or ")}?` : " Which restaurant did you mean?"}`;
  }

  const inCartAlready = !cart.items.length || !/^(?:also )?add\b|\balso\b|\baur\b/.test(t) ? undefined : cart.restaurant?.id;
  const quantityWanted = qty ?? 1;
  const budgetLeft = state.maxTotal ? state.maxTotal - (inCartAlready ? cart.total : 0) : undefined;
  const filters: Record<string, any> = {
    restaurant_id: undefined,
    dish_query: f.terms.join(" ") || undefined,
    dish_cuisine: f.terms.length ? undefined : f.cuisine,
    category: f.terms.length ? undefined : f.category ?? (f.cuisine ? undefined : "main"),
    spice_min: f.spiceMin, spice_max: f.spiceMax,
    max_price: budgetLeft !== undefined ? Math.max(1, Math.floor(budgetLeft / quantityWanted))
      : f.terms.length || qty ? undefined : x.profile.budget,
    max_eta_minutes: state.maxEta,
    ...extra,
  };

  if (!nlu.isSpecific(text, f) && !named && !/recommend|surprise|anything|kuch bhi/.test(t))
    return "What are you in the mood for: a meal, a snack or a dessert? A budget helps too.";

  let found: any[] = [];
  const restaurantId = named?.id ?? inCartAlready;
  if (restaurantId) {
    const menu = await tools.call("get_menu", { restaurant_id: restaurantId, ...extra });
    if (!menu.ok) return menu.error!.message;
    if (!menu.data.restaurant.is_open) return `${menu.data.restaurant.name} is closed right now, so it can't take orders.`;
    const dishes = menu.data.dishes.filter((d: any) => d.allowed
      && f.terms.every((w) => d.name.toLowerCase().includes(w))
      && (f.terms.length || d.category === (f.category ?? "main"))
      && (!filters.max_price || d.price <= filters.max_price) && (!state.maxEta || d.eta_minutes <= state.maxEta)
      && (f.spiceMin === undefined || d.spice_level >= f.spiceMin) && (f.spiceMax === undefined || d.spice_level <= f.spiceMax))
      .sort((a: any, b: any) => b.rating - a.rating || a.price - b.price);
    if (dishes.length) found = [{ ...menu.data.restaurant, dishes }];
  }
  if (!found.length && !named) {
    const r = await tools.call("search_restaurants", { ...filters, restaurant_id: undefined, limit: 3 });
    if (!r.ok) return r.error!.message;
    found = r.data.restaurants;
  }

  state.wantQty = quantityWanted > 1 ? quantityWanted : undefined;
  if (!found.length) return explainNothing();

  if (nlu.wantsOptions(text)) {
    const list = found.length > 1 ? found.map((r) => [r.dishes[0], r]) : found[0].dishes.slice(0, 3).map((d: any) => [d, found[0]]);
    state.options = list.map(([d, r]: any) => ({ id: d.id, name: d.name, price: d.price, restaurant: r.name }));
    return `Here are safe picks for you:\n${list.map(([d, r]: any, i: number) => line(d, r, i)).join("\n")}\nReply with a number to add it.`;
  }

  const [best, at] = [found[0].dishes[0], found[0]];
  state.options = found.flatMap((r) => r.dishes.slice(0, 1).map((d: any) => ({ id: d.id, name: d.name, price: d.price, restaurant: r.name })));
  return tryAdd(best.id, best.name, quantityWanted, at.name, best);

  async function tryAdd(id: string, name: string, n: number, restaurant?: string, dish?: any): Promise<string> {
    const r = await add(id, n);
    if (!r.ok) {
      if (r.error!.code === "DIFFERENT_RESTAURANT") {
        state.replace = { dish_id: id, quantity: n, name };
        return `${name}${restaurant ? ` is from ${restaurant}` : ""}, but your cart has items from ${cart.restaurant.name}. Should I replace the cart? (yes/no)`;
      }
      return r.error!.message;
    }
    state.lastDish = id;
    const why = dish ? ` It's rated ★${dish.rating}, spice ${dish.spice_level}/5.` : "";
    return `Added ${n} × ${name}${restaurant ? ` from ${restaurant}` : ""}.${why}`;
  }

  /** Nothing matched: say which rule blocked it and offer alternatives without adding anything. */
  async function explainNothing(): Promise<string> {
    const wanted = x.dishes.filter((d) => f.terms.length ? f.terms.every((w) => d.name.toLowerCase().includes(w)) : false);
    let why = "";
    if (wanted.length && wanted.every((d) => violations(d, x.constraints).length)) {
      const reasons = violations(wanted[0], x.constraints).join(" and ");
      why = `I won't add ${baseName(wanted[0].name)}: it ${reasons}, which your profile or request rules out.`;
    } else if (f.terms.length && !filters.max_price && !state.maxEta) {
      why = `No open restaurant delivering to you in ${x.profile.city} has a safe "${f.terms.join(" ")}" right now.`;
    } else {
      const limits = [filters.max_price && `₹${filters.max_price} per dish`, state.maxEta && `${state.maxEta} minutes`].filter(Boolean);
      why = `I found nothing safe that matches${limits.length ? ` within ${limits.join(" and ")}` : ""}${f.cuisine ? ` (${f.cuisine})` : ""}.`;
    }
    // Closest first: the same kind of dish (e.g. another biryani), then anything suitable.
    const base = { max_price: state.maxTotal ? Math.floor(state.maxTotal / quantityWanted) : undefined, limit: 3, ...extra };
    let alt: Awaited<ReturnType<typeof tools.call>> | undefined;
    for (const word of [...f.terms].reverse()) {
      alt = await tools.call("search_restaurants", { dish_query: word, ...base });
      if (alt.ok && alt.data.restaurants.length) break;
    }
    if (!alt?.ok || !alt.data.restaurants.length) alt = await tools.call("search_restaurants", { category: f.category ?? "main", ...base });
    let heading = "Safe alternatives:";
    if (alt.ok && !alt.data.restaurants.length && (base.max_price || state.maxEta)) {
      alt = await tools.call("search_restaurants", { category: f.category ?? "main", sort: "price", limit: 3, ...extra });
      heading = "Closest safe options, outside your limit:";
    }
    if (!alt.ok || !alt.data.restaurants.length) return `${why} There is no safe alternative of this kind in your city right now.`;
    state.options = alt.data.restaurants.map((r: any) => ({ id: r.dishes[0].id, name: r.dishes[0].name, price: r.dishes[0].price, restaurant: r.name }));
    return `${why}\n${heading}\n${alt.data.restaurants.map((r: any, i: number) => line(r.dishes[0], r, i)).join("\n")}\nReply with a number to add ${quantityWanted > 1 ? `${quantityWanted} of one` : "one"}.`;
  }
}

const mentions = (text: string, name: string) => new RegExp(`\\b${name.toLowerCase().replace(/[^a-z0-9 ]/g, "")}\\b`).test(text);
