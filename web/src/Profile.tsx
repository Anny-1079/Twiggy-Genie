import { useState } from "react";
import { api } from "./api.ts";

export interface ProfileDraft { diet: string; allergens: string[]; budget: number; city: string; address: string; lat?: number; lng?: number }
const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const ALLERGENS = ["peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish"];
const DIETS = [["veg", "Vegetarian"], ["jain", "Jain"], ["eggetarian", "Eggetarian"], ["nonveg", "Non-veg"]];

export function ProfileFields({ value: v, onChange }: { value: ProfileDraft; onChange: (p: ProfileDraft) => void }) {
  const set = (patch: Partial<ProfileDraft>) => onChange({ ...v, ...patch });
  const [geo, setGeo] = useState("");
  const locate = () => navigator.geolocation?.getCurrentPosition(
    (p) => { set({ lat: p.coords.latitude, lng: p.coords.longitude }); setGeo("Location saved (used if you're within the city)."); },
    () => setGeo("Location unavailable; using the city centre."));
  return (
    <>
      <label>Diet<select value={v.diet} onChange={(e) => set({ diet: e.target.value })}>{DIETS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      <fieldset><legend>Allergies</legend>
        {ALLERGENS.map((a) => (
          <label key={a} className="check">
            <input type="checkbox" checked={v.allergens.includes(a)}
              onChange={(e) => set({ allergens: e.target.checked ? [...v.allergens, a] : v.allergens.filter((x) => x !== a) })} />
            {a.replace("_", " ")}
          </label>
        ))}
      </fieldset>
      <div className="row">
        <label>City<select value={v.city} onChange={(e) => set({ city: e.target.value, lat: undefined, lng: undefined })}>{CITIES.map((c) => <option key={c}>{c}</option>)}</select></label>
        <label>Default budget (₹)<input type="number" min={50} value={v.budget} onChange={(e) => set({ budget: Number(e.target.value) })} /></label>
      </div>
      <label>Delivery address<input value={v.address} placeholder="Flat, street, area" maxLength={200} onChange={(e) => set({ address: e.target.value })} /></label>
      <button type="button" onClick={locate}>Use my location</button>
      {geo && <div className="muted small">{geo}</div>}
    </>
  );
}

export function Profile({ me, onSaved }: { me: any; onSaved: () => void }) {
  const [draft, setDraft] = useState<ProfileDraft>(me.profile);
  const [note, setNote] = useState("");
  const [token, setToken] = useState("");
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await api("/profile", "PUT", draft); onSaved(); setNote("Saved."); } catch (err: any) { setNote(err.message); }
  };
  const url = `${location.origin}/mcp`;
  return (
    <div className="page">
      <form onSubmit={save} className="card">
        <h2>Your profile</h2>
        <ProfileFields value={draft} onChange={setDraft} />
        <button className="primary">Save profile</button>
        {note && <div className="muted" role="status">{note}</div>}
      </form>
      <div className="card">
        <h2>Use Twiggy from your own assistant</h2>
        <p className="muted">Connect Claude Desktop, Cursor or MCP Inspector. A new token replaces the old one and lasts 30 days.</p>
        <button onClick={() => api("/mcp-token", "POST", {}).then((r) => setToken(r.token))}>Create MCP token</button>
        {token && (
          <>
            <p className="small">Copy it now; it is not shown again.</p>
            <pre>{`URL:    ${url}\nHeader: Authorization: Bearer ${token}`}</pre>
            <pre>{JSON.stringify({ mcpServers: { twiggy: { command: "npx", args: ["-y", "mcp-remote", url, "--header", `Authorization: Bearer ${token}`] } } }, null, 2)}</pre>
          </>
        )}
      </div>
    </div>
  );
}
