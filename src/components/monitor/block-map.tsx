"use client";

import { useMemo } from "react";
import { X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { hexDump } from "@/lib/fs/format";
import { ROLE_LABEL } from "@/lib/fs/layout";
import { useSim } from "@/store/sim";
import type { BlockRole } from "@/lib/fs/types";

const LEGEND: { role: BlockRole; label: string }[] = [
  { role: "superblock", label: "Superblock" },
  { role: "journal", label: "Journal" },
  { role: "inode-bitmap", label: "Inode bitmap" },
  { role: "block-bitmap", label: "Blok bitmap" },
  { role: "inode-table", label: "Inode tablosu" },
  { role: "data-dir", label: "Dizin verisi" },
  { role: "data-file", label: "Dosya verisi" },
  { role: "indirect", label: "Dolaylı blok" },
  { role: "data-symlink", label: "Sembolik bağ" },
  { role: "free", label: "Boş" },
];

export function BlockMap() {
  const kernel = useSim((s) => s.kernel);
  const version = useSim((s) => s.version);
  const highlight = useSim((s) => s.highlight);
  const selectedBlock = useSim((s) => s.selectedBlock);
  const selectBlock = useSim((s) => s.selectBlock);
  const selectInode = useSim((s) => s.selectInode);

  const roles = useMemo(() => {
    void version;
    if (!kernel) return [] as BlockRole[];
    const out: BlockRole[] = [];
    for (let b = 0; b < kernel.fs.layout.totalBlocks; b++) out.push(kernel.fs.blockRole(b));
    return out;
  }, [kernel, version]);

  const hot = useMemo(() => new Set(highlight.blocks), [highlight]);

  if (!kernel) return null;
  const fs = kernel.fs;

  const detail = selectedBlock !== null ? fs.blockInfo(selectedBlock) : null;
  const bytes = selectedBlock !== null ? fs.img.blocks[selectedBlock] : null;

  return (
    <div className="flex flex-col gap-3">
      {/* Izgara */}
      <div
        className="grid gap-px"
        style={{ gridTemplateColumns: "repeat(48, minmax(0, 1fr))" }}
        role="img"
        aria-label="Disk blok haritası"
      >
        {roles.map((role, b) => (
          <button
            key={b}
            onClick={() => {
              selectBlock(b);
              const info = fs.blockInfo(b);
              if (info.ino >= 0) selectInode(info.ino);
            }}
            title={`Blok ${b} — ${ROLE_LABEL[role]}`}
            className={cn(
              "aspect-square rounded-[1px] transition-transform",
              `blk-${role}`,
              hot.has(b) && "blk-hot",
              selectedBlock === b && "outline outline-2 outline-foreground",
            )}
          />
        ))}
      </div>

      {/* Açıklama */}
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-muted-foreground">
        {LEGEND.map((l) => (
          <span key={l.role} className="flex items-center gap-1">
            <span className={cn("size-2.5 rounded-[2px]", `blk-${l.role}`)} />
            {l.label}
          </span>
        ))}
      </div>

      {/* Seçili blok ayrıntısı */}
      {selectedBlock !== null && bytes && detail && (
        <div className="rounded-lg border bg-muted/20 p-2">
          <div className="mb-2 flex flex-wrap items-center gap-1.5">
            <Badge className="mono">Blok {selectedBlock}</Badge>
            <Badge variant="secondary">{ROLE_LABEL[detail.role]}</Badge>
            {detail.ino >= 0 && (
              <Badge
                variant="secondary"
                className="mono cursor-pointer"
                onClick={() => selectInode(detail.ino)}
              >
                inode {detail.ino}
                {detail.index >= 0 && ` · mantıksal blok #${detail.index}`}
              </Badge>
            )}
            <Button
              size="icon-xs"
              variant="ghost"
              className="ml-auto"
              onClick={() => selectBlock(null)}
            >
              <X />
            </Button>
          </div>

          {detail.ino >= 0 && (
            <p className="mb-2 text-[11px] text-muted-foreground">
              {fs.pathsOf(detail.ino).join(", ") || "(yola bağlı değil — yetim olabilir)"}
            </p>
          )}

          <div className="thin-scroll mono max-h-44 overflow-auto rounded bg-background/70 p-2 text-[10px] leading-4">
            {hexDump(bytes.subarray(0, 256)).map((l) => (
              <div key={l.offset} className="whitespace-pre">
                <span className="text-muted-foreground">{l.offset}</span>{" "}
                <span>{l.hex}</span>{" "}
                <span className="text-sky-500">|{l.ascii}|</span>
              </div>
            ))}
            {bytes.length > 256 && (
              <div className="text-muted-foreground">
                … {bytes.length - 256} bayt daha (blok boyutu {bytes.length} B)
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
