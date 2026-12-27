import { useEffect, useState } from "react";
import { api } from "./api.ts";

const STEPS = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];

export function Orders({ version, onChange }: { version: number; onChange: () => void }) {
  const [orders, setOrders] = useState<any[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { api("/orders").then((r) => setOrders(r.orders)).catch((e) => setError(e.message)); }, [version]);
  if (!orders) return <div className="muted pad">{error || "Loading…"}</div>;
  return (
    <div className="page">
      {!orders.length && <p className="muted">No orders yet.</p>}
      {error && <div className="error">{error}</div>}
      {orders.map((o) => (
        <div key={o.order_id} className="card">
          <div className="line"><b>{o.restaurant.name}</b><span>₹{o.total}</span></div>
          <div className="muted small">{o.order_id} · {new Date(o.placed_at).toLocaleString("en-IN")}</div>
          <div>{o.items.map((i: any) => `${i.quantity} × ${i.name}`).join(", ")}</div>
          {o.status === "CANCELLED" ? <div className="notice">Cancelled</div> : (
            <ol className="steps">{STEPS.map((s, i) => <li key={s} className={i <= STEPS.indexOf(o.status) ? "done" : ""}>{s.replaceAll("_", " ").toLowerCase()}</li>)}</ol>
          )}
          {["PLACED", "ACCEPTED"].includes(o.status) && (
            <button onClick={() => api(`/orders/${o.order_id}/cancel`, "POST", {}).catch((e) => setError(e.message)).then(onChange)}>Cancel order</button>
          )}
        </div>
      ))}
    </div>
  );
}
