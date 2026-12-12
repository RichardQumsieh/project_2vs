"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ProductShell } from "@/components/product-shell";
import { apiRequest } from "@/lib/api";

type Share = "private" | "deals";
type Fact = { id: string; key: string; label: string; category: string; value: string; share: Share };
type Progress = { known: number; total: number; percent: number };
type Question = { key: string; category: string; label: string; text: string; why: string | null };
type Line = { from: "sophia" | "you"; text: string };

const PRIVACY = "What you tell Sophia here is your own data with your own agent. It is stored for your account on the Sophia server, encrypted at rest, like her other memory. It is not part of your end-to-end encrypted chats. Facts stay private to your Sophia unless you mark them \"Use in deals\".";
const json = (body: unknown) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/** Web mirror of the mobile "getting to know you" interview and "What Sophia knows about me". */
export default function AboutMePage() {
  const [facts, setFacts] = useState<Fact[]>([]);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [question, setQuestion] = useState<Question | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const recent = useRef<{ question: string; answer: string }[]>([]);

  const load = useCallback(async () => {
    try {
      const result = await apiRequest<{ facts: Fact[]; progress: Progress }>("/sophia/profile");
      setFacts(result.facts);
      setProgress(result.progress);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn't load your profile.");
    }
  }, []);
  useEffect(() => {
    let alive = true;
    apiRequest<{ facts: Fact[]; progress: Progress }>("/sophia/profile")
      .then((result) => { if (alive) { setFacts(result.facts); setProgress(result.progress); } })
      .catch((cause: unknown) => { if (alive) setError(cause instanceof Error ? cause.message : "Couldn't load your profile."); });
    return () => { alive = false; };
  }, []);

  async function ask() {
    setBusy(true);
    setError("");
    try {
      const result = await apiRequest<{ question: Question | null; state: { progress: Progress } }>("/sophia/interview/next", json({ recent: recent.current, locale: navigator.language }));
      setProgress(result.state.progress);
      setQuestion(result.question);
      setLines((prev) => [...prev, { from: "sophia", text: result.question?.text ?? "That's all I wanted to ask for now. Thank you!" }]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Sophia couldn't ask right now.");
    } finally {
      setBusy(false);
    }
  }

  async function send(skip = false) {
    if (!question || busy) return;
    const text = skip ? "" : answer.trim();
    if (!skip && !text) return;
    setAnswer("");
    setLines((prev) => [...prev, { from: "you", text: skip ? "Skip" : text }]);
    setBusy(true);
    try {
      if (skip) await apiRequest("/sophia/interview/skip", json({ key: question.key }));
      else {
        const result = await apiRequest<{ ack: string }>("/sophia/interview/answer", json({ question: { key: question.key, category: question.category, text: question.text }, answer: text }));
        setLines((prev) => [...prev, { from: "sophia", text: result.ack }]);
      }
      recent.current = [...recent.current, { question: question.text, answer: skip ? "(skipped)" : text }].slice(-6);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "That didn't save.");
    }
    setBusy(false);
    await load();
    await ask();
  }

  async function update(id: string, body: { value?: string; share?: Share }) {
    await apiRequest("/sophia/profile/" + encodeURIComponent(id), { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => undefined);
    await load();
  }
  async function remove(id?: string) {
    await apiRequest(id ? "/sophia/profile/" + encodeURIComponent(id) : "/sophia/profile", { method: "DELETE" }).catch(() => undefined);
    await load();
  }

  return (
    <ProductShell title="What Sophia knows about me" subtitle="Sophia asks; you answer, skip or come back later.">
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="space-y-3 rounded-3xl border border-white/10 bg-white/[0.035] p-5">
          <div className="h-2 overflow-hidden rounded-full bg-white/10"><div className="h-2 rounded-full bg-violet-400" style={{ width: Math.max(4, progress?.percent ?? 0) + "%" }} /></div>
          <p className="text-sm text-white/60">{progress ? "Sophia knows " + progress.percent + "% of the essentials" : "Let Sophia get to know you"}</p>
          <div className="max-h-96 space-y-2 overflow-y-auto">
            {lines.map((line, index) => <p key={index} className={line.from === "sophia" ? "w-fit max-w-[85%] rounded-2xl bg-white/10 px-3 py-2 text-sm text-white" : "ml-auto w-fit max-w-[85%] rounded-2xl bg-violet-500 px-3 py-2 text-sm text-white"}>{line.text}</p>)}
          </div>
          {question ? <div className="flex gap-2">
            <input aria-label="Your answer" value={answer} onChange={(event) => setAnswer(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void send(); }} className="min-h-11 flex-1 rounded-full border border-white/15 bg-transparent px-4 text-sm text-white" placeholder="Your answer" />
            <button type="button" disabled={busy} onClick={() => void send()} className="rounded-full bg-white px-4 text-sm text-black">Send</button>
            <button type="button" disabled={busy} onClick={() => void send(true)} className="rounded-full border border-white/15 px-4 text-sm text-white/70">Skip</button>
          </div> : <button type="button" disabled={busy} onClick={() => void ask()} className="min-h-11 rounded-full bg-white px-4 text-sm text-black">{facts.length ? "Let Sophia ask a few more" : "Let Sophia get to know you"}</button>}
          {error ? <p className="text-sm text-red-300">{error}</p> : null}
          <p className="text-xs leading-relaxed text-white/45">{PRIVACY}</p>
        </section>
        <section className="space-y-2 rounded-3xl border border-white/10 bg-white/[0.035] p-5">
          {facts.length === 0 ? <p className="text-sm text-white/55">Sophia hasn&apos;t learned anything by asking yet.</p> : null}
          {facts.map((fact) => <div key={fact.id} className="flex items-start gap-3 rounded-2xl border border-white/10 p-3">
            <div className="flex-1">
              <p className="text-xs text-white/50">{fact.label}</p>
              <p className="text-sm text-white">{fact.value}</p>
              <button type="button" onClick={() => void update(fact.id, { share: fact.share === "deals" ? "private" : "deals" })} className="text-xs text-teal-300">{fact.share === "deals" ? "✓ Use in deals and negotiations" : "Private to your Sophia · use in deals"}</button>
            </div>
            <button type="button" onClick={() => { const value = window.prompt("Edit " + fact.label, fact.value); if (value && value.trim()) void update(fact.id, { value: value.trim() }); }} className="text-xs text-white/60">Edit</button>
            <button type="button" onClick={() => void remove(fact.id)} className="text-xs text-red-300">Delete</button>
          </div>)}
          {facts.length ? <button type="button" onClick={() => { if (window.confirm("Forget everything Sophia learned by asking?")) void remove(); }} className="text-sm text-red-300">Forget everything</button> : null}
        </section>
      </div>
    </ProductShell>
  );
}
