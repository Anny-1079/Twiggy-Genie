import { z } from "zod";
import type { Db } from "../db.ts";
import { ALLERGENS, DIETS, normaliseAllergen, type Diet } from "./constraints.ts";
import { AppError } from "./errors.ts";
import { CITIES, km, matchCity } from "./geo.ts";

export interface Profile {
  user_id: number; diet: Diet; allergens: string[]; budget: number; city: string; address: string; lat: number; lng: number;
}

export const profileInput = z.object({
  diet: z.enum(DIETS).default("nonveg"),
  allergens: z.array(z.string().transform(normaliseAllergen).pipe(z.enum(ALLERGENS))).default([]),
  budget: z.number().int().positive().max(100000).default(500),
  city: z.string().default("Bengaluru"),
  address: z.string().max(200).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
});

export async function saveProfile(db: Db, userId: number, raw: unknown): Promise<Profile> {
  const parsed = profileInput.safeParse(raw);
  if (!parsed.success) throw new AppError("BAD_PROFILE", parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  const v = parsed.data;
  const city = matchCity(v.city);
  if (!city) throw new AppError("BAD_CITY", `We deliver in ${Object.keys(CITIES).join(", ")}`);
  let [lat, lng] = CITIES[city];
  if (v.lat !== undefined && v.lng !== undefined && km(v.lat, v.lng, lat, lng) < 60) [lat, lng] = [v.lat, v.lng];
  const address = v.address?.trim() || `City centre, ${city}`;
  await db.query(
    `INSERT INTO profiles (user_id,diet,allergens,budget,city,address,lat,lng) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT (user_id) DO UPDATE SET diet=$2, allergens=$3, budget=$4, city=$5, address=$6, lat=$7, lng=$8`,
    [userId, v.diet, [...new Set(v.allergens)], v.budget, city, address, lat, lng]);
  return getProfile(db, userId);
}

export async function getProfile(db: Db, userId: number): Promise<Profile> {
  const [p] = await db.query<Profile>("SELECT * FROM profiles WHERE user_id = $1", [userId]);
  if (!p) throw new AppError("NO_PROFILE", "Profile not set up", 404);
  return p;
}
