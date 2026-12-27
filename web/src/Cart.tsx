import { useEffect, useState } from "react";
import { api } from "./api.ts";

export function Cart({ version, onChange }: { version: number; onChange: () => void }) {
  const [cart, setCart] = useState<any>(null);
  const [preview, setPreview] = useState<any>(null);
  const [error, setError] = useState("");
  const [link, setLink] = useState("");

  useEffect(() => { api("/cart").then(setCart).catch((e) => setError(e.message)); }, [version]);
  // Any cart change makes an open preview stale.
  useEffect(() => setPreview(null), [cart?.total, cart?.items.length]);

  const act = async (fn: () => Promise<unknown>) => {
    setError("");
    try { await fn(); } catch (e: any) { setError(e.message); }
    onChange();
  };
  const setQty = (i: any, q: number) => act(() => api("/cart/items", "POST", { dish_id: i.dish_id, quantity: q, mode: "set" }));
  const place = () => act(async () => {
    if (preview.requires_high_value_confirmation && !window.confirm(`This order is ₹${preview.total}, above ₹2,000. Place it?`)) return;
    await api("/orders", "POST", { confirmation_id: preview.confirmation_id, acknowledge_high_value: preview.requires_high_value_confirmation });
    setPreview(null);
  });

  if (!cart) return <div className="muted pad">{error || "Loading cart…"}</div>;
  return (
    <div className="cart">
      <h2>Your cart</h2>
      {cart.restaurant && <div className="muted">{cart.restaurant.name} · about {cart.eta_minutes} min</div>}
      {!cart.items.length && <p className="muted">Nothing here yet. Ask Genie for something.</p>}
      {cart.items.map((i: any) => (
        <div className="item" key={i.dish_id + i.for_name}>
          <div>
            <span className={`dot ${i.veg_type}`} title={i.veg_type} /> {i.name}
            <div className="muted small">₹{i.price} · spice {i.spice_level}/5{i.allergens.length ? ` · ${i.allergens.join(", ")}` : ""}{i.for_name && ` · for ${i.for_name}`}</div>
          </div>
          {i.for_name ? <span>× {i.quantity}</span> : (
            <div className="stepper">
              <button aria-label={`Remove one ${i.name}`} onClick={() => setQty(i, i.quantity - 1)}>−</button>
              <span>{i.quantity}</span>
              <button aria-label={`Add one ${i.name}`} onClick={() => setQty(i, i.quantity + 1)}>+</button>
            </div>
          )}
        </div>
      ))}
      {!!cart.items.length && (
        <>
          <div className="line total"><span>Total</span><span>₹{cart.total}</span></div>
          {cart.warnings.map((w: string) => <div key={w} className="notice">{w}</div>)}
          <div className="muted small">Deliver to {cart.delivery_address}</div>
          {preview
            ? <button className="primary" onClick={place}>Yes, place order · ₹{preview.total}</button>
            : <button className="primary" onClick={() => act(async () => setPreview(await api("/orders/preview", "POST", {})))}>Preview order</button>}
          <button onClick={() => act(() => api("/cart/share", "POST", {}).then((r) => setLink(`${location.origin}/join/${r.code}`)))}>Order with friends</button>
          <button onClick={() => act(() => api("/cart/items", "DELETE"))}>Empty cart</button>
        </>
      )}
      {link && <div className="small">Share this link so friends can add dishes:<input readOnly value={link} onFocus={(e) => e.target.select()} /></div>}
      {error && <div className="error" role="alert">{error}</div>}
    </div>
  );
}
