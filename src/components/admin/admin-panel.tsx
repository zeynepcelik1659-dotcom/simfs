"use client";

import { useState } from "react";
import { ShieldAlert, ShieldCheck, Trash2, UserCog } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { cn } from "@/lib/utils";
import { humanTime, humanSize } from "@/lib/fs/format";
import { umaskToString } from "@/lib/fs/permissions";
import { groupName, isLocked, lockRemainingSec } from "@/lib/auth/accounts";
import { useSim } from "@/store/sim";
import { useUi } from "@/store/ui";

export function AdminPanel() {
  const ctx = useSim((s) => s.ctx);
  const db = useSim((s) => s.db);
  const kernel = useSim((s) => s.kernel);
  const updateUser = useSim((s) => s.updateUser);
  const deleteUser = useSim((s) => s.deleteUser);
  const switchUser = useSim((s) => s.switchUser);
  const ui = useUi();
  const [editing, setEditing] = useState<number | null>(null);
  const [quota, setQuota] = useState(0);
  const [umask, setUmaskV] = useState("022");

  const isRoot = ctx.uid === 0 || ctx.elevated;

  if (!isRoot) {
    return (
      <div className="flex h-full items-center justify-center p-8">
        <Alert variant="destructive" className="max-w-lg">
          <ShieldAlert />
          <AlertTitle>EACCES — Erişim reddedildi</AlertTitle>
          <AlertDescription>
            Kullanıcı yönetimi paneline yalnızca <b>uid 0 (root)</b> erişebilir.
            Şu an uid {ctx.uid} olarak çalışıyorsunuz. Üst bardaki kullanıcı
            menüsünden <b>sudo</b> anahtarını açarak geçici root yetkisi
            alabilirsiniz — bu kullanım denetim günlüğüne yazılır.
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  return (
    <div className="thin-scroll h-full overflow-auto p-4">
      <div className="mb-4 flex items-center gap-2">
        <UserCog className="size-5" />
        <div>
          <h2 className="text-base font-semibold">Kullanıcı ve yetki yönetimi</h2>
          <p className="text-xs text-muted-foreground">
            uid/gid atamaları, disk kotaları, grup üyelikleri ve denetim (audit)
            günlüğü
          </p>
        </div>
        {ctx.elevated && (
          <Badge variant="destructive" className="ml-auto gap-1">
            <ShieldCheck className="size-3" /> sudo ile erişildi
          </Badge>
        )}
      </div>

      {/* Kullanıcılar */}
      <div className="overflow-hidden rounded-lg border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">Kullanıcı</th>
              <th className="px-2 py-2 font-medium">uid</th>
              <th className="px-2 py-2 font-medium">gid / grup</th>
              <th className="px-2 py-2 font-medium">Ev dizini</th>
              <th className="px-2 py-2 font-medium">umask</th>
              <th className="px-2 py-2 font-medium">Kota</th>
              <th className="px-2 py-2 font-medium">Son giriş</th>
              <th className="px-2 py-2 font-medium">Durum</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {db.users.map((u) => {
              const used = kernel?.fs.usedBlocksByUid(u.uid) ?? 0;
              const pct = u.quotaBlocks > 0 ? (used / u.quotaBlocks) * 100 : 0;
              return (
                <tr key={u.uid} className="border-t">
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-2">
                      <span
                        className={cn(
                          "size-2 rounded-full",
                          u.uid === 0 ? "bg-destructive" : "bg-emerald-500",
                        )}
                      />
                      <div>
                        <div className="mono font-medium">{u.name}</div>
                        <div className="text-[10px] text-muted-foreground">{u.email}</div>
                      </div>
                    </div>
                  </td>
                  <td className="mono px-2 py-2">{u.uid}</td>
                  <td className="px-2 py-2 text-xs">
                    <span className="mono">{u.gid}</span> · {groupName(db, u.gid)}
                    <div className="text-[10px] text-muted-foreground">
                      {u.groups.map((g) => groupName(db, g)).join(", ")}
                    </div>
                  </td>
                  <td className="mono px-2 py-2 text-xs">{u.home}</td>
                  <td className="mono px-2 py-2 text-xs">{umaskToString(u.umask)}</td>
                  <td className="px-2 py-2 text-xs">
                    {u.quotaBlocks === 0 ? (
                      <Badge variant="secondary">sınırsız</Badge>
                    ) : (
                      <div className="min-w-24">
                        <div className="mono text-[10px]">
                          {used}/{u.quotaBlocks} blok ({humanSize(used * (kernel?.fs.bs ?? 512))})
                        </div>
                        <div className="mt-0.5 h-1 overflow-hidden rounded-full bg-muted">
                          <div
                            className={cn(
                              "h-full",
                              pct > 90 ? "bg-destructive" : pct > 70 ? "bg-amber-500" : "bg-emerald-500",
                            )}
                            style={{ width: `${Math.min(100, pct)}%` }}
                          />
                        </div>
                      </div>
                    )}
                  </td>
                  <td className="px-2 py-2 text-xs text-muted-foreground">
                    {u.lastLogin ? humanTime(u.lastLogin) : "—"}
                  </td>
                  <td className="px-2 py-2 text-xs">
                    {u.disabled ? (
                      <Badge variant="destructive">devre dışı</Badge>
                    ) : isLocked(u) ? (
                      <Badge variant="destructive">
                        kilitli {lockRemainingSec(u)}s
                      </Badge>
                    ) : (
                      <Badge variant="secondary" className="text-emerald-500">
                        etkin
                      </Badge>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex justify-end gap-1">
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => {
                          setEditing(editing === u.uid ? null : u.uid);
                          setQuota(u.quotaBlocks);
                          setUmaskV(umaskToString(u.umask));
                        }}
                      >
                        Düzenle
                      </Button>
                      {u.uid !== ctx.uid && (
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => {
                            const err = switchUser(u.name);
                            if (err) toast.error(err);
                            else toast.success(`${u.name} olarak devam ediliyor`);
                          }}
                        >
                          su
                        </Button>
                      )}
                      {u.uid !== 0 && u.uid !== ctx.uid && (
                        <Button
                          size="icon-xs"
                          variant="ghost"
                          className="text-destructive"
                          onClick={() =>
                            ui.askConfirm({
                              title: `${u.name} silinsin mi?`,
                              description: `Hesap kaydı silinir. ${u.home} dizini ve içindeki dosyalar DİSKTE KALIR — sahibi artık var olmayan bir uid olur (gerçek sistemlerde de böyle olur; bu yüzden userdel -r vardır).`,
                              destructive: true,
                              confirmText: "Sil",
                              onConfirm: () => {
                                const err = deleteUser(u.uid);
                                if (err) toast.error(err);
                                else toast.success(`${u.name} silindi`);
                              },
                            })
                          }
                        >
                          <Trash2 />
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Düzenleme */}
      {editing !== null && (
        <div className="mt-3 rounded-lg border p-3">
          <h3 className="mb-2 text-sm font-medium">
            {db.users.find((u) => u.uid === editing)?.name} — ayarlar
          </h3>
          <div className="flex flex-wrap items-end gap-3">
            <div className="grid gap-1">
              <label className="text-xs text-muted-foreground">
                Disk kotası (blok, 0 = sınırsız)
              </label>
              <Input
                type="number"
                value={quota}
                min={0}
                onChange={(e) => setQuota(Number(e.target.value))}
                className="mono h-8 w-32"
              />
            </div>
            <div className="grid gap-1">
              <label className="text-xs text-muted-foreground">umask</label>
              <Input
                value={umask}
                onChange={(e) => setUmaskV(e.target.value)}
                className="mono h-8 w-20"
              />
            </div>
            <label className="flex items-center gap-2 text-xs">
              <Switch
                checked={!db.users.find((u) => u.uid === editing)?.disabled}
                onCheckedChange={(v) => updateUser(editing, { disabled: !v })}
              />
              Hesap etkin
            </label>
            <label className="flex items-center gap-2 text-xs">
              <Switch
                checked={(() => {
                  const u = db.users.find((x) => x.uid === editing);
                  return u ? isLocked(u) : false;
                })()}
                onCheckedChange={(v) =>
                  updateUser(editing, {
                    lockedUntil: v ? Date.now() + 60_000 : null,
                    failedAttempts: 0,
                  })
                }
              />
              Kilitli
            </label>
            <Button
              size="sm"
              onClick={() => {
                updateUser(editing, {
                  quotaBlocks: quota,
                  umask: /^[0-7]{1,4}$/.test(umask) ? parseInt(umask, 8) : 0o022,
                });
                toast.success("Kullanıcı güncellendi");
                setEditing(null);
              }}
            >
              Kaydet
            </Button>
          </div>

          <div className="mt-3">
            <div className="mb-1 text-xs text-muted-foreground">Grup üyelikleri</div>
            <div className="flex flex-wrap gap-1.5">
              {db.groups.map((g) => {
                const u = db.users.find((x) => x.uid === editing)!;
                const member = u.groups.includes(g.gid);
                return (
                  <Button
                    key={g.gid}
                    size="xs"
                    variant={member ? "default" : "outline"}
                    onClick={() =>
                      updateUser(editing, {
                        groups: member
                          ? u.groups.filter((x) => x !== g.gid)
                          : [...u.groups, g.gid],
                      })
                    }
                  >
                    {g.name} ({g.gid})
                  </Button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Denetim günlüğü */}
      <div className="mt-4">
        <h3 className="mb-2 text-sm font-medium">Denetim günlüğü (audit)</h3>
        <div className="thin-scroll max-h-64 space-y-0.5 overflow-auto rounded-lg border p-2 text-xs">
          {[...db.audit].reverse().map((a, i) => (
            <div key={i} className="flex gap-2">
              <span className="mono shrink-0 text-muted-foreground">
                {humanTime(a.at)}
              </span>
              <span className="mono shrink-0 rounded bg-muted px-1">{a.actor}</span>
              <span
                className={cn(
                  "shrink-0 rounded px-1",
                  a.ok ? "bg-emerald-500/15 text-emerald-500" : "bg-destructive/15 text-destructive",
                )}
              >
                {a.action}
              </span>
              <span className="min-w-0 flex-1 truncate text-muted-foreground">
                {a.detail}
              </span>
            </div>
          ))}
          {db.audit.length === 0 && (
            <p className="text-muted-foreground">Henüz kayıt yok.</p>
          )}
        </div>
      </div>
    </div>
  );
}
