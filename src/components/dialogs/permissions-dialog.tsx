"use client";

import { useMemo, useState } from "react";
import { Info } from "lucide-react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { cn } from "@/lib/utils";
import { modeToRwx, S_ISGID, S_ISUID, S_ISVTX } from "@/lib/fs/inode";
import { findNode } from "@/lib/tree-utils";
import { fsActions } from "@/lib/ui-actions";
import { useSim } from "@/store/sim";
import { useUi } from "@/store/ui";

const CLASSES = [
  { key: "owner", label: "Sahip (u)", shift: 6 },
  { key: "group", label: "Grup (g)", shift: 3 },
  { key: "other", label: "Diğer (o)", shift: 0 },
] as const;

const BITS = [
  { key: "r", label: "r", value: 4 },
  { key: "w", label: "w", value: 2 },
  { key: "x", label: "x", value: 1 },
] as const;

const MEANING_FILE: Record<string, string> = {
  r: "Dosyanın içeriğini okuyabilir",
  w: "Dosyayı değiştirebilir",
  x: "Dosyayı program olarak çalıştırabilir",
};

const MEANING_DIR: Record<string, string> = {
  r: "Dizin içeriğini LİSTELEYEBİLİR (ls)",
  w: "Dizin içinde dosya oluşturabilir / silebilir",
  x: "Dizinin İÇİNDEN GEÇEBİLİR (cd, yol çözümleme)",
};

export function PermissionsDialog() {
  const path = useUi((s) => s.permissionsPath);
  const close = useUi((s) => s.openPermissions);
  const tree = useSim((s) => s.tree);
  const version = useSim((s) => s.version);

  const node = useMemo(() => (path ? findNode(tree, path) : null), [tree, path]);
  void version;

  if (!path) return null;
  if (!node) {
    return (
      <Dialog open onOpenChange={() => close(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>İzinler</DialogTitle>
            <DialogDescription>Bu yol okunamadı.</DialogDescription>
          </DialogHeader>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <PermForm
      key={`${node.path}-${node.mode}-${node.uid}-${node.gid}`}
      node={node}
      onClose={() => close(null)}
    />
  );
}

function PermForm({
  node,
  onClose,
}: {
  node: NonNullable<ReturnType<typeof findNode>>;
  onClose: () => void;
}) {
  const db = useSim((s) => s.db);
  const ctx = useSim((s) => s.ctx);

  const [mode, setMode] = useState(node.mode);
  const [octal, setOctal] = useState((node.mode & 0o7777).toString(8).padStart(4, "0"));
  const [uid, setUid] = useState<number>(node.uid);
  const [gid, setGid] = useState<number>(node.gid);
  const path = node.path;
  const isDir = node.type === "dir";
  const meaning = isDir ? MEANING_DIR : MEANING_FILE;
  const canChown = ctx.uid === 0 || ctx.elevated;

  function setBit(shift: number, value: number, on: boolean) {
    const next = on ? mode | (value << shift) : mode & ~(value << shift);
    setMode(next);
    setOctal((next & 0o7777).toString(8).padStart(4, "0"));
  }

  function setSpecial(bit: number, on: boolean) {
    const next = on ? mode | bit : mode & ~bit;
    setMode(next);
    setOctal((next & 0o7777).toString(8).padStart(4, "0"));
  }

  function applyOctal(v: string) {
    setOctal(v);
    if (/^[0-7]{1,4}$/.test(v)) setMode(parseInt(v, 8) & 0o7777);
  }

  function apply() {
    if (!path) return;
    fsActions.chmod(path, mode);
    if (canChown && (uid !== node!.uid || gid !== node!.gid)) {
      fsActions.chown(path, uid !== node!.uid ? uid : null, gid !== node!.gid ? gid : null);
    }
    onClose();
  }

  return (
    <Dialog open onOpenChange={() => onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>İzinler — chmod</DialogTitle>
          <DialogDescription className="mono break-all">{node.path}</DialogDescription>
        </DialogHeader>

        <div className="grid gap-4">
          {/* Izgara */}
          <div className="rounded-lg border">
            <div className="grid grid-cols-4 border-b bg-muted/40 text-xs font-medium">
              <div className="px-2 py-1.5">Sınıf</div>
              {BITS.map((b) => (
                <div key={b.key} className="px-2 py-1.5 text-center">
                  {b.label}
                </div>
              ))}
            </div>
            {CLASSES.map((c) => (
              <div key={c.key} className="grid grid-cols-4 border-b last:border-0">
                <div className="px-2 py-2 text-xs">{c.label}</div>
                {BITS.map((b) => {
                  const on = ((mode >> c.shift) & b.value) !== 0;
                  return (
                    <div key={b.key} className="flex justify-center py-2">
                      <Checkbox
                        checked={on}
                        onCheckedChange={(v) => setBit(c.shift, b.value, Boolean(v))}
                        aria-label={`${c.label} ${b.label}`}
                      />
                    </div>
                  );
                })}
              </div>
            ))}
          </div>

          {/* Özel bitler */}
          <div className="grid gap-1.5 text-xs">
            <SpecialBit
              label="setuid (u+s)"
              desc="Çalıştırıldığında dosya sahibinin yetkisiyle çalışır"
              checked={(mode & S_ISUID) !== 0}
              onChange={(v) => setSpecial(S_ISUID, v)}
            />
            <SpecialBit
              label="setgid (g+s)"
              desc={
                isDir
                  ? "Bu dizinde oluşturulan dosyalar dizinin grubunu miras alır"
                  : "Çalıştırıldığında dosya grubunun yetkisiyle çalışır"
              }
              checked={(mode & S_ISGID) !== 0}
              onChange={(v) => setSpecial(S_ISGID, v)}
            />
            <SpecialBit
              label="sticky (+t)"
              desc={
                isDir
                  ? "Yalnızca sahibi kendi girdisini silebilir (/tmp modeli)"
                  : "Dosyalarda etkisizdir"
              }
              checked={(mode & S_ISVTX) !== 0}
              onChange={(v) => setSpecial(S_ISVTX, v)}
            />
          </div>

          {/* Oktal + önizleme */}
          <div className="flex flex-wrap items-end gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="octal" className="text-xs">
                Oktal
              </Label>
              <Input
                id="octal"
                value={octal}
                onChange={(e) => applyOctal(e.target.value)}
                className="mono h-8 w-24"
              />
            </div>
            <div className="grid gap-1.5">
              <span className="text-xs text-muted-foreground">Sonuç</span>
              <Badge className="mono text-sm">{modeToRwx(mode, node.type)}</Badge>
            </div>
            <div className="grid gap-1.5">
              <span className="text-xs text-muted-foreground">Önce</span>
              <Badge variant="secondary" className="mono text-sm">
                {modeToRwx(node.mode, node.type)}
              </Badge>
            </div>
            <div className="ml-auto flex gap-1">
              {[
                { l: "755", v: 0o755 },
                { l: "644", v: 0o644 },
                { l: "700", v: 0o700 },
                { l: "1777", v: 0o1777 },
              ].map((p) => (
                <Button
                  key={p.l}
                  size="xs"
                  variant="outline"
                  onClick={() => {
                    setMode(p.v);
                    setOctal(p.v.toString(8).padStart(4, "0"));
                  }}
                >
                  {p.l}
                </Button>
              ))}
            </div>
          </div>

          {/* Sahiplik */}
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label className="text-xs">Sahip (chown)</Label>
              <select
                value={uid}
                disabled={!canChown}
                onChange={(e) => setUid(Number(e.target.value))}
                className="mono h-8 rounded-md border bg-transparent px-2 text-xs disabled:opacity-50"
              >
                {db.users.map((u) => (
                  <option key={u.uid} value={u.uid} className="bg-background">
                    {u.name} ({u.uid})
                  </option>
                ))}
                {!db.users.some((u) => u.uid === node.uid) && (
                  <option value={node.uid} className="bg-background">
                    uid {node.uid}
                  </option>
                )}
              </select>
            </div>
            <div className="grid gap-1.5">
              <Label className="text-xs">Grup (chgrp)</Label>
              <select
                value={gid}
                disabled={!canChown && node.uid !== ctx.uid}
                onChange={(e) => setGid(Number(e.target.value))}
                className="mono h-8 rounded-md border bg-transparent px-2 text-xs disabled:opacity-50"
              >
                {db.groups.map((g) => (
                  <option key={g.gid} value={g.gid} className="bg-background">
                    {g.name} ({g.gid})
                  </option>
                ))}
                {!db.groups.some((g) => g.gid === node.gid) && (
                  <option value={node.gid} className="bg-background">
                    gid {node.gid}
                  </option>
                )}
              </select>
            </div>
          </div>

          {!canChown && (
            <Alert>
              <Info />
              <AlertDescription>
                Sahip değiştirmek (chown) yalnızca root&apos;a açıktır — aksi
                takdirde kullanıcılar dosyalarını başkasına devrederek disk
                kotasını delebilirdi.
              </AlertDescription>
            </Alert>
          )}

          {/* Anlam tablosu */}
          <div className="rounded-lg border bg-muted/20 p-2 text-[11px]">
            <div className="mb-1 font-medium">
              Bu {isDir ? "dizin" : "dosya"} için bit anlamları
            </div>
            {BITS.map((b) => (
              <div key={b.key} className="flex gap-2">
                <span className="mono w-4 font-semibold">{b.label}</span>
                <span className="text-muted-foreground">{meaning[b.key]}</span>
              </div>
            ))}
            {isDir && (
              <p className="mt-1.5 text-muted-foreground">
                İpucu: <span className="mono">r-x</span> olan bir dizinde{" "}
                <span className="mono">ls</span> çalışır ama{" "}
                <span className="mono">touch</span> çalışmaz. Sadece{" "}
                <span className="mono">--x</span> verirseniz listeleyemezsiniz ama
                adını bildiğiniz dosyaya erişebilirsiniz.
              </p>
            )}
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onClose()}>
            Vazgeç
          </Button>
          <Button onClick={apply} disabled={mode === node.mode && uid === node.uid && gid === node.gid}>
            Uygula
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SpecialBit({
  label,
  desc,
  checked,
  onChange,
}: {
  label: string;
  desc: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label
      className={cn(
        "flex cursor-pointer items-start gap-2 rounded-md border p-2 transition-colors",
        checked && "border-amber-500/50 bg-amber-500/5",
      )}
    >
      <Checkbox checked={checked} onCheckedChange={(v) => onChange(Boolean(v))} />
      <span>
        <span className="mono font-medium">{label}</span>
        <span className="block text-muted-foreground">{desc}</span>
      </span>
    </label>
  );
}
