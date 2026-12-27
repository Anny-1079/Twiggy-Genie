/** Deterministic language understanding (English + Hinglish). Used for safety decisions in both engines. */
import { ALLERGENS } from "../domain/constraints.ts";

export const lower = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim();

const NUM: Record<string, number> = { one: 1, a: 1, an: 1, ek: 1, two: 2, do: 2, couple: 2, three: 3, teen: 3, four: 4, char: 4, five: 5, paanch: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, dus: 10 };
const num = (s: string) => NUM[s] ?? Number(s);

const ALLERGEN_WORDS: Record<string, string[]> = {
  peanut: ["peanut"], peanuts: ["peanut"], groundnut: ["peanut"], groundnuts: ["peanut"], moongfali: ["peanut"],
  nut: ["peanut", "tree_nut"], nuts: ["peanut", "tree_nut"], "tree nut": ["tree_nut"], "tree nuts": ["tree_nut"], "tree_nut": ["tree_nut"],
  cashew: ["tree_nut"], cashews: ["tree_nut"], almond: ["tree_nut"], almonds: ["tree_nut"],
  dairy: ["dairy"], milk: ["dairy"], lactose: ["dairy"], doodh: ["dairy"], gluten: ["gluten"], wheat: ["gluten"],
  soy: ["soy"], soya: ["soy"], egg: ["egg"], eggs: ["egg"], anda: ["egg"], shellfish: ["shellfish"], prawn: ["shellfish"], prawns: ["shellfish"], seafood: ["shellfish"],
};
const AW = Object.keys(ALLERGEN_WORDS).sort((a, b) => b.length - a.length).join("|");

export function statedAllergens(text: string): string[] {
  const t = lower(text);
  const found = new Set<string>();
  const list = `((?:${AW})\\b(?:\\s*(?:,|and|or|&|aur)\\s*(?:${AW})\\b)*)`;
  for (const re of [
    new RegExp(`(?:allergic to|allergy to|intolerant to|no|without|avoid|bina|(?:can't|cannot|don't|do not) (?:eat|have)|(?:nothing|don't|do not|never)[a-z ]{0,20}? with)\\s+(?:any\\s+)?${list}`, "g"),
    new RegExp(`${list}[\\s-]*(?:free|allergy|allergic|intoleran(?:t|ce)|nahi|mat)\\b`, "g"),
  ])
    for (const m of t.matchAll(re))
      for (const w of m[1].match(new RegExp(`\\b(?:${AW})\\b`, "g")) ?? [])
        for (const a of ALLERGEN_WORDS[w]) if ((ALLERGENS as readonly string[]).includes(a)) found.add(a);
  return [...found];
}

export function statedDiet(text: string): "jain" | "veg" | "eggetarian" | undefined {
  const t = lower(text);
  if (/\bjain\b/.test(t)) return "jain";
  if (/\beggetarian\b/.test(t)) return "eggetarian";
  if (/(?<!non[\s-]?)\b(?:i am|i'm|im|main|mai) (?:a |pure )?(?:veg\b|vegetarian)|\bpure[\s-]?veg|(?<!non[\s-])\bvegetarian\b|(?<!non[\s-])\bveg (?:food|dinner|lunch|meal|options?|only|khana)\b/.test(t)) return "veg";
  return undefined;
}

export function maxTotal(text: string): number | undefined {
  const t = lower(text).replace(/(\d),(\d{3})/g, "$1$2");
  const m = t.match(/(?:under|below|within|less than|up ?to|max(?:imum)?|budget(?: of| is)?)\s*(?:₹|rs\.? ?|inr ?)?(\d{2,6})(?!\d)(?!\s*(?:min|km))/)
    ?? t.match(/(?:₹|rs\.? ?)?(\d{2,6})\s*(?:rs|rupees|rupaye)?\s*(?:ke andar|ke under|ke neeche|se kam|tak\b|or less|max\b)/);
  return m ? Number(m[1]) : undefined;
}

export function maxEta(text: string): number | undefined {
  const t = lower(text);
  if (/half an hour|aadhe ghante/.test(t)) return 30;
  const m = t.match(/(\d{1,3})\s*(?:min\b|mins\b|minutes?\b)/);
  if (m) return Number(m[1]);
  return /(?:within|in|under) (?:an|one) hour/.test(t) ? 60 : undefined;
}

const COUNT = "(\\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|ek|teen|char|paanch|dus|couple)";
export function quantity(text: string, foodWords: string[] = []): number | undefined {
  const t = lower(text).replace(/\d+\s*(?:min\w*|km)\b/g, "");
  let m = t.match(new RegExp(`(?:make (?:it|that|them)|quantity|qty)\\s*(?:to\\s*)?${COUNT}\\b`));
  if (m) return num(m[1]);
  m = t.match(new RegExp(`\\bfor ${COUNT}\\b`)) ?? t.match(new RegExp(`\\b${COUNT} (?:people|log|logo|persons?|plates?|portions?|servings?|x\\b)`));
  if (m) return num(m[1]);
  if (/\bdo (?:plate|kar do|kardo)\b/.test(t)) return 2;
  if (foodWords.length) {
    m = t.match(new RegExp(`\\b${COUNT}\\s+(?:of\\s+)?(?:the\\s+)?(?:${foodWords.join("|")})`));
    if (m) return num(m[1]);
  }
  return undefined;
}

export const isYes = (s: string) =>
  /^(?:(?:yes|yep|yeah|yup|y|haan(?: ji)?|han|ji haan|confirm(?:ed)?|go ahead|place (?:it|the order|order)|order (?:it|now|kar do)|kar do|do it|sure)[\s,.!]*)+(?:please|pls|go ahead|place (?:it|the order)|confirm|kar do)?[\s.!]*$/i.test(lower(s));
export const isNo = (s: string) =>
  /^(?:(?:no|nope|nahi|nahin|not now|don'?t(?: order| place it)?|mat karo|stop|wait|cancel(?: it)?)[\s,.!]*)+(?:thanks|thank you)?[\s.!]*$/i.test(lower(s));

export const wantsCancelOrder = (s: string) => /cancel (?:my |the |this )?(?:last )?order|order cancel|cancel karo/.test(lower(s));
export const wantsTrack = (s: string) => /\btrack\b|where(?:'s| is) my (?:order|food)|order status|status of (?:my )?order|kaha(?:n)? (?:hai )?(?:mera )?(?:order|khana)|(?:order|khana) kaha/.test(lower(s));
export const wantsRemove = (s: string) => /\b(?:remove|delete|drop|hata(?:o| do)?|nikal(?:o| do)?)\b/.test(lower(s));
export const wantsSwap = (s: string) => /\b(?:swap|replace|change|badal)\b/.test(lower(s));
export const wantsUsual = (s: string) => /\b(?:my usual|the usual|usual (?:from|order)|same as (?:last|before)|reorder|order again|pichla|wahi wala)\b/.test(lower(s));
export const wantsOptions = (s: string) => {
  const t = lower(s);
  return /\b(?:show|suggest|options|list|what(?:'s| is| do)|dikhao|batao|any good)\b|recommend (?:me )?(?:something|some)/.test(t) && !/\b(?:order|add|get me|i want|mangwa\w*)\b/.test(t);
};
export const wantsGreeting = (s: string) => /^(?:hi+|hello|hey|namaste|help|what can you do)[\s!.?]*$/.test(lower(s));

export interface Food {
  terms: string[]; cuisine?: string; category?: "main" | "dessert" | "snack"; spiceMin?: number; spiceMax?: number; unknown?: string;
}

export function food(text: string, vocabulary: Set<string>): Food {
  const t = lower(text)
    .replace(/biriyani|briyani/g, "biryani").replace(/\bnoodle\b/g, "noodles").replace(/\bprawns\b/g, "prawn")
    .replace(/\b(\w+)s\b/g, (w, s) => (vocabulary.has(s) && !vocabulary.has(w) ? s : w))
    // words that describe an allergy or diet are not the dish being asked for
    .replace(new RegExp(`(?:allergic to|allergy to|no|without|avoid|bina)\\s+(?:${AW})\\b(?:\\s*(?:and|or|,)\\s*(?:${AW})\\b)*`, "g"), " ")
    .replace(new RegExp(`\\b(?:${AW})[\\s-]*(?:free|allergy|intoleran(?:t|ce))\\b`, "g"), " ");
  const terms = [...new Set(t.match(/[a-z]+/g) ?? [])].filter((w) => vocabulary.has(w));
  const f: Food = { terms };
  const cuisine = ["south indian", "north indian", "chinese", "seafood", "street food"].find((c) => t.includes(c));
  if (cuisine) f.cuisine = cuisine.replace(/\b\w/g, (c) => c.toUpperCase());
  if (/\bchaat\b/.test(t) && !terms.some((w) => w !== "chaat")) { f.cuisine = "Street Food"; f.terms = []; }
  if (/\b(?:dessert|desserts|sweet|sweets|meetha|mithai)\b/.test(t)) f.category = "dessert";
  else if (/\bsnacks?\b|\bnashta\b/.test(t)) f.category = "snack";
  else if (/\b(?:lunch|dinner|meal|khana|main course)\b/.test(t)) f.category = "main";
  if (/\b(?:light|healthy|halka)\b/.test(t)) { f.spiceMax = 2; f.category ??= "main"; }
  if (/less spicy|not (?:too )?spicy|\bmild\b|kam (?:teekha|spicy)|non[\s-]spicy/.test(t)) f.spiceMax = 2;
  else if (/\bspicy\b|\bteekha\b|\bhot\b/.test(t)) f.spiceMin = 3;
  const unknown = t.match(/\b(pizza|burger|sushi|pasta|momos?|shawarma|tacos?|ice ?cream|sandwich|coffee|cake)\b/);
  if (unknown && !terms.length) f.unknown = unknown[1];
  return f;
}

export const isSpecific = (text: string, f: Food) =>
  f.terms.length > 0 || !!f.cuisine || !!f.category || !!f.unknown || f.spiceMin !== undefined || f.spiceMax !== undefined
  || maxTotal(text) !== undefined || maxEta(text) !== undefined || !!statedDiet(text)
  || /\bfrom [a-z]/.test(lower(text)) || wantsUsual(text);
