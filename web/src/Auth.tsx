import { useState } from "react";
import { api } from "./api.ts";
import { ProfileFields, type ProfileDraft } from "./Profile.tsx";

export function Auth({ onDone }: { onDone: () => void }) {
  const [mode, setMode] = useState<"login" | "signup">("signup");
  const [form, setForm] = useState({ name: "", email: "", password: "" });
  const [profile, setProfile] = useState<ProfileDraft>({ diet: "veg", allergens: [], budget: 500, city: "Bengaluru", address: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const field = (k: keyof typeof form, type: string, label: string) => (
    <label>{label}<input type={type} value={form[k]} required={k !== "name"} minLength={k === "password" ? 8 : undefined}
      autoComplete={k === "password" ? (mode === "login" ? "current-password" : "new-password") : k}
      onChange={(e) => setForm({ ...form, [k]: e.target.value })} /></label>
  );
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(""); setBusy(true);
    try {
      await api(`/auth/${mode}`, "POST", mode === "signup" ? { ...form, profile } : form);
      onDone();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  };
  return (
    <div className="auth">
      <div className="hero">
        <div className="brand"><span className="mark">G</span> Twiggy <b>Genie</b></div>
        <h1>Say what you're craving.</h1>
        <p>Genie finds it, respects your diet and allergies, shows you the cart, and orders only when you say yes.</p>
      </div>
      <form onSubmit={submit} className="card">
        <div className="tabs">
          <button type="button" className={mode === "signup" ? "on" : ""} onClick={() => setMode("signup")}>Create account</button>
          <button type="button" className={mode === "login" ? "on" : ""} onClick={() => setMode("login")}>Sign in</button>
        </div>
        {mode === "signup" && field("name", "text", "Name")}
        {field("email", "email", "Email")}
        {field("password", "password", "Password (8+ characters)")}
        {mode === "signup" && <ProfileFields value={profile} onChange={setProfile} />}
        {error && <div className="error" role="alert">{error}</div>}
        <button className="primary" disabled={busy}>{mode === "signup" ? "Create account" : "Sign in"}</button>
      </form>
    </div>
  );
}
