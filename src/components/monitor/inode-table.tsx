"use client";

import { useMemo, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { humanSize } from "@/lib/fs/format";
import { modeToRwx } from "@/lib/fs/inode";
import { groupName, userName } from "@/lib/auth/accounts";
import { useSim } from "@/store/sim";

export function InodeTable() {
  const kernel = useSim((s) => s.kernel);
  const version = useSim((s) => s.version);
  const db = useSim((s) => s.db);
  const highlight = useSim((s) => s.highlight);
  const selectedInode = useSim((s) => s.selectedInode);
  const selectInode = useSim((s) => s.selectInode);
  const select = useSim((s) => s.select);
  const [filter, setFilter] = useState("");

  const rows = useMemo(() => {
    void version;
    if (!kernel) return [];
    const out = [];
    for (let ino = 1; ino < kernel.fs.layout.inodeCount; ino++) {
      const i = kernel.fs.tryInode(ino);
      if (!i) continue;
      const paths = kernel.fs.pathsOf(ino);
      out.push({ i, paths });
    }
    return out;
  }, [kernel, version]);

  const hot = useMemo(() => new Set(highlight.inodes), [highlight]);

  const filtered = filter
    ? rows.filter(
        (r) =>
          r.paths.some((p) => p.includes(filter)) || String(r.i.ino).includes(filter),
      )
    : rows;

  if (!kernel) return null;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <Input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="inode no veya yol ile filtrele…"
          className="mono h-7 text-xs"
        />
        <Badge variant="secondary" className="mono shrink-0 text-[10px]">
          {rows.length}/{kernel.fs.layout.inodeCount - 1}
        </Badge>
      </div>

      <div className="thin-scroll max-h-80 overflow-auto rounded-lg border">
        <table className="w-full text-[11px]">
          <thead className="sticky top-0 z-10 bg-muted/80 backdrop-blur">
            <tr className="text-left text-muted-foreground">
              <th className="px-2 py-1 font-medium">ino</th>
              <th className="px-1 py-1 font-medium">tip</th>
              <th className="px-1 py-1 font-medium">mod</th>
              <th className="px-1 py-1 font-medium">uid</th>
              <th className="px-1 py-1 font-medium">gid</th>
              <th className="px-1 py-1 text-right font-medium">boyut</th>
              <th className="px-1 py-1 text-right font-medium">blok</th>
              <th className="px-1 py-1 text-right font-medium">nlink</th>
              <th className="px-2 py-1 font-medium">yol</th>
            </tr>
          </thead>
          <tbody className="mono">
            {filtered.map(({ i, paths }) => (
              <tr
                key={i.ino}
                onClick={() => {
                  selectInode(i.ino);
                  if (paths[0]) select(paths[0]);
                }}
                className={cn(
                  "cursor-pointer border-b border-border/50 transition-colors hover:bg-muted/60",
                  hot.has(i.ino) && "bg-primary/15",
                  selectedInode === i.ino && "bg-primary/25 ring-1 ring-primary/50",
                )}
              >
                <td className="px-2 py-0.5 font-semibold">{i.ino}</td>
                <td className="px-1 py-0.5">
                  {i.type === "dir" ? "d" : i.type === "symlink" ? "l" : "-"}
                </td>
                <td className="px-1 py-0.5" title={modeToRwx(i.mode, i.type)}>
                  {(i.mode & 0o7777).toString(8).padStart(4, "0")}
                </td>
                <td className="px-1 py-0.5" title={userName(db, i.uid)}>
                  {i.uid}
                </td>
                <td className="px-1 py-0.5" title={groupName(db, i.gid)}>
                  {i.gid}
                </td>
                <td className="px-1 py-0.5 text-right">{humanSize(i.size)}</td>
                <td className="px-1 py-0.5 text-right">{i.blocks}</td>
                <td
                  className={cn(
                    "px-1 py-0.5 text-right",
                    i.nlink > (i.type === "dir" ? 2 : 1) && "font-bold text-amber-500",
                  )}
                >
                  {i.nlink}
                </td>
                <td className="max-w-40 truncate px-2 py-0.5 text-muted-foreground">
                  {paths.join(" , ") || "(yetim)"}
                </td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={9} className="px-2 py-6 text-center text-muted-foreground">
                  Eşleşen inode yok
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {selectedInode !== null && <InodeDetail ino={selectedInode} />}
    </div>
  );
}

function InodeDetail({ ino }: { ino: number }) {
  const kernel = useSim((s) => s.kernel);
  const version = useSim((s) => s.version);
  const detail = useMemo(() => {
    void version;
    if (!kernel) return null;
    const i = kernel.fs.tryInode(ino);
    if (!i) return null;
    return {
      inode: i,
      blocks: kernel.fs.fileBlocks(i),
      indirect: kernel.fs.indirectBlocks(i),
      raw: kernel.fs.inodeBytes(ino),
    };
  }, [kernel, ino, version]);

  if (!detail) return null;
  const { inode, blocks, indirect, raw } = detail;

  return (
    <div className="rounded-lg border bg-muted/20 p-2 text-[11px]">
      <div className="mb-1 flex flex-wrap items-center gap-1">
        <Badge className="mono">inode {ino}</Badge>
        <Badge variant="secondary" className="mono">
          {modeToRwx(inode.mode, inode.type)}
        </Badge>
        <Badge variant="secondary" className="mono">
          disk konumu: blok {raw.block} + {raw.offset} B
        </Badge>
      </div>
      <div className="mono grid gap-0.5">
        <div>
          <span className="text-muted-foreground">direct[0..11]:</span>{" "}
          {inode.direct.filter((b) => b >= 0).join(", ") || "—"}
        </div>
        <div>
          <span className="text-muted-foreground">tek dolaylı:</span>{" "}
          {inode.singleIndirect ?? "—"}
          <span className="ml-3 text-muted-foreground">çift dolaylı:</span>{" "}
          {inode.doubleIndirect ?? "—"}
        </div>
        <div>
          <span className="text-muted-foreground">veri blokları ({blocks.length}):</span>{" "}
          <span className="break-all">{blocks.join(", ") || "—"}</span>
        </div>
        {indirect.length > 0 && (
          <div>
            <span className="text-muted-foreground">dolaylı bloklar:</span>{" "}
            {indirect.join(", ")}
          </div>
        )}
        <div className="text-muted-foreground">
          strateji: {inode.policy} · atime/mtime/ctime kayıtlı
        </div>
      </div>
    </div>
  );
}
