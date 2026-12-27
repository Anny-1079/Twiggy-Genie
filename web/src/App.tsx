import { useCallback, useEffect, useState } from "react";
import { api } from "./api.ts";
import { Auth } from "./Auth.tsx";
import { Cart } from "./Cart.tsx";
import { Chat } from "./Chat.tsx";
import { Join } from "./Join.tsx";
import { Orders } from "./Orders.tsx";
import { Profile } from "./Profile.tsx";

export function App() {
  const code = location.pathname.match(/^\/join\/([\w-]+)$/)?.[1];
  return code ? <Join code={code} /> : <Main />;
}

type Tab = "chat" | "orders" | "profile";

function Main() {
  const [me, setMe] = useState<any>(undefined);
  const [tab, setTab] = useState<Tab>("chat");
  const [version, setVersion] = useState(0);
  const [updates, setUpdates] = useState<{ order_id: string; status: string }[]>([]);
  const [cartOpen, setCartOpen] = useState(false);
  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  const loadMe = useCallback(() => api("/me").then(setMe).catch(() => setMe(null)), []);

  useEffect(() => void loadMe(), [loadMe]);
  useEffect(() => {
    if (!me?.email) return;
    const es = new EventSource("/api/events");
    es.onmessage = (m) => {
      const e = JSON.parse(m.data);
      if (e.type === "status") setUpdates((u) => [...u, e]);
      refresh();
    };
    return () => es.close();
  }, [me?.email, refresh]);

  if (me === undefined) return <div className="center muted">Loading…</div>;
  if (me === null) return <Auth onDone={loadMe} />;

  return (
    <div className="shell">
      <header>
        <div className="brand"><span className="mark">G</span> Twiggy <b>Genie</b></div>
        <nav>
          {(["chat", "orders", "profile"] as Tab[]).map((t) => (
            <button key={t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>{t[0].toUpperCase() + t.slice(1)}</button>
          ))}
          <button className="cart-toggle" onClick={() => setCartOpen((o) => !o)}>Cart</button>
        </nav>
        <div className="who">
          <span className="pill">{me.profile.diet}</span>
          {me.profile.allergens.map((a: string) => <span key={a} className="pill warn">no {a.replace("_", " ")}</span>)}
          <button onClick={() => api("/auth/logout", "POST", {}).then(() => setMe(null))}>Sign out</button>
        </div>
      </header>
      <main>
        <section className="stage">
          <div className={tab === "chat" ? "fill" : "hide"}><Chat me={me} updates={updates} onChange={refresh} /></div>
          {tab === "orders" && <Orders version={version} onChange={refresh} />}
          {tab === "profile" && <Profile me={me} onSaved={loadMe} />}
        </section>
        <aside className={cartOpen ? "open" : ""}><Cart version={version} onChange={refresh} /></aside>
      </main>
    </div>
  );
}
