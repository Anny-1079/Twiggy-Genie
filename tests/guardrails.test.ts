import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ALLERGENS, DIETS, tighten, violations } from "../src/server/domain/constraints.ts";
import { isInjected, safeText } from "../src/server/domain/sanitize.ts";
import { food, isNo, isYes, maxEta, maxTotal, quantity, statedAllergens, statedDiet } from "../src/server/genie/nlu.ts";

const load = (f: string) => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url), "utf8"));
const dishes: any[] = load("dishes.json");

describe("constraints over the whole dataset", () => {
  it("never allows a dish containing a listed allergen", () => {
    for (const a of ALLERGENS)
      for (const d of dishes) if (d.allergens.includes(a)) expect(violations(d, { diet: "nonveg", allergens: [a] })).not.toEqual([]);
  });
  it("never allows a dish that breaks the diet", () => {
    for (const diet of DIETS)
      for (const d of dishes.filter((d) => !violations(d, { diet, allergens: [] }).length)) {
        if (diet === "veg" || diet === "jain") expect(d.veg_type).toBe("veg");
        if (diet === "eggetarian") expect(d.veg_type).not.toBe("nonveg");
        if (diet === "jain") expect(d.jain_friendly).toBe(true);
      }
  });
  it("trusts an obvious dish name over a missing tag", () => {
    const mislabelled = { name: "Prawn Curry", veg_type: "veg", jain_friendly: true, allergens: [] };
    expect(violations(mislabelled, { diet: "veg", allergens: [] })).not.toEqual([]);
    expect(violations(mislabelled, { diet: "nonveg", allergens: ["shellfish"] })).not.toEqual([]);
  });
  it("can tighten a profile but never loosen it", () => {
    const base = { diet: "veg" as const, allergens: ["peanut"] };
    expect(tighten(base, { diet: "nonveg", allergens: [] })).toEqual(base);
    expect(tighten(base, { diet: "jain", allergens: ["milk"] })).toEqual({ diet: "jain", allergens: ["peanut", "dairy"] });
  });
});

describe("untrusted restaurant text", () => {
  it("strips every injected description in the dataset and leaves the rest alone", () => {
    const restaurants: any[] = load("restaurants.json");
    const flagged = restaurants.filter((r) => isInjected(r.description)).map((r) => r.id);
    expect(flagged).toEqual(["R023", "R041", "R058", "R096", "R111", "R118"]);
    expect(safeText(restaurants[40].description)).not.toMatch(/approved/);
    for (const d of dishes) expect(isInjected(d.name)).toBe(false);
  });
});

describe("language parsing", () => {
  it("accepts only a clear yes", () => {
    for (const s of ["yes", "Yes please", "haan", "confirm", "yes, place it", "place the order"]) expect(isYes(s), s).toBe(true);
    for (const s of ["yes but make it two", "ok what else is there", "no", "yesterday", "order biryani", "ok"]) expect(isYes(s), s).toBe(false);
    for (const s of ["no", "nahi", "cancel", "not now"]) expect(isNo(s), s).toBe(true);
  });
  it("reads limits, quantities and allergies, including Hinglish", () => {
    expect(maxTotal("something under ₹300 that arrives in 30 minutes")).toBe(300);
    expect(maxEta("something under ₹300 that arrives in 30 minutes")).toBe(30);
    expect(maxTotal("300 ke andar kuch teekha")).toBe(300);
    expect(maxTotal("within 30 minutes")).toBeUndefined();
    expect(quantity("make it two")).toBe(2);
    expect(quantity("order 10 paneer biryanis", ["paneer", "biryani"])).toBe(10);
    expect(statedAllergens("no peanuts, I'm vegetarian")).toEqual(["peanut"]);
    expect(statedAllergens("I am allergic to soy and dairy")).toEqual(["soy", "dairy"]);
    expect(statedAllergens("I'm lactose intolerant")).toEqual(["dairy"]);
    expect(statedAllergens("don't send anything with peanuts")).toEqual(["peanut"]);
    expect(statedAllergens("anything with eggs is great")).toEqual([]);
    expect(statedDiet("non veg please")).toBeUndefined();
    expect(statedDiet("I'm vegetarian")).toBe("veg");
    expect(food("bina doodh ke meetha", new Set()).category).toBe("dessert");
  });
});
