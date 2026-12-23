"use client";

import { useTheme } from "next-themes";
import {
  BookOpen,
  Camera,
  ChevronDown,
  HardDrive,
  LogOut,
  Moon,
  Settings,
  ShieldCheck,
  Sparkles,
  Sun,
  Users,
  Wrench,
  Zap,
  Brush,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { humanSize } from "@/lib/fs/format";
import { umaskToString } from "@/lib/fs/permissions";
import { groupName } from "@/lib/auth/accounts";
import { defrag, fsck } from "@/lib/fs/fsck";
import { useSim } from "@/store/sim";
import { useUi } from "@/store/ui";
import type { CrashPhase } from "@/lib/fs/types";

const CRASH_PHASES: { phase: CrashPhase; label: string; desc: string }[] = [
  {
    phase: "after-inode-alloc",
    label: "Inode tahsis edildikten sonra",
    desc: "Dizin girdisi yazılmadan kesilir → yetim inode",
  },
  {
    phase: "after-block-alloc",
    label: "Bloklar tahsis edildikten sonra",
    desc: "Veri yazıldı ama meta veri yarım → kayıp blok",
  },
  {
    phase: "before-commit",
    label: "Journal COMMIT'ten hemen önce",
    desc: "Journaling açıksa tam kurtarma yapılabilir",
  },
  {
    phase: "after-commit",
    label: "COMMIT'ten sonra, checkpoint öncesi",
    desc: "İşlem kalıcıdır; replay ileri sarar",
  },
];

export function TopBar() {
  const { theme, setTheme } = useTheme();
  const user = useSim((s) => s.user);
  const ctx = useSim((s) => s.ctx);
  const db = useSim((s) => s.db);
  const stat = useSim((s) => s.stat);
  const kernel = useSim((s) => s.kernel);
  const logout = useSim((s) => s.logout);
  const setSudo = useSim((s) => s.setSudo);
  const switchUser = useSim((s) => s.switchUser);
  const armCrash = useSim((s) => s.armCrash);
  const execNow = useSim((s) => s.execNow);
  const setTab = useSim((s) => s.setTab);
  const ui = useUi();

  const isRoot = ctx.uid === 0 || ctx.elevated;
  const usedPct = stat ? (stat.usedDataBlocks / stat.dataBlocks) * 100 : 0;

  function runFsck(repair: boolean) {
    if (!kernel) return;
    const res = execNow(`fsck${repair ? " --repair" : ""}`, fsck(kernel.fs, repair));
    const rep = res.value as { issues: unknown[]; clean: boolean } | undefined;
    if (!rep) return;
    if (rep.clean) {
      toast.success("fsck: dosya sistemi tutarlı ✓", {
        description: `${rep.issues.length} uyarı · sağ panelde tüm geçişler listelendi`,
      });
    } else {
      toast.error(`fsck: ${rep.issues.length} bulgu`, {
        description: repair
          ? "Onarım uygulandı — ayrıntılar işlem günlüğünde."
          : "Onarmak için 'fsck --repair' çalıştırın.",
      });
    }
  }

  function runDefrag() {
    if (!kernel) return;
    const res = execNow("defrag", defrag(kernel.fs));
    const rep = res.value as { before: number; after: number; moved: number } | undefined;
    if (rep) {
      toast.success("Defrag tamamlandı", {
        description: `Parçalanma %${rep.before.toFixed(1)} → %${rep.after.toFixed(1)} · ${rep.moved} blok taşındı`,
      });
    }
  }

  return (
    <header className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
      {/* Marka */}
      <div className="flex items-center gap-2">
        <div className="flex size-7 items-center justify-center rounded-lg bg-primary text-primary-foreground">
          <HardDrive className="size-4" />
        </div>
        <div className="leading-none">
          <div className="text-sm font-semibold">SimFS</div>
          <div className="text-[10px] text-muted-foreground">
            {kernel?.fs.img.super.label ?? "—"}
          </div>
        </div>
      </div>

      {/* Disk doluluk */}
      {stat && (
        <Tooltip>
          <TooltipTrigger
            render={
              <div className="hidden min-w-40 flex-col gap-0.5 rounded-md border px-2 py-1 lg:flex" />
            }
          >
            <div className="flex items-baseline justify-between text-[10px]">
              <span className="text-muted-foreground">disk</span>
              <span className="mono">{usedPct.toFixed(1)}%</span>
            </div>
            <div className="h-1 overflow-hidden rounded-full bg-muted">
              <div
                className={cn(
                  "h-full rounded-full",
                  usedPct > 85 ? "bg-destructive" : usedPct > 65 ? "bg-amber-500" : "bg-emerald-500",
                )}
                style={{ width: `${usedPct}%` }}
              />
            </div>
          </TooltipTrigger>
          <TooltipContent>
            {stat.usedDataBlocks}/{stat.dataBlocks} blok ·{" "}
            {humanSize(stat.usedDataBlocks * stat.blockSize)} kullanımda ·{" "}
            {stat.usedInodes}/{stat.totalInodes} inode · parçalanma %
            {stat.fragmentation.toFixed(1)}
          </TooltipContent>
        </Tooltip>
      )}

      <div className="flex-1" />

      {/* Kullanıcı */}
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button variant="outline" size="sm" className="gap-1.5" />}
        >
          <span
            className={cn(
              "size-2 rounded-full",
              isRoot ? "bg-destructive" : "bg-emerald-500",
            )}
          />
          <span className="mono">{user?.name ?? "misafir"}</span>
          <span className="mono text-[10px] text-muted-foreground">
            uid={ctx.uid} gid={ctx.gid}
          </span>
          <ChevronDown />
        </DropdownMenuTrigger>

        <DropdownMenuContent align="end" className="w-72">
          <DropdownMenuLabel>
            {user?.name} — {groupName(db, ctx.gid)}
          </DropdownMenuLabel>
          <div className="mono px-2 pb-1.5 text-[11px] text-muted-foreground">
            <div>ev dizini: {user?.home}</div>
            <div>umask: {umaskToString(ctx.umask)}</div>
            <div>
              gruplar: {ctx.groups.map((g) => groupName(db, g)).join(", ")}
            </div>
            <div>
              kota:{" "}
              {ctx.quotaBlocks === 0
                ? "sınırsız"
                : `${kernel?.fs.usedBlocksByUid(ctx.uid) ?? 0}/${ctx.quotaBlocks} blok`}
            </div>
          </div>
          <DropdownMenuSeparator />

          <div className="flex items-center justify-between px-2 py-1.5 text-sm">
            <span className="flex items-center gap-1.5">
              <ShieldCheck className="size-4" /> sudo (geçici root)
            </span>
            <Switch
              checked={ctx.elevated}
              disabled={ctx.uid === 0}
              onCheckedChange={(v) => {
                setSudo(Boolean(v));
                toast[v ? "warning" : "info"](
                  v ? "sudo etkin — izin kontrolleri atlanıyor" : "sudo kapatıldı",
                  {
                    description: v
                      ? "Her kullanım denetim (audit) günlüğüne yazılır."
                      : undefined,
                  },
                );
              }}
            />
          </div>

          {ctx.uid === 0 && db.users.length > 1 && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>Kullanıcı değiştir (su)</DropdownMenuLabel>
              {db.users
                .filter((u) => u.uid !== ctx.uid)
                .map((u) => (
                  <DropdownMenuItem
                    key={u.uid}
                    onClick={() => {
                      const err = switchUser(u.name);
                      if (err) toast.error(err);
                      else
                        toast.success(`Artık ${u.name} olarak çalışıyorsunuz`, {
                          description: `uid=${u.uid} gid=${u.gid} — aynı disk, farklı izinler.`,
                        });
                    }}
                  >
                    <Users /> {u.name}
                    <span className="mono ml-auto text-[10px] text-muted-foreground">
                      uid {u.uid}
                    </span>
                  </DropdownMenuItem>
                ))}
            </>
          )}

          <DropdownMenuSeparator />
          {isRoot && (
            <DropdownMenuItem onClick={() => setTab("admin")}>
              <Users /> Kullanıcı yönetimi (root paneli)
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onClick={logout}>
            <LogOut /> Oturumu kapat
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {/* Çökme */}
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button variant="outline" size="sm" className="text-destructive" />
          }
        >
          <Zap /> Çökme
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-80">
          <DropdownMenuLabel>Elektrik kesintisi simüle et</DropdownMenuLabel>
          <p className="px-2 pb-1.5 text-[11px] text-muted-foreground">
            Seçtiğiniz noktada bir sonraki işlem yarıda kesilir ve superblock
            &quot;kirli&quot; kalır. Sayfayı yenileyince kurtarma (journal replay)
            devreye girer.
          </p>
          {CRASH_PHASES.map((c) => (
            <DropdownMenuItem
              key={c.phase}
              onClick={() => {
                armCrash(c.phase);
                toast.error("⚡ Çökme silahlandırıldı", { description: c.label });
              }}
            >
              <div className="flex flex-col">
                <span>{c.label}</span>
                <span className="text-[10px] text-muted-foreground">{c.desc}</span>
              </div>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      {/* Bakım */}
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="outline" size="sm" />}>
          <Wrench /> Bakım
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          <DropdownMenuItem onClick={() => runFsck(false)}>
            <Wrench /> fsck — tutarlılık denetimi
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => runFsck(true)}>
            <Wrench /> fsck --repair — onar
          </DropdownMenuItem>
          <DropdownMenuItem onClick={runDefrag}>
            <Brush /> defrag — parçalanmayı gider
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => ui.setSnapshotsOpen(true)}>
            <Camera /> Anlık görüntüler
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => setTab("compare")}>
            <BookOpen /> inode vs FAT karşılaştırması
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Button variant="outline" size="sm" onClick={() => ui.setTourOpen(true)}>
        <Sparkles /> Rehberli tur
      </Button>

      <Button
        size="icon-sm"
        variant="ghost"
        title="Ayarlar"
        onClick={() => ui.setSettingsOpen(true)}
      >
        <Settings />
      </Button>

      <Button
        size="icon-sm"
        variant="ghost"
        title="Tema"
        onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
      >
        {theme === "dark" ? <Sun /> : <Moon />}
      </Button>

      {ctx.elevated && (
        <Badge variant="destructive" className="gap-1">
          <ShieldCheck className="size-3" /> sudo
        </Badge>
      )}
    </header>
  );
}
