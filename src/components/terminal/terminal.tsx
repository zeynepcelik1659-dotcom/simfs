"use client";

import { useEffect, useRef, useState } from "react";
import { TerminalIcon, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { completions, runShellCommand, type ShellHost, type ShellLine } from "@/lib/fs/shell";
import { useSim } from "@/store/sim";
import type { CrashPhase, Op } from "@/lib/fs/types";

const CLS: Record<ShellLine["cls"], string> = {
  out: "text-foreground",
  err: "text-destructive",
  ok: "text-emerald-500",
  muted: "text-muted-foreground",
  accent: "text-sky-400",
  head: "font-semibold text-foreground",
};

const BANNER: ShellLine[] = [
  { text: "SimFS kabuğu (simsh) — gerçek çekirdeğe bağlı", cls: "head" },
  {
    text: "GUI ile aynı sistem çağrılarını kullanır. Komut listesi için `help` yazın.",
    cls: "muted",
  },
  { text: "", cls: "muted" },
];

export function Terminal() {
  const [lines, setLines] = useState<ShellLine[]>(BANNER);
  const [input, setInput] = useState("");
  const [history, setHistory] = useState<string[]>([]);
  const [histIdx, setHistIdx] = useState(-1);
  const [tabHint, setTabHint] = useState<string[]>([]);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const ctx = useSim((s) => s.ctx);
  const user = useSim((s) => s.user);
  const version = useSim((s) => s.version);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [lines]);

  function makeHost(): ShellHost {
    const s = useSim.getState();
    return {
      fs: s.kernel!.fs,
      ctx: s.ctx,
      db: s.db,
      run: (label: string, gen: Op<unknown>) => s.execNow(label, gen),
      setCwd: (p) => s.setCwd(p),
      setUmask: (m) => s.setUmask(m),
      setPolicy: (p) => s.setPolicy(p),
      setJournaling: (on) => s.setJournaling(on),
      armCrash: (phase: CrashPhase) => s.armCrash(phase),
      switchUser: (n) => s.switchUser(n),
      setSudo: (on) => s.setSudo(on),
      clear: () => setLines([]),
      refresh: () => s.refresh(),
    };
  }

  function submit() {
    const raw = input;
    const prompt = promptText();
    setInput("");
    setTabHint([]);
    if (!raw.trim()) {
      setLines((l) => [...l, { text: prompt, cls: "muted" }]);
      return;
    }
    setHistory((h) => [...h, raw]);
    setHistIdx(-1);

    const echo: ShellLine = { text: `${prompt}${raw}`, cls: "accent" };
    const res = runShellCommand(makeHost(), raw);
    setLines((l) => [...l, echo, ...res.lines]);
  }

  function promptText(): string {
    const name = user?.name ?? "misafir";
    const short = ctx.cwd === (user?.home ?? "") ? "~" : ctx.cwd;
    return `${name}@simfs:${short}${ctx.uid === 0 || ctx.elevated ? "#" : "$"} `;
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      e.preventDefault();
      submit();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (history.length === 0) return;
      const idx = histIdx < 0 ? history.length - 1 : Math.max(0, histIdx - 1);
      setHistIdx(idx);
      setInput(history[idx]);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      if (histIdx < 0) return;
      const idx = histIdx + 1;
      if (idx >= history.length) {
        setHistIdx(-1);
        setInput("");
      } else {
        setHistIdx(idx);
        setInput(history[idx]);
      }
    } else if (e.key === "Tab") {
      e.preventDefault();
      const s = useSim.getState();
      const cands = completions(s.kernel!.fs, s.ctx, input);
      if (cands.length === 1) {
        const parts = input.split(/\s+/);
        parts[parts.length - 1] = cands[0];
        setInput(parts.join(" "));
        setTabHint([]);
      } else if (cands.length > 1) {
        setTabHint(cands.slice(0, 24));
      }
    } else if (e.key === "l" && e.ctrlKey) {
      e.preventDefault();
      setLines([]);
    }
  }

  return (
    <div
      className="flex h-full flex-col bg-[oklch(0.16_0.01_250)] text-[13px] dark:bg-[oklch(0.13_0.01_250)]"
      onClick={() => inputRef.current?.focus()}
    >
      <div className="flex items-center gap-2 border-b border-white/10 px-3 py-1.5 text-xs text-white/70">
        <TerminalIcon className="size-3.5" />
        <span className="mono">simsh — {version} işlem</span>
        <Button
          size="icon-xs"
          variant="ghost"
          className="ml-auto text-white/60 hover:text-white"
          title="Ekranı temizle (Ctrl+L)"
          onClick={(e) => {
            e.stopPropagation();
            setLines([]);
          }}
        >
          <Trash2 />
        </Button>
      </div>

      <div className="thin-scroll mono min-h-0 flex-1 overflow-auto px-3 py-2 text-white/90">
        {lines.map((l, i) => (
          <div key={i} className={cn("break-words whitespace-pre-wrap", CLS[l.cls])}>
            {l.text || " "}
          </div>
        ))}

        {tabHint.length > 0 && (
          <div className="flex flex-wrap gap-x-4 text-white/50">
            {tabHint.map((c) => (
              <span key={c}>{c}</span>
            ))}
          </div>
        )}

        <div className="flex items-center">
          <span className="shrink-0 whitespace-pre text-sky-400">{promptText()}</span>
          <input
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKeyDown}
            spellCheck={false}
            autoComplete="off"
            className="mono flex-1 bg-transparent text-white outline-none"
            aria-label="Kabuk komutu"
          />
        </div>
        <div ref={bottomRef} />
      </div>
    </div>
  );
}
