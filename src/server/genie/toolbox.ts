import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

export type Emit = (event: Record<string, any>) => void;
export interface ToolOutcome { ok: boolean; data: any; error?: { code: string; message: string } }

/** Genie's only route to commerce data: the same MCP endpoint any external assistant uses. */
export class Toolbox {
  calls = 0;
  trace: { name: string; args: any; ok: boolean; ms: number; summary: string }[] = [];
  private constructor(private client: Client, private emit: Emit) {}

  static async connect(url: string, token: string, emit: Emit) {
    const client = new Client({ name: "genie", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    return new Toolbox(client, emit);
  }

  list = async () => (await this.client.listTools()).tools;
  close = () => this.client.close();

  async call(name: string, args: Record<string, any> = {}): Promise<ToolOutcome> {
    const clean = Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined));
    const id = ++this.calls;
    this.emit({ type: "tool_call", id, name, args: clean });
    const started = Date.now();
    let out: ToolOutcome;
    try {
      const res: any = await this.client.callTool({ name, arguments: clean });
      if (res.isError) {
        const text = res.content?.[0]?.text ?? "";
        let error = { code: "TOOL_ERROR", message: text };
        try { error = JSON.parse(text).error ?? error; } catch { /* schema validation errors are plain text */ }
        out = { ok: false, data: null, error };
      } else out = { ok: true, data: res.structuredContent };
    } catch (e: any) {
      out = { ok: false, data: null, error: { code: "TOOL_ERROR", message: e.message } };
    }
    const ms = Date.now() - started;
    const summary = out.ok ? summarise(name, out.data) : `${out.error!.code}: ${out.error!.message}`;
    this.trace.push({ name, args: clean, ok: out.ok, ms, summary });
    this.emit({ type: "tool_result", id, name, ok: out.ok, ms, summary });
    if (out.ok && ["add_to_cart", "place_order"].includes(name)) this.emit({ type: "cart_changed" });
    return out;
  }
}

function summarise(name: string, d: any): string {
  if (name === "search_restaurants") return `${d.restaurants.length} restaurant(s)`;
  if (name === "get_menu") return `${d.restaurant.name}: ${d.dishes.filter((x: any) => x.allowed).length}/${d.dishes.length} dishes allowed`;
  if (name === "add_to_cart" || name === "view_cart") return `${d.items.length} item(s), ₹${d.total}`;
  if (name === "preview_order") return `₹${d.total}, ${d.eta_minutes} min`;
  return `${d.order_id}: ${d.status}`;
}
