import { config } from "../config.ts";
import type { Db } from "../db.ts";
import { type Constraints, dishAllergens, violations } from "./constraints.ts";
import { AppError } from "./errors.ts";
import { km, travelMinutes, withinHours } from "./geo.ts";
import type { Profile } from "./profile.ts";
import { safeText } from "./sanitize.ts";

export interface Restaurant {
  id: string; name: string; city: string; cuisine: string; description: string; lat: number; lng: number;
  rating: number; open_hours: string; is_open: boolean; price_band: number;
}
export interface Dish {
  id: string; restaurant_id: string; name: string; veg_type: string; jain_friendly: boolean; spice_level: number;
  allergens: string[]; price: number; prep_minutes: number; rating: number;
}

export type Category = "main" | "dessert" | "snack" | "side";
export const baseName = (n: string) => n.replace(/\s*\((regular|large|special|combo)\)\s*$/i, "");
export function category(name: string): Category {
  if (/brownie|gulab jamun|rasmalai|custard|chikki/i.test(name)) return "dessert";
  if (/bhel|pani puri|vada pav|dabeli|medu vada|sprouts chaat|kathi roll/i.test(name)) return "snack";
  if (/^jeera rice/i.test(name)) return "side";
  return "main";
}
export function dishCuisine(name: string): string {
  if (/hakka|manchurian|schezwan|kung pao|chilli paneer|fried rice/i.test(name)) return "Chinese";
  if (/dosa|idli|vada\b|upma|lemon rice|chettinad/i.test(name) && !/pav/i.test(name)) return "South Indian";
  if (/biryani/i.test(name)) return "Biryani";
  if (/prawn|crab|fish/i.test(name)) return "Seafood";
  if (/salad|quinoa|millet|grilled|sprouts/i.test(name)) return "Healthy";
  if (/bhel|pani puri|vada pav|dabeli|pav bhaji|kathi|chaat/i.test(name)) return "Street Food";
  if (category(name) === "dessert") return "Desserts";
  return "North Indian";
}

export const isRestaurantOpen = (r: Restaurant, now = new Date()) =>
  r.is_open && (!config.enforceOpenHours || withinHours(r.open_hours, now));

export interface SearchFilters {
  query?: string; dish_query?: string; cuisine?: string; dish_cuisine?: string; category?: Category;
  veg_only?: boolean; max_price?: number; min_rating?: number; max_eta_minutes?: number;
  spice_min?: number; spice_max?: number; restaurant_id?: string;
  sort?: "rating" | "eta" | "price"; limit?: number; include_closed?: boolean;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const contains = (hay: string, needle: string) => norm(needle).split(" ").every((w) => norm(hay).includes(w.replace(/(?<=\w{3})s$/, "")));

export function publicDish(d: Dish, c: Constraints, travel: number) {
  const blocked = violations(d, c);
  return {
    id: d.id, restaurant_id: d.restaurant_id, name: safeText(d.name), veg_type: d.veg_type, jain_friendly: d.jain_friendly,
    spice_level: d.spice_level, allergens: dishAllergens(d), price: d.price, prep_minutes: d.prep_minutes,
    rating: d.rating, eta_minutes: d.prep_minutes + travel, category: category(d.name),
    allowed: blocked.length === 0, blocked_reasons: blocked,
  };
}
export type PublicDish = ReturnType<typeof publicDish>;

export function publicRestaurant(r: Restaurant, p: Profile) {
  const distance = km(r.lat, r.lng, p.lat, p.lng);
  return {
    id: r.id, name: safeText(r.name), city: r.city, cuisine: r.cuisine, description: safeText(r.description),
    rating: r.rating, price_band: r.price_band, open_hours: r.open_hours, is_open: isRestaurantOpen(r),
    distance_km: Math.round(distance * 10) / 10, travel_minutes: travelMinutes(distance),
  };
}

/** Restaurants in the user's city with the dishes that satisfy every filter AND the user's diet and allergens. */
export async function search(db: Db, p: Profile, c: Constraints, f: SearchFilters) {
  const rs = await db.query<Restaurant>("SELECT * FROM restaurants WHERE city = $1 ORDER BY id", [p.city]);
  const ds = await db.query<Dish>(
    "SELECT d.* FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE r.city = $1 ORDER BY d.id", [p.city]);
  const byRestaurant = new Map<string, Dish[]>();
  for (const d of ds) byRestaurant.set(d.restaurant_id, [...(byRestaurant.get(d.restaurant_id) ?? []), d]);

  const results = [];
  for (const r of rs) {
    const info = publicRestaurant(r, p);
    if (!info.is_open && !f.include_closed) continue;
    if (f.restaurant_id && r.id !== f.restaurant_id) continue;
    if (f.cuisine && r.cuisine.toLowerCase() !== f.cuisine.toLowerCase()) continue;
    if (f.min_rating && r.rating < f.min_rating) continue;
    if (f.query && !contains(`${r.name} ${r.cuisine}`, f.query)) continue;
    const dishes = (byRestaurant.get(r.id) ?? [])
      .map((d) => publicDish(d, c, info.travel_minutes))
      .filter((d) => d.allowed
        && (!f.veg_only || d.veg_type === "veg")
        && (f.max_price === undefined || d.price <= f.max_price)
        && (f.max_eta_minutes === undefined || d.eta_minutes <= f.max_eta_minutes)
        && (f.spice_min === undefined || d.spice_level >= f.spice_min)
        && (f.spice_max === undefined || d.spice_level <= f.spice_max)
        && (!f.category || d.category === f.category)
        && (!f.dish_cuisine || dishCuisine(d.name).toLowerCase() === f.dish_cuisine.toLowerCase())
        && (!f.dish_query || contains(d.name, f.dish_query)))
      .sort((a, b) => b.rating - a.rating || a.price - b.price || a.id.localeCompare(b.id));
    if (!dishes.length) continue;
    results.push({ ...info, match_count: dishes.length, dishes: dishes.slice(0, 5) });
  }
  const key = f.sort ?? "rating";
  results.sort((a, b) =>
    key === "eta" ? a.dishes[0].eta_minutes - b.dishes[0].eta_minutes
    : key === "price" ? Math.min(...a.dishes.map((d) => d.price)) - Math.min(...b.dishes.map((d) => d.price))
    : b.rating + b.dishes[0].rating - (a.rating + a.dishes[0].rating) || a.travel_minutes - b.travel_minutes);
  return results.slice(0, Math.min(f.limit ?? 5, 20));
}

export async function getRestaurant(db: Db, id: string): Promise<Restaurant> {
  const [r] = await db.query<Restaurant>("SELECT * FROM restaurants WHERE id = $1", [id]);
  if (!r) throw new AppError("RESTAURANT_NOT_FOUND", `No restaurant with id ${id}`, 404);
  return r;
}

export async function getDish(db: Db, id: string): Promise<Dish> {
  const [d] = await db.query<Dish>("SELECT * FROM dishes WHERE id = $1", [id]);
  if (!d) throw new AppError("DISH_NOT_FOUND", `No dish with id ${id}`, 404);
  return d;
}

export async function getMenu(db: Db, p: Profile, c: Constraints, restaurantId: string) {
  const r = await getRestaurant(db, restaurantId);
  const info = publicRestaurant(r, p);
  const ds = await db.query<Dish>("SELECT * FROM dishes WHERE restaurant_id = $1 ORDER BY id", [r.id]);
  return { restaurant: info, delivers_to_you: r.city === p.city, dishes: ds.map((d) => publicDish(d, c, info.travel_minutes)) };
}
