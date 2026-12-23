"use client";

import { useMemo } from "react";
import { ShieldAlert, ShieldCheck } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { cn } from "@/lib/utils";
import { clockTime } from "@/lib/fs/format";
import { useSim } from "@/store/sim";
import type { JournalRecordKind } from "@/lib/fs/types";

const KIND_COLOR: Record<JournalRecordKind, string> = {
  TX_BEGIN: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
  BLOCK_IMAGE: "bg-indigo-500/15 text-indigo-500",
  INODE_IMAGE: "bg-violet-500/15 text-violet-500",
  SUPER_IMAGE: "bg-rose-500/15 text-rose-500",
  TX_COMMIT: "bg-emerald-500/15 text-emerald-500",
  CHECKPOINT: "bg-sky-500/15 text-sky-500",
};

export function JournalView() {
  const kernel = useSim((s) => s.kernel);
  const version = useSim((s) => s.version);
  const setJournaling = useSim((s) => s.setJournaling);

  const data = useMemo(() => {
    void version;
    if (!kernel) return null;
    const j = kernel.fs.img.journal;
    return {
      records: [...j.records].reverse().slice(0, 80),
      openTx: j.openTx,
      total: j.records.length,
      clean: kernel.fs.img.super.clean,
      journaling: kernel.fs.img.super.journaling,
    };
  }, [kernel, version]);

  if (!data) return null;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-xs">
          <Switch
            checked={data.journaling}
            onCheckedChange={(v) => setJournaling(Boolean(v))}
          />
          Journaling
        </label>
        <Badge
          variant="secondary"
          className={cn(
            "gap-1",
            data.clean ? "text-emerald-500" : "text-destructive",
          )}
        >
          {data.clean ? <ShieldCheck className="size-3" /> : <ShieldAlert className="size-3" />}
          {data.clean ? "temiz" : "KİRLİ"}
        </Badge>
        {data.openTx !== null && (
          <Badge variant="destructive" className="mono">
            açık TX#{data.openTx}
          </Badge>
        )}
        <Badge variant="secondary" className="mono text-[10px]">
          {data.total} kayıt
        </Badge>
      </div>

      {!data.journaling && (
        <Alert variant="destructive">
          <ShieldAlert />
          <AlertTitle>Journaling kapalı</AlertTitle>
          <AlertDescription>
            Bu modda bir çökme yaşanırsa yarım kalan değişiklikler diskte kalır:
            yetim inode, kayıp blok, bozuk nlink. ⚡ ile çökme yapıp 🔧 fsck
            çalıştırarak farkı görebilirsiniz.
          </AlertDescription>
        </Alert>
      )}

      <div className="thin-scroll max-h-72 space-y-0.5 overflow-auto rounded-lg border p-1.5">
        {data.records.map((r) => (
          <div key={r.seq} className="flex items-baseline gap-1.5 text-[11px]">
            <span className="mono w-8 shrink-0 text-right text-muted-foreground">
              #{r.seq}
            </span>
            <span className="mono shrink-0 text-muted-foreground">TX{r.tx}</span>
            <span className={cn("mono shrink-0 rounded px-1 text-[10px]", KIND_COLOR[r.kind])}>
              {r.kind}
            </span>
            <span className="min-w-0 flex-1 truncate" title={r.desc}>
              {r.desc}
            </span>
            {r.blockNo !== undefined && (
              <span className="mono shrink-0 text-[10px] text-muted-foreground">
                blk {r.blockNo}
              </span>
            )}
            {r.ino !== undefined && (
              <span className="mono shrink-0 text-[10px] text-muted-foreground">
                ino {r.ino}
              </span>
            )}
            <span className="mono shrink-0 text-[10px] text-muted-foreground">
              {clockTime(r.at)}
            </span>
          </div>
        ))}
        {data.records.length === 0 && (
          <p className="p-2 text-xs text-muted-foreground">
            Journal boş. Bir değiştirici işlem yapın (mkdir, kaydet, sil).
          </p>
        )}
      </div>

      <p className="text-[11px] text-muted-foreground">
        Sıra: <b>TX_BEGIN</b> → değişecek blokların/inode&apos;ların{" "}
        <b>eski görüntüleri</b> → <b>TX_COMMIT</b> → <b>CHECKPOINT</b>. Commit
        öncesi çökme olursa eski görüntüler geri yüklenir (undo) ve dosya sistemi
        tutarlı kalır.
      </p>
    </div>
  );
}
