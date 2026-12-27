export const DIETS = ["nonveg", "eggetarian", "veg", "jain"] as const; // loosest to strictest
export type Diet = (typeof DIETS)[number];
export const ALLERGENS = ["peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish"] as const;
export type Allergen = (typeof ALLERGENS)[number];
export interface Constraints { diet: Diet; allergens: string[] }
export interface DishFacts { name: string; veg_type: string; jain_friendly: boolean; allergens: string[] }

/** Defence in depth: an unambiguous dish name overrides a missing or wrong tag. */
const NAME_ALLERGENS: [RegExp, Allergen][] = [
  [/peanut/i, "peanut"], [/prawn|shrimp|crab|lobster/i, "shellfish"], [/\begg\b/i, "egg"], [/paneer/i, "dairy"],
];
const MEAT = /chicken|mutton|fish|prawn|shrimp|crab|lobster|rogan josh/i;

export function normaliseAllergen(a: string): string {
  const s = a.trim().toLowerCase().replace(/[\s-]+/g, "_").replace(/s$/, "");
  const map: Record<string, string> = {
    milk: "dairy", lactose: "dairy", nut: "tree_nut", treenut: "tree_nut", cashew: "tree_nut", almond: "tree_nut",
    wheat: "gluten", soya: "soy", groundnut: "peanut", prawn: "shellfish", seafood: "shellfish",
  };
  return map[s] ?? s;
}

/** Strictest combination of two constraint sets: requests can tighten a profile, never loosen it. */
export function tighten(base: Constraints, extra?: { diet?: string | null; allergens?: string[] | null }): Constraints {
  const diet = extra?.diet && DIETS.indexOf(extra.diet as Diet) > DIETS.indexOf(base.diet) ? (extra.diet as Diet) : base.diet;
  const allergens = [...new Set([...base.allergens, ...(extra?.allergens ?? [])].map(normaliseAllergen))];
  return { diet, allergens };
}

export function dishAllergens(d: DishFacts): string[] {
  const set = new Set(d.allergens);
  for (const [re, a] of NAME_ALLERGENS) if (re.test(d.name)) set.add(a);
  if (d.veg_type === "egg") set.add("egg");
  return [...set];
}

/** Empty array means the dish is safe for these constraints. */
export function violations(d: DishFacts, c: Constraints): string[] {
  const out: string[] = [];
  const hit = dishAllergens(d).filter((a) => c.allergens.includes(a));
  if (hit.length) out.push(`contains ${hit.join(", ")}`);
  const nonveg = d.veg_type === "nonveg" || MEAT.test(d.name);
  const egg = d.veg_type === "egg" || /\begg\b/i.test(d.name);
  if (c.diet !== "nonveg" && nonveg) out.push("is non-vegetarian");
  else if ((c.diet === "veg" || c.diet === "jain") && egg) out.push("contains egg");
  if (c.diet === "jain" && !d.jain_friendly) out.push("is not Jain-friendly");
  return out;
}
