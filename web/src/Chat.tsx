import { useEffect, useRef, useState } from "react";
import { api, streamChat } from "./api.ts";

interface Msg { role: "user" | "assistant" | "system"; content: string; trace?: any[]; preview?: any; meta?: any }

const Recognition = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;

export function Chat({ me, updates, onChange }: { me: any; updates: { order_id: string; status: string }[]; onChange: () => void }) {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [speak, setSpeak] = useState(false);
  const [hints, setHints] = useState<{ greeting: string; chips: string[] }>({ greeting: "", chips: [] });
  const end = useRef<HTMLDivElement>(null);
  const seen = useRef(0);

  useEffect(() => {
    api("/chat").then((r) => setMsgs(r.messages.map((m: any) => ({ role: m.role, content: m.content, ...m.meta, meta: m.meta }))));
  }, []);
  useEffect(() => void api("/suggestions").then(setHints).catch(() => {}), [me.profile.city, me.profile.diet]);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [msgs]);
  useEffect(() => {
    const fresh = updates.slice(seen.current);
    seen.current = updates.length;
    if (fresh.length)
      setMsgs((m) => [...m, ...fresh.map((u) => ({ role: "system" as const, content: `Order ${u.order_id}: ${u.status.replaceAll("_", " ")}` }))]);
  }, [updates]);

  const say = (text: string) => {
    if (!speak || !window.speechSynthesis) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text.replaceAll("₹", "rupees ").replace(/ord_\w+/g, ""));
    u.lang = "en-IN";
    speechSynthesis.speak(u);
  };

  const send = async (text: string) => {
    text = text.trim();
    if (!text || busy) return;
    setBusy(true); setInput("");
    setMsgs((m) => [...m, { role: "user", content: text }, { role: "assistant", content: "", trace: [] }]);
    const patch = (fn: (a: Msg) => Msg) => setMsgs((m) => {
      const i = m.findLastIndex((x) => x.role === "assistant");
      return m.map((x, j) => (j === i ? fn(x) : x));
    });
    try {
      await streamChat(text, (e) => {
        if (e.type === "text") patch((a) => ({ ...a, content: a.content + e.delta }));
        if (e.type === "tool_call") patch((a) => ({ ...a, trace: [...(a.trace ?? []), { id: e.id, name: e.name, args: e.args }] }));
        if (e.type === "tool_result") patch((a) => ({ ...a, trace: a.trace?.map((t) => (t.id === e.id ? { ...t, ...e } : t)) }));
        if (e.type === "preview") patch((a) => ({ ...a, preview: e.preview }));
        if (e.type === "cart_changed") onChange();
        if (e.type === "done") { patch((a) => ({ ...a, content: e.reply, meta: e.meta })); say(e.reply); }
        if (e.type === "error") patch((a) => ({ ...a, content: e.message }));
      });
    } catch (err: any) {
      patch((a) => ({ ...a, content: err.message }));
    } finally { setBusy(false); onChange(); }
  };

  const listen = () => {
    const r = new Recognition();
    r.lang = "en-IN";
    r.onresult = (e: any) => { setSpeak(true); void send(e.results[0][0].transcript); };
    r.onend = () => setListening(false);
    r.onerror = () => setListening(false);
    setListening(true);
    r.start();
  };

  const lastAssistant = msgs.findLastIndex((m) => m.role === "assistant");
  return (
    <div className="chat">
      <div className="messages">
        {!msgs.length && (
          <div className="empty">
            <h2>Hi {me.name}, what will it be?</h2>
            <p className="muted">{hints.greeting}</p>
          </div>
        )}
        {msgs.map((m, i) => (
          <div key={i} className={`msg ${m.role}`}>
            {!!m.trace?.length && (
              <details className="trace" open={busy && i === lastAssistant}>
                <summary>{m.trace.length} tool call{m.trace.length > 1 ? "s" : ""}{m.meta ? ` · ${m.meta.engine} · ${(m.meta.latency_ms / 1000).toFixed(1)} s` : ""}</summary>
                <ol>
                  {m.trace.map((t, j) => (
                    <li key={j} className={t.ok === false ? "bad" : ""}>
                      <code>{t.name}({Object.entries(t.args ?? {}).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join(", ")})</code>
                      <span>{t.summary ?? "running…"}{t.ms !== undefined && ` · ${t.ms} ms`}</span>
                    </li>
                  ))}
                </ol>
              </details>
            )}
            {m.preview && (
              <div className="preview">
                <div className="preview-head">Order preview · {m.preview.restaurant.name}</div>
                {m.preview.items.map((it: any) => <div className="line" key={it.dish_id + it.for_name}><span>{it.quantity} × {it.name}</span><span>₹{it.line_total}</span></div>)}
                <div className="line total"><span>Total · {m.preview.eta_minutes} min</span><span>₹{m.preview.total}</span></div>
                {i === lastAssistant && !busy && (
                  <div className="row"><button className="primary" onClick={() => send("yes")}>Yes, place it</button><button onClick={() => send("no")}>Not now</button></div>
                )}
              </div>
            )}
            <div className="bubble">{m.content || <span className="dots">Genie is working</span>}</div>
          </div>
        ))}
        <div ref={end} />
      </div>
      <div className="chips">
        {hints.chips.map((c) => <button key={c} disabled={busy} onClick={() => send(c)}>{c}</button>)}
        <button disabled={busy} onClick={() => api("/chat", "DELETE").then(() => setMsgs([]))}>Clear chat</button>
      </div>
      <form className="composer" onSubmit={(e) => { e.preventDefault(); void send(input); }}>
        {Recognition && <button type="button" className={listening ? "on" : ""} onClick={listen} title="Speak your order">{listening ? "Listening…" : "Mic"}</button>}
        <input value={input} maxLength={500} onChange={(e) => setInput(e.target.value)} placeholder="e.g. spicy veg under ₹300 in 30 minutes, no peanuts" aria-label="Message Genie" />
        <button type="button" className={speak ? "on" : ""} onClick={() => { speechSynthesis?.cancel(); setSpeak(!speak); }} title="Read replies aloud">Speak</button>
        <button className="primary" disabled={busy || !input.trim()}>Send</button>
      </form>
    </div>
  );
}
