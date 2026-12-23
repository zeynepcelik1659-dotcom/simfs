"use client";

import { useState } from "react";
import { Activity, Boxes, Grid3x3, ScrollText, Table2 } from "lucide-react";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { BlockMap } from "./block-map";
import { InodeTable } from "./inode-table";
import { JournalView } from "./journal-view";
import { OpLog } from "./op-log";
import { DiskStats } from "./disk-stats";

export function MonitorPanel() {
  const [tab, setTab] = useState("log");

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="border-b px-3 py-2">
        <div className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
          İzleme paneli
        </div>
        <p className="text-[11px] text-muted-foreground">
          Diskin gerçek durumu — her adımda anlık güncellenir
        </p>
      </div>

      <Tabs
        value={tab}
        onValueChange={(v) => setTab(String(v))}
        className="min-h-0 flex-1 gap-0"
      >
        <div className="border-b px-2 py-1.5">
          <TabsList className="w-full [&_button]:gap-1 [&_button]:px-1 [&_button]:text-xs [&_svg]:!size-3.5" variant="line">
            <TabsTrigger value="log" title="İşlem günlüğü">
              <ScrollText /> Günlük
            </TabsTrigger>
            <TabsTrigger value="blocks" title="Blok haritası">
              <Grid3x3 /> Bloklar
            </TabsTrigger>
            <TabsTrigger value="inodes" title="Inode tablosu">
              <Table2 /> Inode
            </TabsTrigger>
            <TabsTrigger value="journal" title="Journal">
              <Boxes /> Journal
            </TabsTrigger>
            <TabsTrigger value="stats" title="İstatistikler">
              <Activity /> İstatistik
            </TabsTrigger>
          </TabsList>
        </div>

        <div className="thin-scroll min-h-0 flex-1 overflow-auto p-3">
          <TabsContent value="log">
            <OpLog />
          </TabsContent>
          <TabsContent value="blocks">
            <BlockMap />
          </TabsContent>
          <TabsContent value="inodes">
            <InodeTable />
          </TabsContent>
          <TabsContent value="journal">
            <JournalView />
          </TabsContent>
          <TabsContent value="stats">
            <DiskStats />
          </TabsContent>
        </div>
      </Tabs>
    </div>
  );
}
