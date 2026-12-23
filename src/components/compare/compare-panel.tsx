"use client";

import { useMemo } from "react";

import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { useSim } from "@/store/sim";

/**
 * inode tabanlı (ext2/UNIX) ile FAT tabanlı tahsisin karşılaştırması.
 * Sağdaki FAT tablosu, mevcut diskteki gerçek blok zincirlerinden türetilir —
 * yani "aynı disk FAT ile tutulsaydı tablo şöyle görünürdü" demektir.
 */
export function ComparePanel() {
  const kernel = useSim((s) => s.kernel);
  const version = useSim((s) => s.version);

  const fat = useMemo(() => {
    void version;
    if (!kernel) return [];
    const rows: { block: number; next: number | "EOF"; ino: number; name: string }[] = [];
    for (let ino = 1; ino < kernel.fs.layout.inodeCount; ino++) {
      const i = kernel.fs.tryInode(ino);
      if (!i || i.type === "dir") continue;
      const blocks = kernel.fs.fileBlocks(i);
      const name = kernel.fs.pathsOf(ino)[0] ?? `inode ${ino}`;
      blocks.forEach((b, k) => {
        rows.push({
          block: b,
          next: k + 1 < blocks.length ? blocks[k + 1] : "EOF",
          ino,
          name,
        });
      });
    }
    return rows.sort((a, b) => a.block - b.block).slice(0, 60);
  }, [kernel, version]);

  const rowsCompare = [
    {
      k: "Meta veri nerede?",
      inode: "Her dosyanın kendi inode'unda (sahip, izin, zaman, blok işaretçileri)",
      fat: "Tek merkezi FAT tablosunda; sahiplik/izin bilgisi yoktur",
    },
    {
      k: "Dosya adı nerede?",
      inode: "Dizin girdisinde (ad → inode no). Ad ile veri ayrıdır.",
      fat: "Dizin girdisinde (ad → ilk blok). Ad ile zincir doğrudan bağlıdır.",
    },
    {
      k: "Hard link",
      inode: "Mümkün: birden çok ad tek inode'u gösterir, nlink sayacı tutulur",
      fat: "Mümkün değil — her ad kendi zincirinin sahibidir",
    },
    {
      k: "İzinler / sahiplik",
      inode: "rwx × sahip/grup/diğer + setuid/setgid/sticky",
      fat: "Yalnızca salt-okunur/gizli gibi öznitelik bitleri",
    },
    {
      k: "Rastgele erişim",
      inode: "O(1)'e yakın: doğrudan/dolaylı işaretçilerden hesaplanır",
      fat: "Zincir baştan yürünür (bellekte önbelleklenirse hızlanır)",
    },
    {
      k: "Büyük dosya maliyeti",
      inode: "Dolaylı bloklar ek yer kaplar ama tablo büyümez",
      fat: "FAT tablosu disk büyüdükçe orantılı büyür ve bellekte tutulur",
    },
    {
      k: "Bozulmaya dayanıklılık",
      inode: "Bozulan inode yalnızca o dosyayı etkiler; fsck onarabilir",
      fat: "FAT bozulursa TÜM disk etkilenir (bu yüzden 2 kopya tutulur)",
    },
    {
      k: "Boş alan takibi",
      inode: "Blok bitmap'i (bit başına 1 blok)",
      fat: "FAT içinde 0 değeri = boş blok",
    },
  ];

  return (
    <div className="thin-scroll h-full overflow-auto p-4">
      <div className="mb-4">
        <h2 className="text-base font-semibold">
          inode tabanlı (ext2 / UNIX) &nbsp;vs&nbsp; FAT tabanlı tahsis
        </h2>
        <p className="text-xs text-muted-foreground">
          Sağdaki tablo, şu anki diskinizin blok zincirlerinden türetilmiştir:
          &quot;aynı içerik FAT ile saklansaydı tablo böyle olurdu&quot;.
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <div className="overflow-hidden rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs">
              <tr>
                <th className="px-3 py-2 font-medium">Ölçüt</th>
                <th className="px-3 py-2 font-medium text-emerald-500">
                  inode (SimFS burada)
                </th>
                <th className="px-3 py-2 font-medium text-amber-500">FAT</th>
              </tr>
            </thead>
            <tbody>
              {rowsCompare.map((r) => (
                <tr key={r.k} className="border-t align-top">
                  <td className="px-3 py-2 text-xs font-medium">{r.k}</td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">{r.inode}</td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">{r.fat}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="overflow-hidden rounded-lg border">
          <div className="flex items-center gap-2 border-b bg-muted/50 px-3 py-2">
            <span className="text-xs font-medium">Türetilmiş FAT tablosu</span>
            <Badge variant="secondary" className="mono text-[10px]">
              {fat.length} girdi
            </Badge>
          </div>
          <div className="thin-scroll max-h-[60vh] overflow-auto">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-background/95 text-left backdrop-blur">
                <tr className="text-muted-foreground">
                  <th className="px-2 py-1 font-medium">Blok</th>
                  <th className="px-2 py-1 font-medium">Sonraki</th>
                  <th className="px-2 py-1 font-medium">Dosya</th>
                </tr>
              </thead>
              <tbody className="mono">
                {fat.map((r) => (
                  <tr key={r.block} className="border-t border-border/50">
                    <td className="px-2 py-0.5">{r.block}</td>
                    <td
                      className={cn(
                        "px-2 py-0.5",
                        r.next === "EOF" ? "text-destructive" : "text-sky-500",
                      )}
                    >
                      {r.next === "EOF" ? "0xFFFF (EOF)" : r.next}
                    </td>
                    <td className="max-w-40 truncate px-2 py-0.5 text-muted-foreground">
                      {r.name}
                    </td>
                  </tr>
                ))}
                {fat.length === 0 && (
                  <tr>
                    <td colSpan={3} className="px-2 py-6 text-center text-muted-foreground">
                      Henüz blok tahsis edilmiş bir dosya yok.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="mt-4 rounded-lg border bg-muted/20 p-3 text-xs leading-relaxed">
        <b>Ödev notu:</b> SimFS&apos;te &quot;bağlı (linked)&quot; tahsis
        stratejisini seçtiğinizde çekirdek gerçekten her bloğun son 4 baytına
        sonraki bloğun adresini yazar — yani FAT&apos;ın zincir mantığını blok
        içinde uygular. &quot;İndeksli&quot; stratejide ise zincir yoktur, adresler
        inode&apos;da ve dolaylı bloklarda tutulur. İki stratejiyi Ayarlar&apos;dan
        değiştirip aynı dosyayı yeniden kaydederek blok haritasındaki farkı
        gözlemleyebilirsiniz.
      </div>
    </div>
  );
}
