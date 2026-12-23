"use client";

import { useState } from "react";
import { Camera, RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { humanTime } from "@/lib/fs/format";
import { useSim } from "@/store/sim";
import { useUi } from "@/store/ui";

export function SnapshotsDialog() {
  const open = useUi((s) => s.snapshotsOpen);
  const setOpen = useUi((s) => s.setSnapshotsOpen);
  const snapshots = useSim((s) => s.snapshots);
  const take = useSim((s) => s.takeSnapshot);
  const restore = useSim((s) => s.restoreSnapshot);
  const remove = useSim((s) => s.deleteSnapshot);
  const [name, setName] = useState("");

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Anlık görüntüler (snapshot)</DialogTitle>
          <DialogDescription>
            Diskin o anki tam kopyası alınır: bloklar, inode tablosu, bitmap&apos;ler
            ve journal. Bir senaryoyu denemeden önce görüntü alıp sonra geri
            dönebilirsiniz.
          </DialogDescription>
        </DialogHeader>

        <form
          className="flex gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const n = name.trim() || `görüntü-${snapshots.length + 1}`;
            await take(n);
            setName("");
            toast.success(`Anlık görüntü alındı: ${n}`);
          }}
        >
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="görüntü adı (örn. çökme öncesi)"
            className="h-8"
          />
          <Button type="submit" size="sm">
            <Camera /> Al
          </Button>
        </form>

        <div className="thin-scroll max-h-72 space-y-1.5 overflow-auto">
          {snapshots.map((s) => (
            <div
              key={s.id}
              className="flex items-center gap-2 rounded-lg border px-2 py-1.5 text-sm"
            >
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{s.name}</div>
                <div className="text-[11px] text-muted-foreground">
                  {humanTime(s.at)} · {s.image.super.layout.totalBlocks} blok ·{" "}
                  {s.image.inodes.filter(Boolean).length} inode
                </div>
              </div>
              <Badge variant="secondary" className="mono text-[10px]">
                {s.image.super.clean ? "temiz" : "kirli"}
              </Badge>
              <Button
                size="icon-xs"
                variant="outline"
                title="Geri yükle"
                onClick={async () => {
                  await restore(s.id);
                  toast.success(`Geri yüklendi: ${s.name}`);
                  setOpen(false);
                }}
              >
                <RotateCcw />
              </Button>
              <Button
                size="icon-xs"
                variant="ghost"
                title="Sil"
                onClick={() => remove(s.id)}
              >
                <Trash2 />
              </Button>
            </div>
          ))}
          {snapshots.length === 0 && (
            <p className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
              Henüz anlık görüntü yok.
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
