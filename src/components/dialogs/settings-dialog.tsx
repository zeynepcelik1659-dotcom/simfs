"use client";

import { useRef, useState } from "react";
import { AlertTriangle, Download, Upload } from "lucide-react";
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
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { cn } from "@/lib/utils";
import { POLICY_LABEL } from "@/lib/fs/inode";
import { umaskToString } from "@/lib/fs/permissions";
import { persist } from "@/lib/persist";
import { useSim } from "@/store/sim";
import { useUi } from "@/store/ui";
import type { AllocPolicy } from "@/lib/fs/types";

const POLICIES: { key: AllocPolicy; desc: string }[] = [
  {
    key: "indexed",
    desc: "ext2 modeli: inode'da 12 doğrudan + tek/çift dolaylı işaretçi. Esnek, rastgele erişim hızlı, ek meta blok maliyeti var.",
  },
  {
    key: "contiguous",
    desc: "Dosya tek bir bitişik aralıkta. Sıralı okuma en hızlı, ama dosya büyüyünce taşınır ve DIŞ PARÇALANMA oluşur (ENOSPC alabilirsiniz).",
  },
  {
    key: "linked",
    desc: "Her blok bir sonrakini işaret eder (son 4 bayt). Parçalanma sorunu yok ama rastgele erişim O(n) ve her blokta 4 bayt kaybı var.",
  },
];

export function SettingsDialog() {
  const open = useUi((s) => s.settingsOpen);
  const setOpen = useUi((s) => s.setSettingsOpen);
  const kernel = useSim((s) => s.kernel);
  const ctx = useSim((s) => s.ctx);
  const setPolicy = useSim((s) => s.setPolicy);
  const setJournaling = useSim((s) => s.setJournaling);
  const setUmask = useSim((s) => s.setUmask);
  const formatDisk = useSim((s) => s.formatDisk);
  const exportJson = useSim((s) => s.exportJson);
  const importJson = useSim((s) => s.importJson);
  const version = useSim((s) => s.version);

  const [blocks, setBlocks] = useState(2048);
  const [blockSize, setBlockSize] = useState(512);
  const [inodes, setInodes] = useState(192);
  const fileRef = useRef<HTMLInputElement>(null);

  if (!kernel) return null;
  const sb = kernel.fs.img.super;
  void version;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="thin-scroll max-h-[85vh] overflow-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Ayarlar</DialogTitle>
          <DialogDescription>
            Bu ayarlar çekirdeğin davranışını gerçekten değiştirir; sonuçları blok
            haritasında ve işlem günlüğünde anında görünür.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-5">
          {/* Tahsis stratejisi */}
          <section className="grid gap-2">
            <h3 className="text-sm font-medium">Disk tahsis stratejisi</h3>
            <p className="text-xs text-muted-foreground">
              Yalnızca <b>yeni yazılan dosyalar</b> için geçerlidir. Dizinler her
              zaman indeksli tahsis kullanır.
            </p>
            {POLICIES.map((p) => (
              <button
                key={p.key}
                onClick={() => setPolicy(p.key)}
                className={cn(
                  "rounded-lg border p-2.5 text-left transition-colors hover:bg-muted/50",
                  sb.policy === p.key && "border-primary bg-primary/5 ring-1 ring-primary/40",
                )}
              >
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium">{POLICY_LABEL[p.key]}</span>
                  {sb.policy === p.key && <Badge className="text-[10px]">aktif</Badge>}
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground">{p.desc}</p>
              </button>
            ))}
          </section>

          {/* Journaling */}
          <section className="grid gap-2">
            <h3 className="text-sm font-medium">Journaling</h3>
            <label className="flex items-start gap-3 rounded-lg border p-2.5">
              <Switch
                checked={sb.journaling}
                onCheckedChange={(v) => setJournaling(Boolean(v))}
              />
              <span className="text-xs">
                <span className="block text-sm font-medium">
                  Write-ahead log etkin
                </span>
                <span className="text-muted-foreground">
                  Her değiştirici işlem önce günlüğe yazılır (TX_BEGIN → eski
                  görüntüler → TX_COMMIT → CHECKPOINT). Kapatırsanız çökme sonrası
                  yalnızca fsck ile kurtarma yapılabilir — dersteki farkı
                  göstermek için birebir senaryo.
                </span>
              </span>
            </label>
          </section>

          {/* umask */}
          <section className="grid gap-2">
            <h3 className="text-sm font-medium">umask</h3>
            <div className="flex flex-wrap items-center gap-2">
              {["022", "002", "077", "000"].map((m) => (
                <Button
                  key={m}
                  size="xs"
                  variant={umaskToString(ctx.umask) === m ? "default" : "outline"}
                  onClick={() => setUmask(parseInt(m, 8))}
                  className="mono"
                >
                  {m}
                </Button>
              ))}
              <span className="mono text-xs text-muted-foreground">
                yeni dosya {(0o666 & ~ctx.umask).toString(8)} · yeni dizin{" "}
                {(0o777 & ~ctx.umask).toString(8)}
              </span>
            </div>
          </section>

          {/* Biçimlendirme */}
          <section className="grid gap-2">
            <h3 className="text-sm font-medium">Diski yeniden biçimlendir (mkfs)</h3>
            <Alert variant="destructive">
              <AlertTriangle />
              <AlertTitle>Tüm dosyalar silinir</AlertTitle>
              <AlertDescription>
                Kullanıcı hesapları korunur ve ev dizinleri yeniden oluşturulur.
                Önce &quot;Anlık görüntü&quot; almanız önerilir.
              </AlertDescription>
            </Alert>
            <div className="grid grid-cols-3 gap-2">
              <div className="grid gap-1">
                <Label className="text-xs">Blok sayısı</Label>
                <Input
                  type="number"
                  value={blocks}
                  min={512}
                  max={8192}
                  onChange={(e) => setBlocks(Number(e.target.value))}
                  className="mono h-8"
                />
              </div>
              <div className="grid gap-1">
                <Label className="text-xs">Blok boyutu (B)</Label>
                <select
                  value={blockSize}
                  onChange={(e) => setBlockSize(Number(e.target.value))}
                  className="mono h-8 rounded-md border bg-transparent px-2 text-sm"
                >
                  {[256, 512, 1024, 2048].map((b) => (
                    <option key={b} value={b} className="bg-background">
                      {b}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid gap-1">
                <Label className="text-xs">Inode sayısı</Label>
                <Input
                  type="number"
                  value={inodes}
                  min={32}
                  max={1024}
                  onChange={(e) => setInodes(Number(e.target.value))}
                  className="mono h-8"
                />
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="destructive"
                size="sm"
                onClick={async () => {
                  await formatDisk({
                    totalBlocks: blocks,
                    blockSize,
                    inodeCount: inodes,
                  });
                  toast.success("Disk biçimlendirildi", {
                    description: `${blocks} blok × ${blockSize} B · ${inodes} inode`,
                  });
                  setOpen(false);
                }}
              >
                mkfs çalıştır
              </Button>
              <span className="mono text-xs text-muted-foreground">
                kapasite ≈ {((blocks * blockSize) / 1024).toFixed(0)} KB
              </span>
            </div>
          </section>

          {/* Dışa/içe aktarma */}
          <section className="grid gap-2">
            <h3 className="text-sm font-medium">Disk imajı</h3>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const blob = new Blob([exportJson()], { type: "application/json" });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement("a");
                  a.href = url;
                  a.download = `simfs-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "")}.json`;
                  a.click();
                  URL.revokeObjectURL(url);
                  toast.success("Disk imajı indirildi");
                }}
              >
                <Download /> JSON olarak dışa aktar
              </Button>

              <Button size="sm" variant="outline" onClick={() => fileRef.current?.click()}>
                <Upload /> İçe aktar
              </Button>
              <input
                ref={fileRef}
                type="file"
                accept="application/json"
                className="hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  try {
                    importJson(await f.text());
                    toast.success("Disk imajı yüklendi");
                    setOpen(false);
                  } catch {
                    toast.error("Geçersiz imaj dosyası");
                  }
                  e.target.value = "";
                }}
              />

              <Button
                size="sm"
                variant="destructive"
                onClick={async () => {
                  await persist.clearAll();
                  localStorage.clear();
                  sessionStorage.clear();
                  toast.success("Tüm veriler silindi", {
                    description: "Sayfa yeniden yükleniyor…",
                  });
                  setTimeout(() => location.reload(), 800);
                }}
              >
                Her şeyi sıfırla
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Dışa aktarılan JSON, tüm blokların ham içeriğini (base64), inode
              tablosunu ve journal&apos;ı içerir — hocanıza hazır senaryo teslim
              etmek için kullanabilirsiniz.
            </p>
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}
