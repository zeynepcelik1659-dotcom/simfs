/**
 * SimFS — fsck (file system check) ve defrag.
 *
 * fsck, diskin meta verisinin kendi içinde tutarlı olup olmadığını denetler.
 * Journaling KAPALIYKEN bir çökme yaşanırsa buradaki kontroller gerçekten
 * hata bulur — bu, "journaling neden var?" sorusunun canlı cevabıdır.
 */

import { clearBit, getBit, setBit } from "./bitmap";
import { SimFileSystem, ROOT_INO } from "./filesystem";
import { Op } from "./types";

export type FsckSeverity = "ok" | "warn" | "error";

export interface FsckIssue {
  severity: FsckSeverity;
  code: string;
  title: string;
  detail: string;
  ino?: number;
  block?: number;
  repaired?: boolean;
}

export interface FsckReport {
  issues: FsckIssue[];
  checked: {
    inodes: number;
    blocks: number;
    dirs: number;
  };
  clean: boolean;
}

const T = { scan: 25, read: 55 };

export function* fsck(fs: SimFileSystem, repair: boolean): Op<FsckReport> {
  const issues: FsckIssue[] = [];
  const l = fs.layout;

  yield {
    kind: "info",
    title: `fsck başlatıldı${repair ? " (onarım modu)" : " (yalnızca denetim)"}`,
    detail: `Etiket: ${fs.img.super.label} · superblock temiz biti: ${fs.img.super.clean ? "1 (temiz)" : "0 (KİRLİ)"}`,
    us: T.scan,
  };

  /* --- Geçiş 1: superblock ---------------------------------------- */
  if (!fs.img.super.clean) {
    issues.push({
      severity: "warn",
      code: "SB_DIRTY",
      title: "Superblock kirli",
      detail:
        "Dosya sistemi düzgün ayrılmamış (unmount edilmemiş). Bir çökme yaşanmış olabilir." +
        (repair ? " Onarım: denetim sonunda temiz biti geri verildi." : ""),
      repaired: repair,
    });
  }
  yield {
    kind: "read-block",
    title: "Geçiş 1/5: Superblock denetimi",
    detail: `magic=0x${fs.img.super.magic.toString(16)} · ${l.totalBlocks} blok · ${l.inodeCount} inode`,
    blocks: [0],
    us: T.read,
  };

  /* --- Geçiş 2: erişilebilirlik (yetim inode) ---------------------- */
  const reachable = new Set<number>([ROOT_INO]);
  const dirCount = { n: 0 };
  const nlinkExpected = new Map<number, number>();

  const walk = (ino: number) => {
    const inode = fs.tryInode(ino);
    if (!inode || inode.type !== "dir") return;
    dirCount.n++;
    for (const e of fs.readDirEntries(inode)) {
      nlinkExpected.set(e.ino, (nlinkExpected.get(e.ino) ?? 0) + 1);
      if (e.name === "." || e.name === "..") continue;
      if (!reachable.has(e.ino)) {
        reachable.add(e.ino);
        if (e.type === "dir") walk(e.ino);
      }
    }
  };
  walk(ROOT_INO);

  yield {
    kind: "read-block",
    title: `Geçiş 2/5: Dizin ağacı gezildi — ${dirCount.n} dizin, ${reachable.size} erişilebilir inode`,
    detail: "Kökten ulaşılamayan inode'lar 'yetim' (orphan) sayılır.",
    us: T.scan * 3,
  };

  let allocatedInodes = 0;
  for (let ino = 1; ino < l.inodeCount; ino++) {
    const inode = fs.tryInode(ino);
    const bitSet = getBit(fs.img.inodeBitmap, ino);
    if (inode) allocatedInodes++;

    if (inode && !bitSet) {
      issues.push({
        severity: "error",
        code: "IBITMAP_MISS",
        title: `Inode ${ino} kullanımda ama bitmap'te boş görünüyor`,
        detail: "Inode bitmap ile inode tablosu uyuşmuyor.",
        ino,
        repaired: repair,
      });
      if (repair) setBit(fs.img.inodeBitmap, ino);
    }
    if (!inode && bitSet) {
      issues.push({
        severity: "error",
        code: "IBITMAP_EXTRA",
        title: `Inode ${ino} bitmap'te dolu ama tabloda yok`,
        detail: "Sızdırılmış inode — kullanılabilir inode sayısı yanlış hesaplanır.",
        ino,
        repaired: repair,
      });
      if (repair) clearBit(fs.img.inodeBitmap, ino);
    }
    if (inode && !reachable.has(ino)) {
      issues.push({
        severity: "error",
        code: "ORPHAN_INODE",
        title: `Yetim inode ${ino} (tip: ${inode.type}, ${inode.blocks} blok)`,
        detail:
          "Inode tahsis edilmiş ama hiçbir dizin girdisi onu göstermiyor. " +
          "Tipik olarak 'inode oluşturuldu, dizin girdisi yazılmadan çökme oldu' senaryosudur. " +
          (repair ? "Onarım: inode ve blokları serbest bırakıldı." : "Onarım için fsck --repair çalıştırın."),
        ino,
        repaired: repair,
      });
      if (repair) {
        for (const b of [...fs.fileBlocks(inode), ...fs.indirectBlocks(inode)]) {
          if (getBit(fs.img.blockBitmap, b)) {
            clearBit(fs.img.blockBitmap, b);
            fs.img.super.freeBlocks++;
          }
          fs.img.blockOwner[b] = -1;
        }
        fs.img.inodes[ino] = null;
        clearBit(fs.img.inodeBitmap, ino);
        fs.img.super.freeInodes++;
      }
    }
  }

  /* --- Geçiş 3: nlink sayaçları ------------------------------------ */
  for (let ino = 1; ino < l.inodeCount; ino++) {
    const inode = fs.tryInode(ino);
    if (!inode) continue;
    const expected = nlinkExpected.get(ino) ?? 0;
    if (expected !== inode.nlink) {
      issues.push({
        severity: "error",
        code: "NLINK_MISMATCH",
        title: `inode ${ino}: nlink=${inode.nlink} ama ${expected} dizin girdisi bulundu`,
        detail:
          "Bağlantı sayacı bozuk. Düşük sayaç veri kaybına, yüksek sayaç sızıntıya yol açar." +
          (repair ? ` Onarım: nlink=${expected} yapıldı.` : ""),
        ino,
        repaired: repair,
      });
      if (repair) inode.nlink = expected;
    }
  }
  yield {
    kind: "read-block",
    title: `Geçiş 3/5: nlink sayaçları doğrulandı (${allocatedInodes} inode)`,
    detail: "Her inode'a kaç dizin girdisinin işaret ettiği sayıldı ve nlink ile karşılaştırıldı.",
    us: T.scan * 2,
  };

  /* --- Geçiş 4: blok tahsis tutarlılığı ---------------------------- */
  const blockUse = new Map<number, number[]>();
  for (let ino = 1; ino < l.inodeCount; ino++) {
    const inode = fs.tryInode(ino);
    if (!inode) continue;
    for (const b of [...fs.fileBlocks(inode), ...fs.indirectBlocks(inode)]) {
      if (b < l.dataStart || b >= l.totalBlocks) {
        issues.push({
          severity: "error",
          code: "BAD_BLOCK_PTR",
          title: `inode ${ino} geçersiz blok işaretçisi: ${b}`,
          detail: `Veri bölgesi ${l.dataStart}–${l.totalBlocks - 1} aralığında olmalı.`,
          ino,
          block: b,
        });
        continue;
      }
      const arr = blockUse.get(b) ?? [];
      arr.push(ino);
      blockUse.set(b, arr);
    }
  }

  for (const [b, owners] of blockUse) {
    if (owners.length > 1) {
      issues.push({
        severity: "error",
        code: "DUP_BLOCK",
        title: `Blok ${b} birden çok inode tarafından kullanılıyor: ${owners.join(", ")}`,
        detail:
          "Çift tahsis (cross-linked block) — iki dosya aynı fiziksel bloğu paylaşıyor, veri bozulur.",
        block: b,
      });
    }
    if (!getBit(fs.img.blockBitmap, b)) {
      issues.push({
        severity: "error",
        code: "BBITMAP_MISS",
        title: `Blok ${b} kullanımda ama bitmap'te boş`,
        detail: "Bu blok başka bir dosyaya tahsis edilebilir ve veri kaybı olur." + (repair ? " Onarıldı." : ""),
        block: b,
        repaired: repair,
      });
      if (repair) {
        setBit(fs.img.blockBitmap, b);
        fs.img.super.freeBlocks--;
      }
    }
  }

  let lost = 0;
  for (let b = l.dataStart; b < l.totalBlocks; b++) {
    if (getBit(fs.img.blockBitmap, b) && !blockUse.has(b)) {
      lost++;
      if (repair) {
        clearBit(fs.img.blockBitmap, b);
        fs.img.blockOwner[b] = -1;
        fs.img.super.freeBlocks++;
      }
    }
  }
  if (lost > 0) {
    issues.push({
      severity: "error",
      code: "LOST_BLOCKS",
      title: `${lost} kayıp blok (bitmap'te dolu, sahibi yok)`,
      detail:
        "Bloklar tahsis edilmiş ama hiçbir inode onları göstermiyor — disk sızıntısı. " +
        (repair ? "Onarım: bloklar boş havuza geri verildi." : ""),
      repaired: repair,
    });
  }

  yield {
    kind: "read-block",
    title: `Geçiş 4/5: ${blockUse.size} kullanılan blok denetlendi`,
    detail: "Çift tahsis, kayıp blok ve bitmap uyuşmazlıkları arandı.",
    us: T.scan * 4,
  };

  /* --- Geçiş 5: sayaçlar ------------------------------------------- */
  const stat = fs.statfs();
  if (stat.freeDataBlocks !== fs.img.super.freeBlocks) {
    issues.push({
      severity: "warn",
      code: "SB_COUNT",
      title: `Superblock boş blok sayacı hatalı: ${fs.img.super.freeBlocks} yazıyor, gerçek ${stat.freeDataBlocks}`,
      detail: "Sayaç bilgilendirme amaçlıdır; onarımı basittir." + (repair ? " Onarıldı." : ""),
      repaired: repair,
    });
    if (repair) fs.img.super.freeBlocks = stat.freeDataBlocks;
  }
  if (stat.freeInodes !== fs.img.super.freeInodes) {
    issues.push({
      severity: "warn",
      code: "SB_ICOUNT",
      title: `Superblock boş inode sayacı hatalı: ${fs.img.super.freeInodes} yazıyor, gerçek ${stat.freeInodes}`,
      detail: (repair ? "Onarıldı." : "Onarım için fsck --repair çalıştırın."),
      repaired: repair,
    });
    if (repair) fs.img.super.freeInodes = stat.freeInodes;
  }

  if (repair) {
    fs.img.super.clean = true;
    fs.img.journal.openTx = null;
  }

  const errors = issues.filter((i) => i.severity === "error").length;
  // Onarım modunda "tutarlı mı?" sorusunun cevabı ONARIM SONRASI duruma bakar.
  const unresolved = issues.filter(
    (i) => i.severity === "error" && !i.repaired,
  ).length;
  yield {
    kind: unresolved > 0 ? "warn" : "done",
    title:
      errors === 0
        ? `Geçiş 5/5: Dosya sistemi TUTARLI ✓ (${issues.length} uyarı)`
        : repair
          ? `Geçiş 5/5: ${errors} hata onarıldı → dosya sistemi tutarlı ✓`
          : `Geçiş 5/5: ${errors} TUTARSIZLIK bulundu ✗`,
    detail:
      errors === 0
        ? "Hiçbir yapısal hata yok."
        : issues
            .filter((i) => i.severity === "error")
            .slice(0, 4)
            .map((i) => `• ${i.title}`)
            .join("\n"),
    us: T.scan,
  };

  return {
    issues,
    checked: { inodes: allocatedInodes, blocks: blockUse.size, dirs: dirCount.n },
    clean: unresolved === 0,
  };
}

/* ================================================================== */
/* Defrag                                                             */
/* ================================================================== */

export interface DefragReport {
  before: number;
  after: number;
  moved: number;
}

/**
 * Basit sıkıştırma (compaction): tüm dosyaların blokları veri bölgesinin
 * başından itibaren sırayla yeniden yerleştirilir. Böylece hem iç boşluklar
 * kapanır hem de her dosya bitişik hâle gelir.
 */
export function* defrag(fs: SimFileSystem): Op<DefragReport> {
  const before = fs.fragmentation();
  const l = fs.layout;

  yield {
    kind: "info",
    title: `Defrag başlıyor — mevcut parçalanma %${before.toFixed(1)}`,
    detail:
      "Her dosyanın içeriği okunup diskin başından itibaren bitişik olarak yeniden yazılacak.",
    us: 40,
  };

  // Tüm dosya içeriklerini oku (dizinler dahil)
  const contents = new Map<number, Uint8Array>();
  for (let ino = 1; ino < l.inodeCount; ino++) {
    const i = fs.tryInode(ino);
    if (!i) continue;
    contents.set(ino, fs.readFileData(i));
  }

  // Veri bölgesini tamamen boşalt
  for (let b = l.dataStart; b < l.totalBlocks; b++) {
    clearBit(fs.img.blockBitmap, b);
    fs.img.blocks[b] = new Uint8Array(l.blockSize);
    fs.img.blockOwner[b] = -1;
  }
  fs.img.super.freeBlocks = l.dataBlocks;

  for (const i of fs.img.inodes) {
    if (!i) continue;
    i.direct = new Array(i.direct.length).fill(-1);
    i.singleIndirect = null;
    i.doubleIndirect = null;
    i.contigStart = null;
    i.contigLen = 0;
    i.linkedHead = null;
    i.blocks = 0;
  }

  yield {
    kind: "free-block",
    title: "Veri bölgesi geçici olarak boşaltıldı",
    detail: `${l.dataBlocks} blok serbest — içerikler bellekte tutuluyor`,
    us: 120,
  };

  let moved = 0;
  for (let ino = 1; ino < l.inodeCount; ino++) {
    const i = fs.tryInode(ino);
    if (!i) continue;
    const data = contents.get(ino);
    if (!data || data.length === 0) continue;
    yield* fs.writeFileData(i, data, null, -1);
    moved += i.blocks;
    yield {
      kind: "write-block",
      title: `inode ${ino} yeniden yerleştirildi (${i.blocks} blok, bitişik)`,
      detail: `Bloklar: ${fs.fileBlocks(i).slice(0, 10).join(", ")}`,
      blocks: fs.fileBlocks(i),
      inodes: [ino],
      us: 60,
    };
  }

  fs.rebuildBitmaps();
  const after = fs.fragmentation();

  yield {
    kind: "done",
    title: `Defrag tamamlandı — parçalanma %${before.toFixed(1)} → %${after.toFixed(1)}`,
    detail: `${moved} blok taşındı · en büyük bitişik boş alan: ${fs.statfs().largestFreeRun} blok`,
    us: 80,
  };

  return { before, after, moved };
}
