"use client";

import { useEffect, useState } from "react";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { FileText, FolderTree, ScrollText, Terminal as TermIcon, Users, GitCompare } from "lucide-react";
import { toast } from "sonner";

import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { TopBar } from "@/components/topbar";
import { StepPlayer } from "@/components/step-player";
import { FileTree } from "@/components/tree/file-tree";
import { Explorer } from "@/components/explorer/explorer";
import { TextEditor } from "@/components/editor/text-editor";
import { Terminal } from "@/components/terminal/terminal";
import { MonitorPanel } from "@/components/monitor/monitor-panel";
import { AdminPanel } from "@/components/admin/admin-panel";
import { ComparePanel } from "@/components/compare/compare-panel";
import { PromptDialog } from "@/components/dialogs/prompt-dialog";
import { ConfirmDialog } from "@/components/dialogs/confirm-dialog";
import { PermissionsDialog } from "@/components/dialogs/permissions-dialog";
import { PropertiesDialog } from "@/components/dialogs/properties-dialog";
import { SettingsDialog } from "@/components/dialogs/settings-dialog";
import { SnapshotsDialog } from "@/components/dialogs/snapshots-dialog";
import { TourDialog } from "@/components/dialogs/tour-dialog";
import { fsActions } from "@/lib/ui-actions";
import { basename, dirname } from "@/lib/fs/path";
import { findNode, selectedDirPath } from "@/lib/tree-utils";
import { useSim } from "@/store/sim";
import { useUi } from "@/store/ui";

export function Dashboard() {
  const tab = useSim((s) => s.tab);
  const setTab = useSim((s) => s.setTab);
  const bootMessage = useSim((s) => s.bootMessage);
  const [dragging, setDragging] = useState<string | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  );

  useEffect(() => {
    if (bootMessage) {
      toast.info("Disk bağlandı", { description: bootMessage });
    }
    // yalnızca ilk açılışta
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* --------------------------- Kısayollar --------------------------- */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = document.activeElement;
      const typing =
        el instanceof HTMLInputElement ||
        el instanceof HTMLTextAreaElement ||
        (el as HTMLElement | null)?.isContentEditable;

      if ((e.ctrlKey || e.metaKey) && e.key === "`") {
        e.preventDefault();
        setTab(useSim.getState().tab === "terminal" ? "explorer" : "terminal");
        return;
      }
      if (typing) return;

      const s = useSim.getState();
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        fsActions.newFolder(selectedDirPath());
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "n") {
        e.preventDefault();
        fsActions.newFile(selectedDirPath());
      } else if (e.key === "F2" && s.selectedPath) {
        e.preventDefault();
        fsActions.rename(s.selectedPath);
      } else if (e.key === "Delete" && s.selectedPath && s.selectedPath !== "/") {
        e.preventDefault();
        const node = findNode(s.tree, s.selectedPath);
        fsActions.remove(s.selectedPath, node?.type === "dir");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setTab]);

  /* --------------------------- Sürükle-bırak ------------------------ */
  function onDragEnd(e: DragEndEvent) {
    setDragging(null);
    const from = String(e.active.id);
    const overId = e.over ? String(e.over.id) : null;
    if (!overId || !overId.startsWith("drop:")) return;
    const toDir = overId.slice(5);
    if (from === toDir) return;
    if (dirname(from) === toDir) {
      toast.info("Zaten bu dizinde", {
        description: `${basename(from)} halihazırda ${toDir} içinde.`,
      });
      return;
    }
    if (toDir.startsWith(from + "/")) {
      toast.error("EINVAL: Geçersiz taşıma", {
        description: "Bir dizin kendi alt dizinine taşınamaz (döngü oluşurdu).",
      });
      return;
    }
    fsActions.move(from, toDir);
  }

  function onDragStart(e: DragStartEvent) {
    setDragging(String(e.active.id));
  }

  return (
    <DndContext sensors={sensors} onDragStart={onDragStart} onDragEnd={onDragEnd}>
      <div className="flex h-dvh flex-col overflow-hidden">
        <TopBar />

        <div className="flex min-h-0 flex-1">
          {/* Sol: ağaç */}
          <aside className="hidden w-64 shrink-0 border-r md:block xl:w-72">
            <FileTree />
          </aside>

          {/* Orta */}
          <main className="flex min-w-0 flex-1 flex-col">
            <Tabs
              value={tab}
              onValueChange={(v) => setTab(v as typeof tab)}
              className="gap-0 border-b px-2 py-1.5"
            >
              <TabsList variant="line">
                <TabsTrigger value="explorer">
                  <FolderTree /> Gezgin
                </TabsTrigger>
                <TabsTrigger value="editor">
                  <FileText /> Editör
                </TabsTrigger>
                <TabsTrigger value="terminal">
                  <TermIcon /> Terminal
                </TabsTrigger>
                <TabsTrigger value="admin">
                  <Users /> Yönetim
                </TabsTrigger>
                <TabsTrigger value="compare">
                  <GitCompare /> Karşılaştırma
                </TabsTrigger>
              </TabsList>
            </Tabs>

            <div className="min-h-0 flex-1">
              {tab === "explorer" && <Explorer />}
              {tab === "editor" && <TextEditor />}
              {tab === "terminal" && <Terminal />}
              {tab === "admin" && <AdminPanel />}
              {tab === "compare" && <ComparePanel />}
            </div>
          </main>

          {/* Sağ: izleme */}
          <aside className="hidden w-[380px] shrink-0 border-l lg:block 2xl:w-[440px]">
            <MonitorPanel />
          </aside>
        </div>

        <StepPlayer />

        {/* Küçük ekranlarda izleme paneline erişim */}
        <div className="border-t p-2 lg:hidden">
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <ScrollText className="size-3.5" />
            İzleme paneli (blok haritası, inode tablosu, journal) geniş ekranda
            görünür — pencereyi genişletin.
          </p>
        </div>
      </div>

      <DragOverlay dropAnimation={null}>
        {dragging && (
          <div className="mono rounded-md border bg-popover px-2 py-1 text-xs shadow-lg">
            {basename(dragging)}
          </div>
        )}
      </DragOverlay>

      {/* Diyaloglar */}
      <PromptDialog />
      <ConfirmDialog />
      <PermissionsDialog />
      <PropertiesDialog />
      <SettingsDialog />
      <SnapshotsDialog />
      <TourDialog />
      <UiBridge />
    </DndContext>
  );
}

/** useUi'yi mount ederek diyalogların yeniden çizimini tetikler. */
function UiBridge() {
  useUi();
  return null;
}
