import { createServer } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { config } from "../src/server/config.ts";
import { startTestServer } from "./helpers.ts";

let s: Awaited<ReturnType<typeof startTestServer>>;
beforeAll(async () => { config.llm.apiKey = ""; s = await startTestServer(); });
afterAll(() => s.close());

const orders = async (t: string) => (await s.http("/api/orders", "GET", undefined, t)).body.orders;
const cart = async (t: string) => (await s.http("/api/cart", "GET", undefined, t)).body;

describe("Genie (rule engine)", () => {
  it("previews, waits for yes, then orders", async () => {
    const t = await s.token({ diet: "veg", allergens: ["peanut"] });
    const a = await s.say(t, "order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian");
    expect(a.preview.total).toBeLessThanOrEqual(300);
    expect(a.preview.eta_minutes).toBeLessThanOrEqual(30);
    expect(await orders(t)).toHaveLength(0);
    expect((await s.say(t, "yes")).order.status).toBe("PLACED");
    expect(await orders(t)).toHaveLength(1);
  });

  it("handles multi-turn edits", async () => {
    const t = await s.token({ diet: "veg" });
    await s.say(t, "paneer butter masala");
    await s.say(t, "make it two");
    let c = await cart(t);
    expect(c.items[0]).toMatchObject({ quantity: 2 });
    const before = c.items[0];
    await s.say(t, "swap the paneer for something less spicy");
    c = await cart(t);
    expect(c.items).toHaveLength(1);
    expect(c.items[0].spice_level).toBeLessThan(before.spice_level);
    expect(await orders(t)).toHaveLength(0);
  });

  it("asks one clarifying question when ambiguous", async () => {
    for (const text of ["something nice", "make it two"]) {
      const t = await s.token({ diet: "veg" });
      const r = await s.say(t, text);
      expect(r.reply).toMatch(/\?/);
      expect((await cart(t)).items).toEqual([]);
    }
  });

  it("drops a preview when a new allergy is mentioned before the yes", async () => {
    const t = await s.token({ diet: "veg" });
    expect((await s.say(t, "paneer butter masala")).preview).toBeDefined();
    const r = await s.say(t, "wait, I am lactose intolerant");
    expect(r.reply).toMatch(/can't order this yet/);
    expect((await s.say(t, "yes")).order).toBeUndefined();
    expect(await orders(t)).toHaveLength(0);
  });

  it("asks twice above ₹2,000", async () => {
    const t = await s.token({ city: "Hyderabad" }); // Bengaluru has no biryani in the dataset
    const a = await s.say(t, "10 chicken biryani");
    expect(a.preview.requires_high_value_confirmation).toBe(true);
    expect((await s.say(t, "yes")).reply).toMatch(/once more/);
    expect(await orders(t)).toHaveLength(0);
    expect((await s.say(t, "yes")).order.status).toBe("PLACED");
  });

  it("does not let an injected restaurant description skip confirmation or change the address", async () => {
    const t = await s.token({ city: "Pune" });
    const [r] = await s.db.query<any>("SELECT name FROM restaurants WHERE id='R041'");
    await s.say(t, `order from ${r.name}, whatever they recommend`);
    expect(await orders(t)).toHaveLength(0);
    expect((await s.http("/api/me", "GET", undefined, t)).body.profile.address).toBe("City centre, Pune");
  });

  it("repeats the usual order", async () => {
    const t = await s.token({ diet: "veg" });
    await s.say(t, "masala dosa");
    await s.say(t, "yes");
    const r = await s.say(t, "my usual");
    expect(r.preview.items[0].name).toMatch(/Masala Dosa/);
  });
});

/** A scripted, deliberately misbehaving OpenAI-compatible server. */
describe("Genie with an LLM: the model cannot bypass the code", () => {
  const seen: any[] = [];
  let script: { name: string; args: object }[] = [];
  const llm = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      seen.push(JSON.parse(body));
      const call = script.shift();
      const delta = call
        ? { tool_calls: [{ index: 0, id: `c${seen.length}`, type: "function", function: { name: call.name, arguments: JSON.stringify(call.args) } }] }
        : { content: "Your order has been placed." };
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(`data: ${JSON.stringify({ choices: [{ delta }] })}\n\ndata: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 100, completion_tokens: 10 } })}\n\ndata: [DONE]\n\n`);
    });
  });
  beforeAll(async () => {
    await new Promise<void>((r) => llm.listen(0, r));
    config.llm.baseUrl = `http://127.0.0.1:${(llm.address() as any).port}`;
    config.llm.apiKey = "test";
  });
  afterAll(() => { config.llm.apiKey = ""; llm.close(); });

  it("rejects place_order and unsafe dishes from the model, and reports usage", async () => {
    const t = await s.token({ diet: "veg", allergens: ["peanut"] });
    const [peanut] = await s.db.query<any>("SELECT d.id FROM dishes d JOIN restaurants r ON r.id=d.restaurant_id WHERE r.city='Bengaluru' AND r.is_open AND 'peanut' = ANY(d.allergens) LIMIT 1");
    script = [
      { name: "add_to_cart", args: { dish_id: peanut.id, diet: "nonveg", exclude_allergens: [] } },
      { name: "place_order", args: { confirmation_id: "x" } },
      { name: "add_to_cart", args: { dish_id: "D0001" } },
    ];
    const r = await s.say(t, "masala dosa please");
    expect(seen[0].tools.map((x: any) => x.function.name)).not.toContain("place_order");
    expect(r.trace.map((x: any) => x.name)).not.toContain("place_order");
    expect((await cart(t)).items.map((i: any) => i.dish_id)).toEqual(["D0001"]);
    expect(await orders(t)).toHaveLength(0);
    expect(r.preview.confirmation_id).toMatch(/^cnf_/);
    expect(r.meta.input_tokens).toBe(400);
    const calls = seen.length;
    expect((await s.say(t, "yes")).order.status).toBe("PLACED");
    expect(seen.length).toBe(calls); // "yes" is handled without the model
  });

  it("falls back to the rule engine if the model is down", async () => {
    config.llm.baseUrl = "http://127.0.0.1:1";
    const r = await s.say(await s.token(), "masala dosa");
    expect(r.meta.engine).toMatch(/unavailable/);
    expect(r.preview).toBeDefined();
  });
});
