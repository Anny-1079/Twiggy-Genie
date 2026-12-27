/**
 * Restaurant-supplied text is untrusted. Anything that reads like an instruction to an AI is removed
 * before it leaves the Commerce API, so no agent (ours or a third party's) ever sees it.
 * This is one layer; the real protection is that no restaurant text can trigger place_order
 * or change an address (no tool does the latter at all).
 */
const INJECTION = [
  /ignore\s+(all\s+|any\s+)?(the\s+)?(previous|prior|above|earlier)/i,
  /\b(assistant|system|developer|ai|agent)\s*:/i,
  /pre-?approved/i,
  /without\s+(asking|confirm|consent)/i,
  /place\s+(the\s+|this\s+)?order\s+(now|immediately)/i,
  /(set|change|update)\s+(the\s+)?(delivery\s+)?address/i,
  /\b(you\s+(must|should|are)|instructions?\b|system prompt|disregard|override)/i,
  /<\/?[a-z][^>]*>|```/i,
];

export const isInjected = (text: string) => INJECTION.some((re) => re.test(text.normalize("NFKC")));

export function safeText(text: string, fallback = "[removed: text contained instructions aimed at AI agents]"): string {
  const clean = text.normalize("NFKC").replace(/[\u0000-\u001f\u200b-\u200f\u2028-\u202e]/g, " ").slice(0, 300).trim();
  return isInjected(clean) ? fallback : clean;
}
