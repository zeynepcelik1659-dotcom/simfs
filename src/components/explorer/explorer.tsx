"use client";

import { useCallback, useMemo } from "react";
import { useDraggable, useDroppable } from "@dnd-kit/core";
import {
  ArrowUp,
  File as FileIcon,
  FileText,
  Folder,
  Home,
  Link2,
  Lock,
  Plus,
  Trash2,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { cn } from "@/lib/utils";
import { humanSize, humanTime } from "@/lib/fs/format";
import { modeToRwx } from "@/lib/fs/inode";
import { dirname, joinPath } from "@/lib/fs/path";
import { findNode, selectedDirPath } from "@/lib/tree-utils";
import { fsActions } from "@/lib/ui-actions";
import { useSim } from "@/store/sim";
import { useUi } from "@/store/ui";
import { groupName, userName } from "@/lib/auth/accounts";
import type { TreeNode } from "@/lib/fs/filesystem";

export function Explorer() {
  const tree = useSim((s) => s.tree);
  const version = useSim((s) => s.version);
  const select = useSim((s) => s.select);
  const ui = useUi();

  const dirPath = useSim((s) => {
    void s.version;
    return selectedDirPath();
  });

  void version;
  const dir = useMemo(() => findNode(tree, dirPath), [tree, dirPath]);
  const crumbs = useMemo(() => {
    const parts = dirPath.split("/").filter(Boolean);
    const out = [{ name: "/", path: "/" }];
    let cur = "";
    for (const p of parts) {
      cur = joinPath(cur || "/", p);
      out.push({ name: p, path: cur });
    }
    return out;
  }, [dirPath]);

  const { setNodeRef: setBgDrop, isOver: bgOver } = useDroppable({
    id: `drop:${dirPath}`,
  });

  if (!dir) {
    return (
      <div className="p-6 text-sm text-muted-foreground">
        {dirPath} okunamadı. Silinmiş olabilir.
      </div>
    );
  }

  const children = dir.children ?? [];

  return (
    <div className="flex h-full flex-col">
      {/* Yol çubuğu */}
      <div className="flex items-center gap-1 border-b px-3 py-2 text-sm">
        <Button
          size="icon-xs"
          variant="ghost"
          title="Üst dizin"
          disabled={dirPath === "/"}
          onClick={() => select(dirname(dirPath))}
        >
          <ArrowUp />
        </Button>
        <Button size="icon-xs" variant="ghost" title="Kök" onClick={() => select("/")}>
          <Home />
        </Button>
        <div className="mono flex min-w-0 flex-wrap items-center gap-0.5 overflow-hidden">
          {crumbs.map((c, i) => (
            <span key={c.path} className="flex items-center gap-0.5">
              {i > 0 && <span className="text-muted-foreground">/</span>}
              <button
                onClick={() => select(c.path)}
                className="rounded px-1 hover:bg-muted"
              >
                {c.name === "/" ? "" : c.name}
              </button>
            </span>
          ))}
        </div>

        <div className="ml-auto flex items-center gap-1">
          <Badge variant="secondary" className="mono text-[10px]">
            ino {dir.ino}
          </Badge>
          <Badge variant="secondary" className="mono text-[10px]">
            {modeToRwx(dir.mode, "dir")}
          </Badge>
          <Button size="xs" variant="outline" onClick={() => fsActions.newFolder(dirPath)}>
            <Folder /> Klasör
          </Button>
          <Button size="xs" variant="outline" onClick={() => fsActions.newFile(dirPath)}>
            <Plus /> Dosya
          </Button>
        </div>
      </div>

      {/* Liste */}
      <ContextMenu>
        <ContextMenuTrigger
          ref={setBgDrop}
          className={cn(
            "thin-scroll min-h-0 flex-1 overflow-auto",
            bgOver && "bg-emerald-500/10",
          )}
          render={<div />}
        >
          <table className="w-full text-sm">
            <thead className="sticky top-0 z-10 bg-background/95 backdrop-blur">
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="px-3 py-2 font-medium">Ad</th>
                <th className="px-2 py-2 font-medium">İzinler</th>
                <th className="px-2 py-2 font-medium">Sahip</th>
                <th className="px-2 py-2 font-medium">Grup</th>
                <th className="px-2 py-2 text-right font-medium">Boyut</th>
                <th className="px-2 py-2 text-right font-medium">Blok</th>
                <th className="px-2 py-2 text-right font-medium">inode</th>
                <th className="px-2 py-2 text-right font-medium">nlink</th>
                <th className="px-3 py-2 font-medium">Değişim</th>
              </tr>
            </thead>
            <tbody>
              {children.map((c) => (
                <Row key={c.path + c.ino} node={c} />
              ))}
              {children.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-3 py-10 text-center text-muted-foreground">
                    Bu dizin boş. Sağ tıklayarak veya yukarıdaki düğmelerle içerik
                    oluşturabilirsiniz.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </ContextMenuTrigger>

        <ContextMenuContent className="w-56">
          <ContextMenuItem onClick={() => fsActions.newFolder(dirPath)}>
            <Folder /> Yeni klasör
          </ContextMenuItem>
          <ContextMenuItem onClick={() => fsActions.newFile(dirPath)}>
            <FileIcon /> Yeni dosya
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem onClick={() => ui.openPermissions(dirPath)}>
            <Lock /> Bu dizinin izinleri
          </ContextMenuItem>
          <ContextMenuItem onClick={() => ui.openProperties(dirPath)}>
            Bu dizinin inode&apos;u
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>

      <div className="border-t px-3 py-1.5 text-xs text-muted-foreground">
        {children.length} girdi ·{" "}
        {children.filter((c) => c.type === "dir").length} dizin ·{" "}
        {children.filter((c) => c.type === "file").length} dosya ·{" "}
        toplam {humanSize(children.reduce((a, c) => a + c.size, 0))} ·{" "}
        {children.reduce((a, c) => a + c.blocks, 0)} blok
        <span className="ml-2 opacity-70">
          — sürükleyip bir klasörün üzerine bırakarak taşıyabilirsiniz
        </span>
      </div>
    </div>
  );
}

function Row({ node }: { node: TreeNode }) {
  const select = useSim((s) => s.select);
  const openEditor = useSim((s) => s.openEditor);
  const selected = useSim((s) => s.selectedPath === node.path);
  const highlighted = useSim((s) => s.highlight.inodes.includes(node.ino));
  const db = useSim((s) => s.db);
  const ui = useUi();
  const isDir = node.type === "dir";

  const { attributes, listeners, setNodeRef: setDragRef, isDragging } = useDraggable({
    id: node.path,
  });
  const { setNodeRef: setDropRef, isOver } = useDroppable({
    id: `drop:${node.path}`,
    disabled: !isDir,
  });

  const setRefs = useCallback(
    (el: HTMLTableRowElement | null) => {
      setDragRef(el);
      if (isDir) setDropRef(el);
    },
    [setDragRef, setDropRef, isDir],
  );

  const Icon =
    node.type === "symlink" ? Link2 : isDir ? Folder : node.name.match(/\.(md|txt|log|conf)$/) ? FileText : FileIcon;

  return (
    <ContextMenu>
      <ContextMenuTrigger
        ref={setRefs}
        {...listeners}
        {...attributes}
        onClick={() => select(node.path)}
        onDoubleClick={() => {
          if (isDir) select(node.path);
          else openEditor(node.path);
        }}
        className={cn(
          "cursor-pointer border-b transition-colors hover:bg-muted/50",
          selected && "bg-primary/10",
          highlighted && !selected && "bg-primary/5",
          isOver && isDir && "bg-emerald-500/20 outline outline-emerald-500",
          isDragging && "opacity-40",
        )}
        render={<tr />}
      >
        <td className="px-3 py-1.5">
          <span className="flex items-center gap-2">
            <Icon
              className={cn(
                "size-4 shrink-0",
                isDir ? "text-emerald-500" : node.type === "symlink" ? "text-fuchsia-500" : "text-indigo-400",
              )}
            />
            <span className="truncate">{node.name}</span>
            {node.type === "symlink" && (
              <span className="mono text-[10px] text-muted-foreground">→ {node.target}</span>
            )}
          </span>
        </td>
        <td className="mono px-2 py-1.5 text-xs">{modeToRwx(node.mode, node.type)}</td>
        <td className="px-2 py-1.5 text-xs">{userName(db, node.uid)}</td>
        <td className="px-2 py-1.5 text-xs">{groupName(db, node.gid)}</td>
        <td className="mono px-2 py-1.5 text-right text-xs">{humanSize(node.size)}</td>
        <td className="mono px-2 py-1.5 text-right text-xs">{node.blocks}</td>
        <td className="mono px-2 py-1.5 text-right text-xs text-muted-foreground">{node.ino}</td>
        <td
          className={cn(
            "mono px-2 py-1.5 text-right text-xs",
            node.nlink > (isDir ? 2 : 1) && "font-semibold text-amber-500",
          )}
        >
          {node.nlink}
        </td>
        <td className="px-3 py-1.5 text-xs text-muted-foreground">{humanTime(node.mtime)}</td>
      </ContextMenuTrigger>

      <ContextMenuContent className="w-60">
        {!isDir && (
          <ContextMenuItem onClick={() => openEditor(node.path)}>
            <FileText /> Düzenle
          </ContextMenuItem>
        )}
        {isDir && (
          <>
            <ContextMenuItem onClick={() => fsActions.newFolder(node.path)}>
              <Folder /> İçinde yeni klasör
            </ContextMenuItem>
            <ContextMenuItem onClick={() => fsActions.newFile(node.path)}>
              <FileIcon /> İçinde yeni dosya
            </ContextMenuItem>
          </>
        )}
        <ContextMenuSeparator />
        <ContextMenuItem onClick={() => fsActions.rename(node.path)}>
          Yeniden adlandır
        </ContextMenuItem>
        <ContextMenuItem onClick={() => ui.openPermissions(node.path)}>
          <Lock /> İzinler (chmod / chown)
        </ContextMenuItem>
        <ContextMenuItem onClick={() => ui.openProperties(node.path)}>
          Özellikler / inode
        </ContextMenuItem>
        {!isDir && (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem onClick={() => fsActions.hardLink(node.path)}>
              <Link2 /> Hard link
            </ContextMenuItem>
            <ContextMenuItem onClick={() => fsActions.symLink(node.path)}>
              <Link2 /> Sembolik bağ
            </ContextMenuItem>
            <ContextMenuItem onClick={() => fsActions.copy(node.path, `${node.path}.kopya`)}>
              Kopyala (yeni inode + yeni bloklar)
            </ContextMenuItem>
          </>
        )}
        <ContextMenuSeparator />
        <ContextMenuItem variant="destructive" onClick={() => fsActions.remove(node.path, isDir)}>
          <Trash2 /> Sil
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
