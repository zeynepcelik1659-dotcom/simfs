"use client";

import { useState } from "react";
import { CheckCircle2, ChevronRight, RotateCcw, Sparkles, XCircle } from "lucide-react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { microTime } from "@/lib/fs/format";
import { defrag, fsck } from "@/lib/fs/fsck";
import { useSim } from "@/store/sim";
import { useUi } from "@/store/ui";
import type { OpResult } from "@/lib/fs/types";

interface TourStep {
  title: string;
  teach: string;
  expect: string;
  run: () => OpResult[];
}

function base(): string {
  const s = useSim.getState();
  return `${s.user?.home ?? "/tmp"}/tur`;
}

export function TourDialog() {
  const open = useUi((s) => s.tourOpen);
  const setOpen = useUi((s) => s.setTourOpen);
  const [idx, setIdx] = useState(0);
  const [results, setResults] = useState<OpResult[][]>([]);

  const steps: TourStep[] = [
    {
      title: "1 · Dizin oluşturma",
      teach:
        "mkdir çağrısı sırayla: yolu çözer (her bileşende x izni), ebeveynde w iznini kontrol eder, boş bir inode bulur, bir veri bloğu alır, içine \".\" ve \"..\" girdilerini yazar ve son olarak ebeveynin girdi listesine yeni adı ekler. Ebeveynin nlink'i 1 artar — çünkü yeni dizinin \"..\" girdisi onu gösterir.",
      expect: "Yeni bir inode + 1 veri bloğu tahsis edilir.",
      run: () => {
        const s = useSim.getState();
        return [s.execNow(`mkdir ${base()}`, s.kernel!.fs.mkdirp(base(), s.ctx))];
      },
    },
    {
      title: "2 · Dosya oluşturma ve yazma",
      teach:
        "Boş dosya yalnızca bir inode tüketir — hiç veri bloğu almaz. İçine yazdığınız anda blok bitmap'inden boş bloklar bulunur ve inode'un doğrudan işaretçilerine yerleştirilir. Son blokta artan yer iç parçalanmadır (internal fragmentation).",
      expect: "1 inode + içeriğe göre birkaç blok.",
      run: () => {
        const s = useSim.getState();
        const p = `${base()}/notlar.txt`;
        return [
          s.execNow(`create ${p}`, s.kernel!.fs.createFile(p, s.ctx)),
          s.execNow(
            `write ${p}`,
            s.kernel!.fs.writeFile(
              p,
              "İşletim Sistemleri — Dosya Sistemi Simülasyonu\n" +
                "Bu satırlar gerçekten disk bloklarında saklanıyor.\n",
              s.ctx,
            ),
          ),
        ];
      },
    },
    {
      title: "3 · Dolaylı blok (indirect block)",
      teach:
        "Bir inode'da yalnızca 12 doğrudan işaretçi vardır. Dosya bunu aşınca çekirdek fazladan bir blok tahsis eder ve o bloğun içine blok adreslerini yazar: TEK DOLAYLI blok. Yani büyük dosyalar için disk, veri dışında meta veri de harcar.",
      expect: "Blok haritasında sarı 'dolaylı blok' belirir.",
      run: () => {
        const s = useSim.getState();
        const p = `${base()}/buyuk.log`;
        const text = Array.from(
          { length: 220 },
          (_, i) => `${String(i).padStart(4, "0")}: kayıt satırı — blok tahsisi denemesi`,
        ).join("\n");
        return [
          s.execNow(`create ${p}`, s.kernel!.fs.createFile(p, s.ctx)),
          s.execNow(`write ${p}`, s.kernel!.fs.writeFile(p, text, s.ctx)),
        ];
      },
    },
    {
      title: "4 · İzinler ve EACCES",
      teach:
        "chmod 000 ile dosyanın tüm izin bitlerini kaldırıyoruz, sonra okumayı deniyoruz. Sahibi siz olsanız bile SAHİP sınıfının r biti kapalıysa okuyamazsınız — çekirdek alt sınıflara bakmaz. (root bu kuralın dışındadır.)",
      expect: "İkinci işlem EACCES ile reddedilir — bu beklenen sonuçtur.",
      run: () => {
        const s = useSim.getState();
        const p = `${base()}/notlar.txt`;
        return [
          s.execNow(`chmod 000 ${p}`, s.kernel!.fs.chmod(p, 0o000, s.ctx)),
          s.execNow(`cat ${p}`, s.kernel!.fs.readFile(p, s.ctx)),
          s.execNow(`chmod 644 ${p}`, s.kernel!.fs.chmod(p, 0o644, s.ctx)),
        ];
      },
    },
    {
      title: "5 · Hard link",
      teach:
        "ln ile ikinci bir ad oluşturuyoruz. YENİ inode açılmaz; sadece dizin girdisi eklenir ve nlink 1 → 2 olur. İki ad tamamen eşdeğerdir: hangisinin 'asıl' olduğu diye bir şey yoktur.",
      expect: "Inode tablosunda nlink=2 (sarı vurgulu) görürsünüz.",
      run: () => {
        const s = useSim.getState();
        return [
          s.execNow(
            `ln ${base()}/kopya-ad.txt → ${base()}/notlar.txt`,
            s.kernel!.fs.link(`${base()}/notlar.txt`, `${base()}/kopya-ad.txt`, s.ctx),
          ),
        ];
      },
    },
    {
      title: "6 · Silmek her zaman silmez",
      teach:
        "İlk adı siliyoruz. nlink 2 → 1 olur ama veri blokları AYNEN durur, çünkü hâlâ bir ad onu gösteriyor. Veri ancak nlink 0 olunca serbest bırakılır. UNIX'te 'silme' aslında bağlantı koparmaktır — bu yüzden çağrının adı unlink'tir.",
      expect: "Dosya içeriği ikinci addan hâlâ okunabilir.",
      run: () => {
        const s = useSim.getState();
        return [
          s.execNow(`unlink ${base()}/notlar.txt`, s.kernel!.fs.unlink(`${base()}/notlar.txt`, s.ctx)),
          s.execNow(`cat ${base()}/kopya-ad.txt`, s.kernel!.fs.readFile(`${base()}/kopya-ad.txt`, s.ctx)),
        ];
      },
    },
    {
      title: "7 · Journaling KAPALI iken çökme",
      teach:
        "Journaling'i kapatıp, inode tahsis edildikten hemen sonra elektrik kesintisi simüle ediyoruz. Inode ayrıldı ama dizin girdisi hiç yazılmadı: ortada kimsenin göstermediği bir inode kaldı — YETİM INODE.",
      expect: "İşlem ⚡ ile kesilir ve superblock 'kirli' olur.",
      run: () => {
        const s = useSim.getState();
        s.setJournaling(false);
        s.armCrash("after-inode-alloc");
        return [
          s.execNow(
            `mkdir ${base()}/kayip`,
            s.kernel!.fs.mkdir(`${base()}/kayip`, s.ctx),
          ),
        ];
      },
    },
    {
      title: "8 · fsck ile kurtarma",
      teach:
        "fsck beş geçişte diski denetler: superblock, erişilebilirlik (yetim inode), nlink sayaçları, blok tahsis tutarlılığı ve sayaçlar. --repair ile yetim inode serbest bırakılır, bitmap'ler ve sayaçlar düzeltilir. Journaling açık olsaydı bu hiç gerekmezdi.",
      expect: "ORPHAN_INODE bulgusu raporlanır ve onarılır.",
      run: () => {
        const s = useSim.getState();
        const out = [
          s.execNow("fsck", fsck(s.kernel!.fs, false)),
          s.execNow("fsck --repair", fsck(s.kernel!.fs, true)),
        ];
        s.setJournaling(true);
        return out;
      },
    },
    {
      title: "9 · Parçalanma ve defrag",
      teach:
        "Silme/yazma döngüleri boş blokları dağıtır; dosyaların blokları arasında sıçramalar oluşur. Defrag tüm dosyaları diskin başından itibaren bitişik olarak yeniden yerleştirir ve parçalanmayı sıfıra yaklaştırır.",
      expect: "Blok haritası sıkışır, parçalanma yüzdesi düşer.",
      run: () => {
        const s = useSim.getState();
        return [s.execNow("defrag", defrag(s.kernel!.fs))];
      },
    },
  ];

  const step = steps[idx];
  const done = results[idx];

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="thin-scroll max-h-[85vh] overflow-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="size-4" /> Rehberli tur — 9 adımda dosya sistemi
          </DialogTitle>
          <DialogDescription>
            Her adım gerçek çekirdek çağrıları yapar. Sağ paneli açık tutun: blok
            haritası ve inode tablosu canlı değişecek.
          </DialogDescription>
        </DialogHeader>

        {/* İlerleme */}
        <div className="flex gap-1">
          {steps.map((_, i) => (
            <div
              key={i}
              className={cn(
                "h-1 flex-1 rounded-full",
                i < idx ? "bg-emerald-500" : i === idx ? "bg-primary" : "bg-muted",
              )}
            />
          ))}
        </div>

        <div className="grid gap-3">
          <div>
            <h3 className="text-sm font-semibold">{step.title}</h3>
            <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
              {step.teach}
            </p>
            <p className="mt-2 text-xs">
              <span className="text-muted-foreground">Beklenen: </span>
              {step.expect}
            </p>
          </div>

          {done && (
            <div className="space-y-1 rounded-lg border bg-muted/20 p-2">
              {done.map((r, i) => (
                <div key={i} className="flex items-start gap-2 text-xs">
                  {r.ok ? (
                    <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-emerald-500" />
                  ) : (
                    <XCircle className="mt-0.5 size-3.5 shrink-0 text-destructive" />
                  )}
                  <div className="min-w-0 flex-1">
                    <span className="mono">{r.label}</span>
                    <div className="text-muted-foreground">
                      {r.ok
                        ? `${r.steps.length} çekirdek adımı · ${microTime(r.us)}`
                        : `${r.error?.code}: ${r.error?.detail ?? r.error?.message}`}
                    </div>
                  </div>
                </div>
              ))}
              <p className="pt-1 text-[11px] text-muted-foreground">
                Ayrıntılı adımlar sağ paneldeki <b>Günlük</b> sekmesinde.
              </p>
            </div>
          )}
        </div>

        <DialogFooter className="items-center">
          <Badge variant="secondary" className="mr-auto">
            {idx + 1} / {steps.length}
          </Badge>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setIdx(0);
              setResults([]);
            }}
          >
            <RotateCcw /> Baştan
          </Button>
          {!done ? (
            <Button
              size="sm"
              onClick={() => {
                const out = step.run();
                const next = [...results];
                next[idx] = out;
                setResults(next);
              }}
            >
              Bu adımı çalıştır
            </Button>
          ) : (
            <Button
              size="sm"
              disabled={idx >= steps.length - 1}
              onClick={() => setIdx((i) => Math.min(steps.length - 1, i + 1))}
            >
              Sonraki adım <ChevronRight />
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
