"use client";

import Link from "next/link";
import { formatPaise } from "@/lib/money";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { ChatEvent, ChatMessage } from "@/server/chat/events";
import type { ChatCart } from "@/server/chat/policy";

export default function ChatPanel() {
  const [threadId, setThreadId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [cart, setCart] = useState<ChatCart | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [signedOut, setSignedOut] = useState(false);
  const [error, setError] = useState("");
  const transcript = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (transcript.current) transcript.current.scrollTop = transcript.current.scrollHeight;
  }, [messages]);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const response = await fetch("/api/chat");
        if (!active) return;
        if (response.status === 401) return setSignedOut(true);
        if (!response.ok) throw new Error("Could not load the conversation.");
        const data = await response.json();
        if (active) {
          setThreadId(data.threadId);
          setCart(data.cart);
          setMessages(data.messages);
        }
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : "Could not load the conversation.");
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => { active = false; };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const message = draft.trim();
    if (busy || !message) return;
    setBusy(true);
    setDraft("");
    setError("");
    const userMessage = { id: crypto.randomUUID(), role: "user", text: message };
    const assistantId = crypto.randomUUID();
    setMessages((rows) => [...rows, userMessage, { id: assistantId, role: "assistant", text: "", tools: [] }]);
    const editReply = (write: (row: ChatMessage) => ChatMessage) =>
      setMessages((rows) => rows.map((row) => row.id === assistantId ? write(row) : row));
    let completed = false;
    function receive(part: ChatEvent) {
      if (part.type === "thread") setThreadId(part.id);
      if (part.type === "cart") setCart(part.cart);
      if (part.type === "text") editReply((row) => ({ ...row, text: row.text + part.delta }));
      if (part.type === "tool") editReply((row) => ({ ...row, tools: [...(row.tools ?? []), part.activity] }));
      if (part.type === "done") {
        completed = true;
        setCart(part.cart);
        editReply((row) => ({ ...row, text: part.text, tools: part.tools, model: part.model }));
      }
    }

    try {
      const response = await fetch("/api/chat", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...(threadId ? { thread_id: threadId } : {}), message }),
      });
      if (response.status === 401) setSignedOut(true);
      if (!response.ok || !response.body) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.error?.message ?? body?.error ?? "Could not send your message.");
      }
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let pending = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        pending += value;
        let boundary = pending.indexOf("\n");
        while (boundary >= 0) {
          const row = pending.slice(0, boundary);
          pending = pending.slice(boundary + 1);
          if (row) receive(JSON.parse(row));
          boundary = pending.indexOf("\n");
        }
      }
      if (pending.trim()) receive(JSON.parse(pending));
      if (!completed) throw new Error("The response ended before it was saved. Reload to check the conversation.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send your message.");
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <p role="status">Loading Genie…</p>;
  if (signedOut) return <section className="panel"><p>Sign in to start a conversation.</p><Link href="/">Sign in</Link></section>;

  return <div className="genie-layout">
    <section className="panel conversation" aria-label="Genie conversation">
      <div className="heading">
        <h2>Conversation</h2>
        <button className="quiet" disabled={busy} onClick={async () => {
          setThreadId(null); setMessages([]); setError("");
          try {
            const response = await fetch("/api/cart", { method: "DELETE" });
            if (response.ok) setCart(await response.json());
          } catch { /* keep the visible cart if clearing fails */ }
        }}>New chat</button>
      </div>
      {messages.length === 0 && <p>Ask for a dish or tell Genie what you feel like eating.</p>}
      <div className="chat-messages" aria-live="polite" ref={transcript}>
        {messages.map((message) => <article className={message.role === "user" ? "chat-user" : "chat-genie"} key={message.id}>
          <strong>{message.role === "user" ? "You" : "Genie"}</strong>
          {message.tools?.length ? <ul className="chat-tools">{message.tools.map((entry, index) =>
            <li key={index}><code>{entry.tool}</code> {entry.detail}</li>)}</ul> : message.role === "assistant" && message.text ? <small>No tools called</small> : null}
          <p>{message.text || (busy ? "Working on your request…" : "")}</p>
        </article>)}
      </div>
      <form className="chat-entry" onSubmit={submit}>
        <label>Message<textarea value={draft} onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }}
          maxLength={1200} rows={2} required /></label>
        <button disabled={busy || !draft.trim()} type="submit">Send</button>
      </form>
      {error && <p role="alert">{error}</p>}
    </section>
    <aside className="panel" aria-label="Live cart">
      <h2>Cart</h2>
      {!cart?.items.length ? <p>Your cart is empty.</p> : <ul className="cart-lines">
        {cart.items.map((item) => <li key={item.dish_id}><span>{item.quantity} × {item.name}</span><strong>{formatPaise(item.line_total_paise)}</strong></li>)}
      </ul>}
      <p className="cart-total"><strong>Total</strong><strong>{formatPaise(cart?.total_paise ?? 0)}</strong></p>
    </aside>
  </div>;
}
