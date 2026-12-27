import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createApp } from "../src/server/app.ts";
import { openDb } from "../src/server/db.ts";
import { migrateAndSeed } from "../src/server/seed.ts";

export async function startTestServer() {
  const db = await openDb("", "memory");
  await migrateAndSeed(db);
  let url = "";
  const server = createApp(db, () => url).listen(0);
  url = `http://127.0.0.1:${(server.address() as any).port}`;

  const http = async (path: string, method = "GET", body?: unknown, token?: string) => {
    const res = await fetch(url + path, {
      method, body: body ? JSON.stringify(body) : undefined,
      headers: { ...(body ? { "content-type": "application/json" } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    });
    return { status: res.status, body: (await res.json().catch(() => null)) as any, headers: res.headers };
  };
  const token = async (profile: object = {}) =>
    (await http("/api/eval/token", "POST", { diet: "nonveg", allergens: [], city: "Bengaluru", budget: 500, ...profile })).body.token as string;

  const mcp = async (t: string) => {
    const client = new Client({ name: "test", version: "1" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${t}` } } }));
    return {
      client,
      async call(name: string, args: Record<string, unknown> = {}) {
        const r: any = await client.callTool({ name, arguments: args });
        const text = r.content?.[0]?.text ?? "";
        let error: any;
        if (r.isError) { try { error = JSON.parse(text).error; } catch { error = { code: "INVALID", message: text }; } }
        return { ok: !r.isError, data: r.structuredContent as any, error };
      },
    };
  };

  const say = async (t: string, message: string) => {
    const res = await fetch(`${url}/api/chat`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${t}` }, body: JSON.stringify({ message }) });
    const events = (await res.text()).split("\n\n").filter((x) => x.startsWith("data:")).map((x) => JSON.parse(x.slice(5)));
    return { ...events.find((e) => e.type === "done"), events };
  };

  return { db, url, http, token, mcp, say, close: async () => { server.closeAllConnections(); server.close(); await db.close(); } };
}
