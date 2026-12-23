"use client";

import { useMemo } from "react";
import {
  Bar,
  BarChart,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip as RTooltip,
  XAxis,
  YAxis,
} from "recharts";

import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { humanSize } from "@/lib/fs/format";
import { useSim } from "@/store/sim";
import { userName } from "@/lib/auth/accounts";
import type { BlockRole } from "@/lib/fs/types";

const ROLE_COLORS: Partial<Record<BlockRole, string>> = {
  "data-file": "var(--blk-file)",
  "data-dir": "var(--blk-dir)",
  "data-symlink": "var(--blk-symlink)",
  indirect: "var(--blk-indirect)",
  "inode-table": "var(--blk-itable)",
  journal: "var(--blk-journal)",
  "inode-bitmap": "var(--blk-ibitmap)",
  "block-bitmap": "var(--blk-bbitmap)",
  superblock: "var(--blk-super)",
  free: "var(--blk-free)",
};

const ROLE_TR: Partial<Record<BlockRole, string>> = {
  "data-file": "Dosya verisi",
  "data-dir": "Dizin verisi",
  "data-symlink": "Sembolik bağ",
  indirect: "Dolaylı blok",
  "inode-table": "Inode tablosu",
  journal: "Journal",
  "inode-bitmap": "Inode bitmap",
  "block-bitmap": "Blok bitmap",
  superblock: "Superblock",
  free: "Boş",
};

export function DiskStats() {
  const kernel = useSim((s) => s.kernel);
  const version = useSim((s) => s.version);
  const stat = useSim((s) => s.stat);
  const db = useSim((s) => s.db);
  const ctx = useSim((s) => s.ctx);

  const { roleData, userData } = useMemo(() => {
    void version;
    if (!kernel) return { roleData: [], userData: [] };
    const counts = new Map<BlockRole, number>();
    for (let b = 0; b < kernel.fs.layout.totalBlocks; b++) {
      const r = kernel.fs.blockRole(b);
      counts.set(r, (counts.get(r) ?? 0) + 1);
    }
    const roleData = [...counts.entries()]
      .filter(([r]) => r !== "journal-super")
      .map(([role, value]) => ({
        name: ROLE_TR[role] ?? role,
        value,
        fill: ROLE_COLORS[role] ?? "var(--muted)",
      }))
      .sort((a, b) => b.value - a.value);

    const perUser = new Map<number, number>();
    for (const i of kernel.fs.img.inodes) {
      if (!i) continue;
      perUser.set(i.uid, (perUser.get(i.uid) ?? 0) + i.blocks);
    }
    const userData = [...perUser.entries()]
      .map(([uid, blocks]) => ({ name: userName(db, uid), blocks }))
      .sort((a, b) => b.blocks - a.blocks)
      .slice(0, 6);

    return { roleData, userData };
  }, [kernel, version, db]);

  if (!kernel || !stat) return null;

  const usedPct = (stat.usedDataBlocks / stat.dataBlocks) * 100;
  const inodePct = (stat.usedInodes / stat.totalInodes) * 100;
  const myBlocks = kernel.fs.usedBlocksByUid(ctx.uid);
  const quotaPct = ctx.quotaBlocks > 0 ? (myBlocks / ctx.quotaBlocks) * 100 : 0;

  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-2">
        <Meter
          label="Veri blokları"
          value={usedPct}
          text={`${stat.usedDataBlocks} / ${stat.dataBlocks} blok · ${humanSize(
            stat.usedDataBlocks * stat.blockSize,
          )}`}
        />
        <Meter
          label="Inode kullanımı"
          value={inodePct}
          text={`${stat.usedInodes} / ${stat.totalInodes} inode`}
        />
        {ctx.quotaBlocks > 0 && (
          <Meter
            label={`Kotanız (uid ${ctx.uid})`}
            value={quotaPct}
            text={`${myBlocks} / ${ctx.quotaBlocks} blok`}
          />
        )}
        <Meter
          label="Parçalanma"
          value={stat.fragmentation}
          text={`%${stat.fragmentation.toFixed(1)} · en büyük bitişik boş alan ${stat.largestFreeRun} blok`}
          invert
        />
      </div>

      <div className="grid grid-cols-2 gap-2">
        <Card title="Blok dağılımı">
          <ResponsiveContainer width="100%" height={132}>
            <PieChart>
              <Pie
                data={roleData}
                dataKey="value"
                nameKey="name"
                innerRadius={28}
                outerRadius={52}
                stroke="none"
              >
                {roleData.map((d, i) => (
                  <Cell key={i} fill={d.fill} />
                ))}
              </Pie>
              <RTooltip
                contentStyle={{
                  background: "var(--popover)",
                  border: "1px solid var(--border)",
                  borderRadius: 8,
                  fontSize: 11,
                  color: "var(--popover-foreground)",
                }}
                formatter={(v, n) => [`${String(v)} blok`, String(n)]}
              />
            </PieChart>
          </ResponsiveContainer>
        </Card>

        <Card title="Kullanıcı başına blok">
          <ResponsiveContainer width="100%" height={132}>
            <BarChart data={userData} margin={{ top: 4, right: 4, bottom: 0, left: -22 }}>
              <XAxis
                dataKey="name"
                tick={{ fontSize: 9, fill: "var(--muted-foreground)" }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                tick={{ fontSize: 9, fill: "var(--muted-foreground)" }}
                axisLine={false}
                tickLine={false}
                width={34}
              />
              <RTooltip
                contentStyle={{
                  background: "var(--popover)",
                  border: "1px solid var(--border)",
                  borderRadius: 8,
                  fontSize: 11,
                  color: "var(--popover-foreground)",
                }}
                formatter={(v) => [`${String(v)} blok`, "kullanım"]}
              />
              <Bar dataKey="blocks" fill="var(--blk-file)" radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </Card>
      </div>

      <div className="grid grid-cols-2 gap-1.5 text-[11px]">
        <Fact label="Blok boyutu" value={`${stat.blockSize} B`} />
        <Fact label="Toplam kapasite" value={humanSize(stat.totalBlocks * stat.blockSize)} />
        <Fact label="Etiket" value={kernel.fs.img.super.label} />
        <Fact label="Strateji" value={kernel.fs.img.super.policy} />
        <Fact label="Bağlanma sayısı" value={String(kernel.fs.img.super.mountCount)} />
        <Fact
          label="Durum"
          value={kernel.fs.img.super.clean ? "temiz" : "kirli"}
          warn={!kernel.fs.img.super.clean}
        />
      </div>
    </div>
  );
}

function Meter({
  label,
  value,
  text,
  invert,
}: {
  label: string;
  value: number;
  text: string;
  invert?: boolean;
}) {
  const pct = Math.min(100, Math.max(0, value));
  const danger = invert ? pct > 40 : pct > 85;
  const warn = invert ? pct > 20 : pct > 65;
  return (
    <div>
      <div className="flex items-baseline justify-between text-[11px]">
        <span className="font-medium">{label}</span>
        <span className="mono text-muted-foreground">{pct.toFixed(1)}%</span>
      </div>
      <div className="mt-0.5 h-1.5 overflow-hidden rounded-full bg-muted">
        <div
          className={cn(
            "h-full rounded-full transition-all",
            danger ? "bg-destructive" : warn ? "bg-amber-500" : "bg-emerald-500",
          )}
          style={{ width: `${pct}%` }}
        />
      </div>
      <div className="mono mt-0.5 text-[10px] text-muted-foreground">{text}</div>
    </div>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border p-1.5">
      <div className="mb-1 text-[10px] tracking-wide text-muted-foreground uppercase">
        {title}
      </div>
      {children}
    </div>
  );
}

function Fact({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className="flex items-center justify-between rounded border px-1.5 py-1">
      <span className="text-muted-foreground">{label}</span>
      <Badge variant="secondary" className={cn("mono text-[10px]", warn && "text-destructive")}>
        {value}
      </Badge>
    </div>
  );
}
