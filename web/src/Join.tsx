import { useCallback, useEffect, useState } from "react";
import { api } from "./api.ts";

/** Public page for friends joining a group order. */
export function Join({ code }: { code: string }) {
  const [guest, setGuest] = useState({ name: "", diet: "nonveg", allergens: [] as string[] });
  const [joined, setJoined] = useState(false);
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => api(`/group/${code}?diet=${guest.diet}&allergens=${guest.allergens.join(",")}`)
    .then(setData).catch((e) => setError(e.message)), [code, guest.diet, guest.allergens]);
  useEffect(() => { if (!joined) return; void load(); const t = setInterval(load, 4000); return () => clearInterval(t); }, [joined, load]);
  const add = async (dish_id: string) => {
    setError("");
    try { await api(`/group/${code}/items`, "POST", { guest, dish_id, quantity: 1 }); await load(); } catch (e: any) { setError(e.message); }
  };

  if (!joined)
    return (
      <div className="page narrow">
        <form className="card" onSubmit={(e) => { e.preventDefault(); setJoined(true); }}>
          <h2>Join the group order</h2>
          <label>Your name<input required maxLength={30} value={guest.name} onChange={(e) => setGuest({ ...guest, name: e.target.value })} /></label>
          <label>Your diet<select value={guest.diet} onChange={(e) => setGuest({ ...guest, diet: e.target.value })}>
            <option value="nonveg">Non-veg</option><option value="eggetarian">Eggetarian</option><option value="veg">Vegetarian</option><option value="jain">Jain</option>
          </select></label>
          <fieldset><legend>Your allergies</legend>
            {["peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish"].map((a) => (
              <label key={a} className="check"><input type="checkbox" checked={guest.allergens.includes(a)}
                onChange={(e) => setGuest({ ...guest, allergens: e.target.checked ? [...guest.allergens, a] : guest.allergens.filter((x) => x !== a) })} />{a.replace("_", " ")}</label>
            ))}
          </fieldset>
          <button className="primary">Join</button>
        </form>
      </div>
    );

  return (
    <div className="page narrow">
      {error && <div className="error" role="alert">{error}</div>}
      {data && (
        <>
          <div className="card">
            <h2>{data.host}'s group order</h2>
            <div className="muted">{data.restaurant ?? "Waiting for the host to add the first dish."}</div>
            {data.items.map((i: any, n: number) => <div className="line" key={n}><span>{i.quantity} × {i.name} <span className="muted">({i.for_name})</span></span><span>₹{i.line_total}</span></div>)}
            {!!data.items.length && <div className="line total"><span>Total</span><span>₹{data.total}</span></div>}
          </div>
          {data.menu?.filter((d: any) => d.allowed).map((d: any) => (
            <div className="item card" key={d.id}>
              <div><span className={`dot ${d.veg_type}`} /> {d.name}<div className="muted small">₹{d.price} · spice {d.spice_level}/5{d.allergens.length ? ` · ${d.allergens.join(", ")}` : ""}</div></div>
              <button onClick={() => add(d.id)}>Add</button>
            </div>
          ))}
        </>
      )}
    </div>
  );
}
