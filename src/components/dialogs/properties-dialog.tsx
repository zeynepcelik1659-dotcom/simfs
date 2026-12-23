"use client";

import { useMemo } from "react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { hexDump, humanSize, humanTime } from "@/lib/fs/format";
import { modeToRwx, POLICY_LABEL } from "@/lib/fs/inode";
import { groupName, userName } from "@/lib/auth/accounts";
import { useSim } from "@/store/sim";
import { useUi } from "@/store/ui";

export function PropertiesDialog() {
  const path = useUi((s) => s.propertiesPath);
  const close = useUi((s) => s.openProperties);
  const kernel = useSim((s) => s.kernel);
  const db = useSim((s) => s.db);
  const version = useSim((s) => s.version);
  const selectBlock = useSim((s) => s.selectBlock);

  const data = useMemo(() => {
    void version;
    if (!path || !kernel) return null;
    try {
      const parts = path.split("/").filter(Boolean);
      let ino = 1;
      for (const p of parts) {
        const dir = kernel.fs.inodeAt(ino);
        const hit = kernel.fs.readDirEntries(dir).find((e) => e.name === p);
        if (!hit) return null;
        ino = hit.ino;
      }
      const inode = kernel.fs.inodeAt(ino);
      return {
        ino,
        inode,
        blocks: kernel.fs.fileBlocks(inode),
        indirect: kernel.fs.indirectBlocks(inode),
        paths: kernel.fs.pathsOf(ino),
        raw: kernel.fs.inodeBytes(ino),
        target: inode.type === "symlink" ? kernel.fs.readFileText(inode) : null,
      };
    } catch {
      return null;
    }
  }, [path, kernel, version]);

  if (!path) return null;

  return (
    <Dialog open onOpenChange={() => close(null)}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Özellikler — inode ayrıntısı</DialogTitle>
          <DialogDescription className="mono break-all">{path}</DialogDescription>
        </DialogHeader>

        {!data ? (
          <p className="text-sm text-muted-foreground">Bu yol okunamadı.</p>
        ) : (
          <div className="grid gap-3">
            <div className="grid grid-cols-2 gap-1.5 text-xs sm:grid-cols-3">
              <Field label="inode" value={String(data.ino)} mono />
              <Field label="tür" value={data.inode.type} />
              <Field
                label="izinler"
                value={`${modeToRwx(data.inode.mode, data.inode.type)} (${(data.inode.mode & 0o7777).toString(8).padStart(4, "0")})`}
                mono
              />
              <Field
                label="sahip"
                value={`${userName(db, data.inode.uid)} (${data.inode.uid})`}
              />
              <Field
                label="grup"
                value={`${groupName(db, data.inode.gid)} (${data.inode.gid})`}
              />
              <Field label="nlink" value={String(data.inode.nlink)} mono />
              <Field label="boyut" value={`${data.inode.size} B (${humanSize(data.inode.size)})`} mono />
              <Field label="blok sayısı" value={String(data.inode.blocks)} mono />
              <Field label="strateji" value={POLICY_LABEL[data.inode.policy]} />
              <Field label="oluşturma" value={humanTime(data.inode.crtime)} />
              <Field label="değişim (mtime)" value={humanTime(data.inode.mtime)} />
              <Field label="erişim (atime)" value={humanTime(data.inode.atime)} />
            </div>

            {data.target && (
              <div className="rounded-lg border bg-muted/20 p-2 text-xs">
                <span className="text-muted-foreground">Sembolik bağ hedefi: </span>
                <span className="mono">{data.target}</span>
              </div>
            )}

            {data.paths.length > 1 && (
              <div className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-2 text-xs">
                <div className="font-medium text-amber-500">
                  Bu inode&apos;a {data.paths.length} farklı ad işaret ediyor (hard link)
                </div>
                <div className="mono mt-1">{data.paths.join("  ·  ")}</div>
                <p className="mt-1 text-muted-foreground">
                  Bunlardan birini silmek veriyi silmez; yalnızca nlink 1 azalır.
                  Veri ancak nlink 0 olunca serbest kalır.
                </p>
              </div>
            )}

            <div>
              <div className="mb-1 text-xs font-medium">
                Veri blokları ({data.blocks.length})
              </div>
              <div className="flex flex-wrap gap-1">
                {data.blocks.map((b, i) => {
                  const contiguous = i === 0 || b === data.blocks[i - 1] + 1;
                  return (
                    <button
                      key={b}
                      onClick={() => selectBlock(b)}
                      title={`mantıksal #${i} → fiziksel ${b}${contiguous ? "" : " (sıçrama)"}`}
                      className={cn(
                        "mono rounded px-1.5 py-0.5 text-[10px]",
                        contiguous
                          ? "bg-indigo-500/15 text-indigo-500"
                          : "bg-destructive/15 text-destructive",
                      )}
                    >
                      {b}
                    </button>
                  );
                })}
                {data.blocks.length === 0 && (
                  <span className="text-xs text-muted-foreground">
                    Hiç veri bloğu yok (boş dosya — inode var, blok yok)
                  </span>
                )}
              </div>
              {data.indirect.length > 0 && (
                <div className="mt-1.5">
                  <span className="text-xs text-muted-foreground">Dolaylı bloklar: </span>
                  {data.indirect.map((b) => (
                    <button
                      key={b}
                      onClick={() => selectBlock(b)}
                      className="mono mr-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-600 dark:text-amber-400"
                    >
                      {b}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div>
              <div className="mb-1 text-xs font-medium">
                Inode&apos;un diskteki ham gösterimi — blok {data.raw.block}, ofset{" "}
                {data.raw.offset} ({data.raw.bytes.length} bayt)
              </div>
              <div className="thin-scroll mono max-h-40 overflow-auto rounded bg-muted/30 p-2 text-[10px] leading-4">
                {hexDump(data.raw.bytes, 0).map((l) => (
                  <div key={l.offset} className="whitespace-pre">
                    <span className="text-muted-foreground">{l.offset}</span> {l.hex}{" "}
                    <span className="text-sky-500">|{l.ascii}|</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Field({
  label,
  value,
  mono,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-2 rounded border px-2 py-1">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <Badge variant="secondary" className={cn("truncate", mono && "mono")}>
        {value}
      </Badge>
    </div>
  );
}
