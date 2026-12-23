"use client";

import { useCallback } from "react";
import { useDraggable, useDroppable } from "@dnd-kit/core";
import {
  ChevronRight,
  File as FileIcon,
  FileText,
  Folder,
  FolderOpen,
  Link2,
  Lock,
  Plus,
} from "lucide-react";

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { modeToRwx } from "@/lib/fs/inode";
import { humanSize } from "@/lib/fs/format";
import type { TreeNode } from "@/lib/fs/filesystem";
import { useSim } from "@/store/sim";
import { useUi } from "@/store/ui";
import { fsActions } from "@/lib/ui-actions";
import { selectedDirPath } from "@/lib/tree-utils";

export function FileTree() {
  const tree = useSim((s) => s.tree);
  const version = useSim((s) => s.version);

  if (!tree) {
    return (
      <div className="p-4 text-sm text-muted-foreground">
        Dosya ağacı okunamadı. Diski <b>🔧 fsck --repair</b> ile onarmayı deneyin.
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b px-3 py-2">
        <div className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
          Dosya ağacı
        </div>
        <div className="flex gap-1">
          <Button
            size="icon-xs"
            variant="ghost"
            title="Kökte yeni klasör"
            onClick={() => fsActions.newFolder(selectedDirPath())}
          >
            <Plus />
          </Button>
        </div>
      </div>

      <div className="thin-scroll min-h-0 flex-1 overflow-auto py-1" key={version}>
        <TreeRow node={tree} depth={0} />
      </div>
    </div>
  );
}

function TreeRow({ node, depth }: { node: TreeNode; depth: number }) {
  const expanded = useSim((s) => s.expanded[node.path] ?? depth === 0);
  const selected = useSim((s) => s.selectedPath === node.path);
  const highlighted = useSim((s) => s.highlight.inodes.includes(node.ino));
  const toggleExpand = useSim((s) => s.toggleExpand);
  const select = useSim((s) => s.select);
  const openEditor = useSim((s) => s.openEditor);
  const ui = useUi();

  const isDir = node.type === "dir";

  const {
    attributes,
    listeners,
    setNodeRef: setDragRef,
    isDragging,
  } = useDraggable({ id: node.path, disabled: node.path === "/" });

  const { setNodeRef: setDropRef, isOver } = useDroppable({
    id: `drop:${node.path}`,
    disabled: !isDir,
  });

  const setRefs = useCallback(
    (el: HTMLElement | null) => {
      setDragRef(el);
      if (isDir) setDropRef(el);
    },
    [setDragRef, setDropRef, isDir],
  );

  const Icon =
    node.type === "symlink"
      ? Link2
      : isDir
        ? expanded
          ? FolderOpen
          : Folder
        : node.name.match(/\.(md|txt|log|conf|json)$/)
          ? FileText
          : FileIcon;

  return (
    <div>
      <ContextMenu>
        {/*
          Not: Base UI'da olay işleyicileri `render` içindeki elemana DEĞİL,
          doğrudan Trigger bileşenine verilmelidir; aksi halde bileşenin kendi
          props'ları tarafından ezilirler.
        */}
        <ContextMenuTrigger
          ref={setRefs}
          {...listeners}
          {...attributes}
          role="treeitem"
          aria-selected={selected}
          aria-expanded={isDir ? expanded : undefined}
          tabIndex={0}
          onClick={(e) => {
            e.stopPropagation();
            select(node.path);
            if (isDir) toggleExpand(node.path);
            else if (node.type === "file") openEditor(node.path);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              select(node.path);
              if (isDir) toggleExpand(node.path);
              else openEditor(node.path);
            }
          }}
          className={cn(
            "group flex cursor-pointer items-center gap-1.5 rounded-md py-1 pr-2 text-sm transition-colors",
            "hover:bg-muted/70",
            selected && "bg-primary/12 text-foreground ring-1 ring-primary/40",
            highlighted && !selected && "bg-primary/8",
            isOver && isDir && "bg-emerald-500/20 ring-1 ring-emerald-500",
            isDragging && "opacity-40",
          )}
          style={{ paddingLeft: `${depth * 12 + 6}px` }}
          render={<div />}
        >
          {isDir ? (
            <ChevronRight
              className={cn(
                "size-3.5 shrink-0 text-muted-foreground transition-transform",
                expanded && "rotate-90",
              )}
            />
          ) : (
            <span className="w-3.5 shrink-0" />
          )}

          <Icon
            className={cn(
              "size-4 shrink-0",
              isDir
                ? "text-emerald-500"
                : node.type === "symlink"
                  ? "text-fuchsia-500"
                  : "text-indigo-400",
            )}
          />

          <span className="truncate">{node.name === "/" ? "/ (kök)" : node.name}</span>

          {node.type === "symlink" && (
            <span className="mono truncate text-[10px] text-muted-foreground">
              → {node.target}
            </span>
          )}

          {node.nlink > (isDir ? 2 : 1) && (
            <span
              className="mono rounded bg-amber-500/15 px-1 text-[10px] text-amber-600 dark:text-amber-400"
              title={`${node.nlink} hard link`}
            >
              ↔{node.nlink}
            </span>
          )}

          {(node.mode & 0o1000) !== 0 && (
            <Lock className="size-3 text-amber-500" aria-label="sticky bit" />
          )}

          <span className="mono ml-auto hidden shrink-0 text-[10px] text-muted-foreground group-hover:inline">
            {modeToRwx(node.mode, node.type).slice(1)}
          </span>
          {!isDir && (
            <span className="mono shrink-0 text-[10px] text-muted-foreground">
              {humanSize(node.size)}
            </span>
          )}
        </ContextMenuTrigger>

        <ContextMenuContent className="w-60">
          {isDir && (
            <>
              <ContextMenuItem onClick={() => fsActions.newFolder(node.path)}>
                <Folder /> Yeni klasör
                <ContextMenuShortcut>⇧⌘N</ContextMenuShortcut>
              </ContextMenuItem>
              <ContextMenuItem onClick={() => fsActions.newFile(node.path)}>
                <FileIcon /> Yeni dosya
                <ContextMenuShortcut>⌘N</ContextMenuShortcut>
              </ContextMenuItem>
              <ContextMenuSeparator />
            </>
          )}
          {!isDir && (
            <ContextMenuItem onClick={() => openEditor(node.path)}>
              <FileText /> Düzenle
            </ContextMenuItem>
          )}
          <ContextMenuItem onClick={() => fsActions.rename(node.path)}>
            Yeniden adlandır
            <ContextMenuShortcut>F2</ContextMenuShortcut>
          </ContextMenuItem>
          <ContextMenuItem onClick={() => ui.openPermissions(node.path)}>
            <Lock /> İzinleri düzenle (chmod)
          </ContextMenuItem>
          <ContextMenuItem onClick={() => ui.openProperties(node.path)}>
            Özellikler / inode ayrıntısı
          </ContextMenuItem>
          <ContextMenuSeparator />
          {!isDir && (
            <>
              <ContextMenuItem onClick={() => fsActions.hardLink(node.path)}>
                <Link2 /> Hard link oluştur
              </ContextMenuItem>
              <ContextMenuItem onClick={() => fsActions.symLink(node.path)}>
                <Link2 /> Sembolik bağ oluştur
              </ContextMenuItem>
              <ContextMenuSeparator />
            </>
          )}
          <ContextMenuItem
            variant="destructive"
            onClick={() => fsActions.remove(node.path, isDir)}
          >
            Sil
            <ContextMenuShortcut>Del</ContextMenuShortcut>
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>

      {isDir && expanded && (
        <div role="group">
          {(node.children ?? []).map((c) => (
            <TreeRow key={c.path + c.ino} node={c} depth={depth + 1} />
          ))}
          {(node.children ?? []).length === 0 && (
            <div
              className="py-1 text-xs text-muted-foreground italic"
              style={{ paddingLeft: `${(depth + 1) * 12 + 24}px` }}
            >
              boş dizin
            </div>
          )}
        </div>
      )}
    </div>
  );
}
