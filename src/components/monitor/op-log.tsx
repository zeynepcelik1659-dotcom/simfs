"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { clockTime, microTime } from "@/lib/fs/format";
import { useSim } from "@/store/sim";
import type { OpResult, SimStep, StepKind } from "@/lib/fs/types";

const KIND_STYLE: Record<StepKind, { dot: string; label: string }> = {
  resolve: { dot: "bg-sky-500", label: "yol" },
  "perm-ok": { dot: "bg-emerald-500", label: "izin" },
  "perm-deny": { dot: "bg-destructive", label: "izin" },
  lookup: { dot: "bg-sky-400", label: "arama" },
  "alloc-inode": { dot: "bg-violet-500", label: "inode+" },
  "free-inode": { dot: "bg-violet-400", label: "inode−" },
  "alloc-block": { dot: "bg-indigo-500", label: "blok+" },
  "free-block": { dot: "bg-indigo-300", label: "blok−" },
  "write-block": { dot: "bg-blue-500", label: "yazma" },
  "read-block": { dot: "bg-cyan-500", label: "okuma" },
  "inode-update": { dot: "bg-fuchsia-500", label: "inode~" },
  dirent: { dot: "bg-emerald-600", label: "girdi" },
  journal: { dot: "bg-amber-500", label: "journal" },
  superblock: { dot: "bg-rose-500", label: "super" },
  quota: { dot: "bg-teal-500", label: "kota" },
  info: { dot: "bg-muted-foreground", label: "bilgi" },
  warn: { dot: "bg-amber-400", label: "uyarı" },
  error: { dot: "bg-destructive", label: "hata" },
  crash: { dot: "bg-destructive", label: "çökme" },
  done: { dot: "bg-emerald-500", label: "bitti" },
};

export function OpLog() {
  const steps = useSim((s) => s.steps);
  const label = useSim((s) => s.stepperLabel);
  const activeStep = useSim((s) => s.activeStep);
  const history = useSim((s) => s.history);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "nearest" });
  }, [activeStep]);

  return (
    <div className="flex flex-col gap-3">
      {/* Aktif işlem */}
      <div>
        <div className="mb-1 flex items-center gap-2">
          <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Son işlem
          </span>
          {label && (
            <Badge variant="secondary" className="mono max-w-full truncate text-[10px]">
              {label}
            </Badge>
          )}
        </div>

        {steps.length === 0 ? (
          <p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
            Henüz işlem yok. Bir klasör oluşturun veya bir dosyayı düzenleyip
            kaydedin — çekirdeğin attığı her adım burada tek tek görünecek.
          </p>
        ) : (
          <div className="thin-scroll max-h-72 space-y-1 overflow-auto rounded-lg border p-1.5">
            {steps.map((s, i) => (
              <StepRow key={s.n} step={s} active={i === activeStep} />
            ))}
            <div ref={endRef} />
          </div>
        )}
      </div>

      {/* Geçmiş */}
      <div>
        <div className="mb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
          İşlem geçmişi ({history.length})
        </div>
        <div className="thin-scroll max-h-72 space-y-1 overflow-auto">
          {history.slice(0, 60).map((h, i) => (
            <HistoryRow key={`${h.at}-${i}`} op={h} />
          ))}
          {history.length === 0 && (
            <p className="text-xs text-muted-foreground">Geçmiş boş.</p>
          )}
        </div>
      </div>
    </div>
  );
}

function StepRow({ step, active }: { step: SimStep; active: boolean }) {
  const style = KIND_STYLE[step.kind];
  const setHighlight = useSim((s) => s.setHighlight);

  return (
    <div
      onMouseEnter={() =>
        setHighlight({ blocks: step.blocks ?? [], inodes: step.inodes ?? [] })
      }
      className={cn(
        "flex gap-2 rounded-md px-1.5 py-1 text-[11px] transition-colors",
        active ? "bg-primary/15 ring-1 ring-primary/40" : "hover:bg-muted/60",
      )}
    >
      <span className="mono w-5 shrink-0 text-right text-muted-foreground">{step.n}</span>
      <span className={cn("mt-1 size-2 shrink-0 rounded-full", style.dot)} />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-1.5">
          <span className="font-medium break-words">{step.title}</span>
          <span className="mono ml-auto shrink-0 text-[10px] text-muted-foreground">
            {microTime(step.us)}
          </span>
        </div>
        {step.detail && (
          <div className="mt-0.5 break-words text-muted-foreground">{step.detail}</div>
        )}
        {(step.blocks?.length || step.inodes?.length) && (
          <div className="mono mt-0.5 flex flex-wrap gap-1 text-[9px] text-muted-foreground">
            {step.inodes && step.inodes.length > 0 && (
              <span className="rounded bg-violet-500/15 px-1">
                inode {step.inodes.join(",")}
              </span>
            )}
            {step.blocks && step.blocks.length > 0 && (
              <span className="rounded bg-indigo-500/15 px-1">
                blok {step.blocks.slice(0, 12).join(",")}
                {step.blocks.length > 12 ? "…" : ""}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function HistoryRow({ op }: { op: OpResult }) {
  const [open, setOpen] = useState(false);
  return (
    <div
      className={cn(
        "rounded-md border px-2 py-1 text-[11px]",
        !op.ok && (op.crashed ? "border-destructive/50 bg-destructive/5" : "border-destructive/40"),
      )}
    >
      <button
        className="flex w-full items-center gap-1.5 text-left"
        onClick={() => setOpen((v) => !v)}
      >
        {open ? (
          <ChevronDown className="size-3 shrink-0" />
        ) : (
          <ChevronRight className="size-3 shrink-0" />
        )}
        <span className="mono shrink-0 text-muted-foreground">{clockTime(op.at)}</span>
        <span className="shrink-0 rounded bg-muted px-1">{op.actor}</span>
        <span className="mono min-w-0 flex-1 truncate">{op.label}</span>
        <span
          className={cn(
            "shrink-0 rounded px-1 text-[10px]",
            op.ok ? "bg-emerald-500/15 text-emerald-500" : "bg-destructive/15 text-destructive",
          )}
        >
          {op.ok ? `${op.steps.length} adım` : (op.error?.code ?? "hata")}
        </span>
      </button>

      {open && (
        <div className="mt-1 space-y-0.5 border-t pt-1">
          {op.steps.map((s) => (
            <div key={s.n} className="flex gap-1.5">
              <span className="mono w-4 shrink-0 text-right text-muted-foreground">
                {s.n}
              </span>
              <span className={cn("mt-1 size-1.5 shrink-0 rounded-full", KIND_STYLE[s.kind].dot)} />
              <span className="min-w-0 flex-1 break-words">
                {s.title}
                {s.detail && (
                  <span className="block text-muted-foreground">{s.detail}</span>
                )}
              </span>
            </div>
          ))}
          {op.error && (
            <div className="mt-1 rounded bg-destructive/10 p-1 text-destructive">
              <b>{op.error.code}</b> — {op.error.message}
              {op.error.detail && <div className="opacity-80">{op.error.detail}</div>}
            </div>
          )}
          <div className="pt-1 text-right text-[10px] text-muted-foreground">
            toplam {microTime(op.us)}
          </div>
        </div>
      )}
    </div>
  );
}
