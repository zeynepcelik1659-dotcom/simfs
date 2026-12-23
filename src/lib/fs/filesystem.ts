/**
 * SimFS — Dosya sistemi çekirdeği.
 *
 * Buradaki her işlem bir *generator*'dır: her `yield` gerçek bir çekirdek adımını
 * temsil eder ve o adım çalıştığı anda diskin durumu gerçekten değişir.
 * Arayüzdeki "adım adım oynatıcı" bu generator'ı tek tek ilerletir; yani
 * animasyon sahte değil, çekirdeğin kendisidir.
 */

import {
  clearBit,
  countFree,
  createBitmap,
  findFirstFree,
  findFreeRun,
  getBit,
  largestFreeRun,
  setBit,
} from "./bitmap";
import { decodeDirEntries, encodeDirEntries, realEntryCount } from "./dirent";
import { CrashError, FsError } from "./errors";
import {
  applySymbolicMode,
  cloneInode,
  makeInode,
  modeToRwx,
  S_ISGID,
  S_ISVTX,
  serializeInode,
} from "./inode";
import { computeLayout, DEFAULT_MKFS, inodeBlockOf, MkfsConfig, metaRoleOf } from "./layout";
import { basename, dirname, joinPath, normalizePath, splitPath, validateName } from "./path";
import {
  applyUmask,
  checkAccess,
  isOwnerOrRoot,
  PermBit,
  stickyAllows,
} from "./permissions";
import {
  AllocPolicy,
  BlockRole,
  CrashPhase,
  DirEntry,
  DiskImage,
  DiskLayout,
  DIRECT_POINTERS,
  FileType,
  Inode,
  JournalRecord,
  Op,
  ProcessContext,
  SIMFS_MAGIC,
  SYMLINK_MAX_HOPS,
} from "./types";

export const ROOT_INO = 1;

/** Simüle edilmiş donanım gecikmeleri (mikrosaniye). */
const T = {
  perm: 4,
  resolve: 9,
  bitmapScan: 18,
  blockRead: 55,
  blockWrite: 85,
  inodeIO: 35,
  journal: 120,
  superblock: 45,
};

const enc = new TextEncoder();
const dec = new TextDecoder();

export interface StatFs {
  totalBlocks: number;
  dataBlocks: number;
  usedDataBlocks: number;
  freeDataBlocks: number;
  totalInodes: number;
  usedInodes: number;
  freeInodes: number;
  blockSize: number;
  fragmentation: number;
  largestFreeRun: number;
}

export interface TreeNode {
  ino: number;
  name: string;
  path: string;
  type: FileType;
  mode: number;
  uid: number;
  gid: number;
  size: number;
  nlink: number;
  mtime: number;
  blocks: number;
  policy: AllocPolicy;
  /** sembolik bağın hedefi */
  target?: string;
  children?: TreeNode[];
}

export class SimFileSystem {
  img: DiskImage;
  /** silahlanmış çökme aşaması — bir sonraki denk gelen noktada tetiklenir */
  crashArm: CrashPhase | null = null;
  /** son çökmenin açıklaması */
  lastCrash: string | null = null;

  constructor(img: DiskImage) {
    this.img = img;
  }

  /* ================================================================ */
  /* Kısayollar                                                       */
  /* ================================================================ */

  get layout(): DiskLayout {
    return this.img.super.layout;
  }
  get bs(): number {
    return this.layout.blockSize;
  }
  get ptrsPerBlock(): number {
    return Math.floor(this.bs / 4);
  }

  inodeAt(ino: number): Inode {
    const i = this.img.inodes[ino];
    if (!i) throw new FsError("ENOENT", `inode ${ino} tahsis edilmemiş`);
    return i;
  }

  tryInode(ino: number): Inode | null {
    return this.img.inodes[ino] ?? null;
  }

  /* ================================================================ */
  /* mkfs — diski biçimlendir                                         */
  /* ================================================================ */

  static *mkfs(cfg: Partial<MkfsConfig> = {}): Op<SimFileSystem> {
    const config: MkfsConfig = { ...DEFAULT_MKFS, ...cfg };
    const layout = computeLayout(config);
    const now = Date.now();

    yield {
      kind: "info",
      title: `mkfs başlatıldı — ${config.totalBlocks} blok × ${config.blockSize} bayt`,
      detail:
        `Toplam kapasite ${((config.totalBlocks * config.blockSize) / 1024).toFixed(0)} KB · ` +
        `${config.inodeCount} inode`,
      us: 50,
    };

    const blocks: Uint8Array[] = [];
    for (let i = 0; i < layout.totalBlocks; i++) {
      blocks.push(new Uint8Array(layout.blockSize));
    }

    const img: DiskImage = {
      super: {
        magic: SIMFS_MAGIC,
        label: config.label,
        layout,
        freeBlocks: layout.dataBlocks,
        freeInodes: layout.inodeCount - 1, // inode 0 kullanılmaz
        clean: true,
        mountCount: 0,
        lastMount: now,
        createdAt: now,
        policy: "indexed",
        journaling: true,
      },
      blocks,
      inodes: new Array(layout.inodeCount).fill(null),
      inodeBitmap: createBitmap(layout.inodeCount),
      blockBitmap: createBitmap(layout.totalBlocks),
      blockOwner: new Int32Array(layout.totalBlocks).fill(-1),
      journal: { records: [], nextTx: 1, nextSeq: 1, openTx: null, committed: [] },
    };

    // Meta veri bölgelerini "dolu" işaretle
    for (let b = 0; b < layout.dataStart; b++) {
      setBit(img.blockBitmap, b);
      img.blockOwner[b] = -2; // meta
    }
    // inode 0 kullanılmaz
    setBit(img.inodeBitmap, 0);

    yield {
      kind: "superblock",
      title: "Disk yerleşimi yazıldı",
      detail:
        `Superblock: 0 · Journal: ${layout.journalStart}–${layout.journalStart + layout.journalBlocks - 1} · ` +
        `Inode bitmap: ${layout.inodeBitmapStart} · Blok bitmap: ${layout.blockBitmapStart} · ` +
        `Inode tablosu: ${layout.inodeTableStart}–${layout.inodeTableStart + layout.inodeTableBlocks - 1} · ` +
        `Veri: ${layout.dataStart}–${layout.totalBlocks - 1}`,
      blocks: Array.from({ length: layout.dataStart }, (_, i) => i),
      us: T.blockWrite * 3,
    };

    const fs = new SimFileSystem(img);

    // Kök dizini oluştur
    const root = makeInode(ROOT_INO, "dir", 0o755, 0, 0, "indexed", now);
    root.nlink = 2; // "." ve ebeveyn olarak kendisi
    img.inodes[ROOT_INO] = root;
    setBit(img.inodeBitmap, ROOT_INO);
    img.super.freeInodes--;

    yield {
      kind: "alloc-inode",
      title: `Kök dizin inode'u tahsis edildi (ino=${ROOT_INO})`,
      detail: "mode=0755 uid=0 gid=0 nlink=2 — kök dizin her zaman inode 1'dir",
      inodes: [ROOT_INO],
      us: T.inodeIO,
    };

    yield* fs.writeDirEntries(root, [
      { name: ".", ino: ROOT_INO, type: "dir" },
      { name: "..", ino: ROOT_INO, type: "dir" },
    ]);

    yield {
      kind: "done",
      title: "Dosya sistemi hazır",
      detail: `Etiket: ${config.label} · Boş blok: ${img.super.freeBlocks} · Boş inode: ${img.super.freeInodes}`,
      us: T.superblock,
    };

    return fs;
  }

  /* ================================================================ */
  /* Journal                                                          */
  /* ================================================================ */

  private pushJournal(rec: Omit<JournalRecord, "seq" | "at">): void {
    const j = this.img.journal;
    j.records.push({ ...rec, seq: j.nextSeq++, at: Date.now() });
    // journal alanı dairesel tampondur: eski kayıtları at
    const maxRecords = this.layout.journalBlocks * 8;
    if (j.records.length > maxRecords) {
      j.records.splice(0, j.records.length - maxRecords);
    }
  }

  *txBegin(desc: string): Op<number> {
    if (!this.img.super.journaling) {
      yield {
        kind: "warn",
        title: "Journaling KAPALI — işlem günlüğe yazılmıyor",
        detail:
          "Bu modda bir çökme yaşanırsa yarım kalmış değişiklikler diskte kalır ve fsck gerekir.",
        us: 5,
      };
      return -1;
    }
    const tx = this.img.journal.nextTx++;
    this.img.journal.openTx = tx;
    this.pushJournal({ tx, kind: "TX_BEGIN", desc });
    this.img.super.clean = false;
    yield {
      kind: "journal",
      title: `JOURNAL: TX#${tx} BEGIN`,
      detail: `${desc} — superblock "temiz" biti geçici olarak 0 yapıldı`,
      blocks: [this.layout.journalSuperStart],
      us: T.journal,
    };
    return tx;
  }

  private recordBlockImage(tx: number, blockNo: number, desc: string): void {
    if (tx < 0) return;
    this.pushJournal({
      tx,
      kind: "BLOCK_IMAGE",
      desc,
      blockNo,
      before: Array.from(this.img.blocks[blockNo]),
    });
  }

  private recordInodeImage(tx: number, ino: number, desc: string): void {
    if (tx < 0) return;
    const before = this.img.inodes[ino];
    this.pushJournal({
      tx,
      kind: "INODE_IMAGE",
      desc,
      ino,
      inodeBefore: before ? cloneInode(before) : null,
    });
  }

  *txCommit(tx: number, desc: string): Op<void> {
    if (tx < 0) {
      this.img.super.clean = true;
      return;
    }
    this.maybeCrash("before-commit");
    this.pushJournal({ tx, kind: "TX_COMMIT", desc });
    this.img.journal.openTx = null;
    yield {
      kind: "journal",
      title: `JOURNAL: TX#${tx} COMMIT`,
      detail: `${desc} — kayıt kalıcı, artık geri alınmaz`,
      blocks: [this.layout.journalSuperStart],
      us: T.journal,
    };
    this.maybeCrash("after-commit");
    this.pushJournal({ tx, kind: "CHECKPOINT", desc: "değişiklikler diske uygulandı" });
    this.img.super.clean = true;
    yield {
      kind: "superblock",
      title: "Checkpoint tamamlandı, superblock temiz",
      detail: `Boş blok: ${this.img.super.freeBlocks} · Boş inode: ${this.img.super.freeInodes}`,
      blocks: [0],
      us: T.superblock,
    };
  }

  /** Açık işlemi geri alır (crash sonrası kurtarma). */
  *journalRollback(): Op<number> {
    const j = this.img.journal;
    const tx = j.openTx;
    if (tx === null) {
      yield {
        kind: "info",
        title: "Geri alınacak açık işlem yok",
        detail: "Journal tutarlı — tüm işlemler commit edilmiş.",
        us: 20,
      };
      return 0;
    }

    const recs = j.records.filter((r) => r.tx === tx).reverse();
    let undone = 0;
    yield {
      kind: "journal",
      title: `Kurtarma: TX#${tx} commit edilmemiş — geri alınıyor (undo)`,
      detail: `${recs.length} kayıt taranacak`,
      us: T.journal,
    };

    for (const r of recs) {
      if (r.kind === "BLOCK_IMAGE" && r.blockNo !== undefined && r.before) {
        this.img.blocks[r.blockNo] = Uint8Array.from(r.before);
        undone++;
        yield {
          kind: "write-block",
          title: `Blok ${r.blockNo} eski görüntüsüne döndürüldü`,
          detail: r.desc,
          blocks: [r.blockNo],
          us: T.blockWrite,
        };
      } else if (r.kind === "INODE_IMAGE" && r.ino !== undefined) {
        this.img.inodes[r.ino] = r.inodeBefore ? cloneInode(r.inodeBefore) : null;
        if (r.inodeBefore) setBit(this.img.inodeBitmap, r.ino);
        else clearBit(this.img.inodeBitmap, r.ino);
        undone++;
        yield {
          kind: "inode-update",
          title: `Inode ${r.ino} eski görüntüsüne döndürüldü`,
          detail: r.inodeBefore ? r.desc : "inode tahsisi geri alındı",
          inodes: [r.ino],
          us: T.inodeIO,
        };
      }
    }

    // bitmap'i inode/blok gerçeğiyle yeniden senkronla
    this.rebuildBitmaps();
    j.openTx = null;
    this.img.super.clean = true;

    yield {
      kind: "done",
      title: `Journal replay tamamlandı — ${undone} değişiklik geri alındı`,
      detail: "Dosya sistemi çökme öncesi tutarlı hâline döndü.",
      us: T.superblock,
    };
    return undone;
  }

  /* ================================================================ */
  /* Çökme simülasyonu                                                */
  /* ================================================================ */

  armCrash(phase: CrashPhase): void {
    this.crashArm = phase;
  }

  maybeCrash(phase: CrashPhase): void {
    if (this.crashArm === phase) {
      this.crashArm = null;
      this.img.super.clean = false;
      this.lastCrash = phase;
      throw new CrashError(phase);
    }
  }

  /* ================================================================ */
  /* Blok ve inode tahsisi                                            */
  /* ================================================================ */

  private allocBlockRaw(): number {
    const b = findFirstFree(
      this.img.blockBitmap,
      this.layout.dataStart,
      this.layout.totalBlocks,
    );
    if (b < 0) throw new FsError("ENOSPC", "Boş veri bloğu kalmadı");
    setBit(this.img.blockBitmap, b);
    this.img.super.freeBlocks--;
    return b;
  }

  private allocRunRaw(len: number): number {
    const start = findFreeRun(
      this.img.blockBitmap,
      this.layout.dataStart,
      this.layout.totalBlocks,
      len,
    );
    if (start < 0) {
      const largest = largestFreeRun(
        this.img.blockBitmap,
        this.layout.dataStart,
        this.layout.totalBlocks,
      );
      throw new FsError(
        "ENOSPC",
        `Bitişik tahsis için ${len} ardışık boş blok gerekiyor ama en büyük boş dizi ${largest} blok. ` +
          `Bu, DIŞ PARÇALANMA (external fragmentation) örneğidir — toplam boş alan yeterli olsa bile ardışık değil.`,
      );
    }
    for (let i = 0; i < len; i++) setBit(this.img.blockBitmap, start + i);
    this.img.super.freeBlocks -= len;
    return start;
  }

  private freeBlockRaw(b: number): void {
    if (b < this.layout.dataStart) return;
    if (getBit(this.img.blockBitmap, b)) {
      clearBit(this.img.blockBitmap, b);
      this.img.super.freeBlocks++;
    }
    this.img.blocks[b] = new Uint8Array(this.bs);
    this.img.blockOwner[b] = -1;
  }

  private allocInodeRaw(): number {
    const ino = findFirstFree(this.img.inodeBitmap, 1, this.layout.inodeCount);
    if (ino < 0) throw new FsError("ENFILE", "Inode tablosu dolu");
    setBit(this.img.inodeBitmap, ino);
    this.img.super.freeInodes--;
    return ino;
  }

  private freeInodeRaw(ino: number): void {
    clearBit(this.img.inodeBitmap, ino);
    this.img.inodes[ino] = null;
    this.img.super.freeInodes++;
  }

  /* ================================================================ */
  /* Dosya verisi: okuma / yazma / tahsis stratejileri                */
  /* ================================================================ */

  private payload(policy: AllocPolicy): number {
    // Bağlı tahsiste her bloğun son 4 baytı "sonraki blok" işaretçisidir.
    return policy === "linked" ? this.bs - 4 : this.bs;
  }

  /** Bir inode'un veri bloklarını (dolaylı bloklar hariç) sırayla döndürür. */
  fileBlocks(inode: Inode): number[] {
    const payload = this.payload(inode.policy);
    const count = Math.ceil(inode.size / payload);
    if (count === 0) return [];

    if (inode.policy === "contiguous") {
      if (inode.contigStart === null) return [];
      return Array.from({ length: inode.contigLen }, (_, i) => inode.contigStart! + i);
    }

    if (inode.policy === "linked") {
      const out: number[] = [];
      let cur = inode.linkedHead ?? -1;
      let guard = 0;
      while (cur >= 0 && guard++ < count + 2) {
        out.push(cur);
        const dv = new DataView(this.img.blocks[cur].buffer);
        cur = dv.getInt32(this.bs - 4, true);
      }
      return out;
    }

    // indexed
    const out: number[] = [];
    for (let i = 0; i < Math.min(count, DIRECT_POINTERS); i++) {
      if (inode.direct[i] >= 0) out.push(inode.direct[i]);
    }
    if (count > DIRECT_POINTERS && inode.singleIndirect !== null) {
      const ptrs = this.readPointerBlock(inode.singleIndirect);
      for (let i = 0; i < count - DIRECT_POINTERS && i < this.ptrsPerBlock; i++) {
        if (ptrs[i] >= 0) out.push(ptrs[i]);
      }
    }
    const afterSingle = DIRECT_POINTERS + this.ptrsPerBlock;
    if (count > afterSingle && inode.doubleIndirect !== null) {
      const l1 = this.readPointerBlock(inode.doubleIndirect);
      let remaining = count - afterSingle;
      for (let i = 0; i < this.ptrsPerBlock && remaining > 0; i++) {
        if (l1[i] < 0) break;
        const l2 = this.readPointerBlock(l1[i]);
        for (let k = 0; k < this.ptrsPerBlock && remaining > 0; k++) {
          if (l2[k] < 0) break;
          out.push(l2[k]);
          remaining--;
        }
      }
    }
    return out;
  }

  /** Dolaylı (pointer) blokları — bunlar da diskte yer kaplar. */
  indirectBlocks(inode: Inode): number[] {
    const out: number[] = [];
    if (inode.policy !== "indexed") return out;
    if (inode.singleIndirect !== null) out.push(inode.singleIndirect);
    if (inode.doubleIndirect !== null) {
      out.push(inode.doubleIndirect);
      const l1 = this.readPointerBlock(inode.doubleIndirect);
      for (let i = 0; i < this.ptrsPerBlock; i++) {
        if (l1[i] < 0) break;
        out.push(l1[i]);
      }
    }
    return out;
  }

  private readPointerBlock(b: number): Int32Array {
    const src = this.img.blocks[b];
    const out = new Int32Array(this.ptrsPerBlock);
    const dv = new DataView(src.buffer, src.byteOffset, src.byteLength);
    for (let i = 0; i < this.ptrsPerBlock; i++) out[i] = dv.getInt32(i * 4, true);
    return out;
  }

  private writePointerBlock(b: number, ptrs: number[]): void {
    const buf = new Uint8Array(this.bs).fill(0xff); // -1
    const dv = new DataView(buf.buffer);
    for (let i = 0; i < this.ptrsPerBlock; i++) {
      dv.setInt32(i * 4, i < ptrs.length ? ptrs[i] : -1, true);
    }
    this.img.blocks[b] = buf;
  }

  readFileData(inode: Inode): Uint8Array {
    const out = new Uint8Array(inode.size);
    const payload = this.payload(inode.policy);
    const blocks = this.fileBlocks(inode);
    let off = 0;
    for (const b of blocks) {
      const n = Math.min(payload, inode.size - off);
      if (n <= 0) break;
      out.set(this.img.blocks[b].subarray(0, n), off);
      off += n;
    }
    return out;
  }

  readFileText(inode: Inode): string {
    return dec.decode(this.readFileData(inode));
  }

  /** Bu kullanıcının kullandığı toplam blok sayısı (kota için). */
  usedBlocksByUid(uid: number): number {
    let total = 0;
    for (const i of this.img.inodes) {
      if (i && i.uid === uid) total += i.blocks;
    }
    return total;
  }

  /**
   * Dosyanın tüm içeriğini yeniden yazar (editör kaydetme yolu).
   * Eski bloklar serbest bırakılır, seçili stratejiye göre yenileri tahsis edilir.
   */
  *writeFileData(
    inode: Inode,
    data: Uint8Array,
    ctx: ProcessContext | null,
    tx: number,
  ): Op<void> {
    const oldBlocks = this.fileBlocks(inode).length;
    yield* this.freeFileBlocks(inode, tx);

    const payload = this.payload(inode.policy);
    const need = data.length === 0 ? 0 : Math.ceil(data.length / payload);

    if (need > 0) {
      // ---- Kota kontrolü -------------------------------------------------
      if (ctx && ctx.quotaBlocks > 0 && ctx.uid !== 0 && !ctx.elevated) {
        const used = this.usedBlocksByUid(ctx.uid);
        const after = used - oldBlocks + need;
        if (after > ctx.quotaBlocks) {
          throw new FsError(
            "EDQUOT",
            `Kota ${ctx.quotaBlocks} blok; bu yazma sonrası ${after} blok olurdu (şu an ${used}).`,
          );
        }
        yield {
          kind: "quota",
          title: `Kota kontrolü: ${after}/${ctx.quotaBlocks} blok`,
          detail: "Kullanıcı kotası aşılmıyor ✓",
          us: T.bitmapScan,
        };
      }

      // ---- Boş alan kontrolü ---------------------------------------------
      const free = countFree(
        this.img.blockBitmap,
        this.layout.dataStart,
        this.layout.totalBlocks,
      );
      if (free < need) {
        throw new FsError(
          "ENOSPC",
          `${need} blok gerekiyor, yalnızca ${free} boş blok var.`,
        );
      }
    }

    const allocated: number[] = [];

    if (inode.policy === "contiguous") {
      if (need > 0) {
        const start = this.allocRunRaw(need);
        for (let i = 0; i < need; i++) allocated.push(start + i);
        inode.contigStart = start;
        inode.contigLen = need;
        yield {
          kind: "alloc-block",
          title: `Bitişik tahsis: blok ${start}–${start + need - 1} (${need} blok)`,
          detail:
            "Bitişik strateji: tek bir aralık tutulur; sıralı okuma en hızlısıdır, " +
            "ancak dosya büyüyünce taşınması gerekebilir ve dış parçalanmaya yol açar.",
          blocks: allocated,
          us: T.bitmapScan + T.blockWrite,
        };
      }
    } else if (inode.policy === "linked") {
      for (let i = 0; i < need; i++) {
        const b = this.allocBlockRaw();
        allocated.push(b);
      }
      inode.linkedHead = allocated[0] ?? null;
      if (need > 0) {
        yield {
          kind: "alloc-block",
          title: `Bağlı tahsis: ${need} blok zincirlendi`,
          detail:
            `Zincir: ${allocated.slice(0, 8).join(" → ")}${need > 8 ? " → …" : ""}. ` +
            `Her bloğun son 4 baytı sonraki bloğu gösterir, bu yüzden yararlı yük ${payload} bayttır. ` +
            `Rastgele erişim için baştan yürümek gerekir (O(n)).`,
          blocks: allocated,
          us: T.bitmapScan * need + T.blockWrite,
        };
      }
    } else {
      // indexed
      const directCount = Math.min(need, DIRECT_POINTERS);
      for (let i = 0; i < directCount; i++) {
        const b = this.allocBlockRaw();
        inode.direct[i] = b;
        allocated.push(b);
      }
      for (let i = directCount; i < DIRECT_POINTERS; i++) inode.direct[i] = -1;

      if (directCount > 0) {
        yield {
          kind: "alloc-block",
          title: `Doğrudan işaretçiler dolduruldu: ${allocated.join(", ")}`,
          detail: `inode.direct[0..${directCount - 1}] → ilk ${directCount} blok`,
          blocks: [...allocated],
          inodes: [inode.ino],
          us: T.bitmapScan * directCount + T.inodeIO,
        };
      }

      if (need > DIRECT_POINTERS) {
        const singleCount = Math.min(need - DIRECT_POINTERS, this.ptrsPerBlock);
        const ind = this.allocBlockRaw();
        inode.singleIndirect = ind;
        this.img.blockOwner[ind] = inode.ino;
        const ptrs: number[] = [];
        for (let i = 0; i < singleCount; i++) {
          const b = this.allocBlockRaw();
          ptrs.push(b);
          allocated.push(b);
        }
        this.writePointerBlock(ind, ptrs);
        yield {
          kind: "alloc-block",
          title: `TEK DOLAYLI blok devreye girdi (blok ${ind})`,
          detail:
            `Dosya ${DIRECT_POINTERS} doğrudan işaretçiyi aştı. Blok ${ind} artık ` +
            `${singleCount} adet veri bloğunun adresini tutuyor. Dolaylı blok da diskte yer kaplar!`,
          blocks: [ind, ...ptrs],
          inodes: [inode.ino],
          us: T.blockWrite + T.bitmapScan * singleCount,
        };
      } else {
        inode.singleIndirect = null;
      }

      const afterSingle = DIRECT_POINTERS + this.ptrsPerBlock;
      if (need > afterSingle) {
        const dbl = this.allocBlockRaw();
        inode.doubleIndirect = dbl;
        this.img.blockOwner[dbl] = inode.ino;
        let remaining = need - afterSingle;
        const l1: number[] = [];
        while (remaining > 0) {
          const mid = this.allocBlockRaw();
          this.img.blockOwner[mid] = inode.ino;
          l1.push(mid);
          const ptrs: number[] = [];
          for (let k = 0; k < this.ptrsPerBlock && remaining > 0; k++) {
            const b = this.allocBlockRaw();
            ptrs.push(b);
            allocated.push(b);
            remaining--;
          }
          this.writePointerBlock(mid, ptrs);
        }
        this.writePointerBlock(dbl, l1);
        yield {
          kind: "alloc-block",
          title: `ÇİFT DOLAYLI blok devreye girdi (blok ${dbl})`,
          detail: `${l1.length} ara işaretçi bloğu üzerinden adresleme yapılıyor.`,
          blocks: [dbl, ...l1],
          inodes: [inode.ino],
          us: T.blockWrite * 2,
        };
      } else {
        inode.doubleIndirect = null;
      }
    }

    // ---- Veriyi bloklara yaz ------------------------------------------
    let off = 0;
    for (let i = 0; i < allocated.length; i++) {
      const b = allocated[i];
      this.recordBlockImage(tx, b, `veri bloğu ${b} yazımı`);
      const buf = new Uint8Array(this.bs);
      const n = Math.min(payload, data.length - off);
      buf.set(data.subarray(off, off + n), 0);
      if (inode.policy === "linked") {
        const dv = new DataView(buf.buffer);
        dv.setInt32(this.bs - 4, i + 1 < allocated.length ? allocated[i + 1] : -1, true);
      }
      this.img.blocks[b] = buf;
      this.img.blockOwner[b] = inode.ino;
      off += n;
    }

    if (allocated.length > 0) {
      yield {
        kind: "write-block",
        title: `${allocated.length} blok diske yazıldı (${data.length} bayt)`,
        detail:
          `Son blokta ${data.length % payload === 0 ? payload : data.length % payload} bayt kullanıldı, ` +
          `kalanı iç parçalanma (internal fragmentation) olarak boşa gidiyor.`,
        blocks: allocated,
        us: T.blockWrite * Math.min(allocated.length, 12),
      };
    }

    inode.size = data.length;
    inode.blocks = allocated.length + this.indirectBlocks(inode).length;
    inode.mtime = Date.now();
    inode.ctime = inode.mtime;
    this.maybeCrash("after-block-alloc");
  }

  private *freeFileBlocks(inode: Inode, tx: number): Op<void> {
    const data = this.fileBlocks(inode);
    const meta = this.indirectBlocks(inode);
    const all = [...data, ...meta];
    if (all.length === 0) return;

    for (const b of all) this.recordBlockImage(tx, b, `blok ${b} serbest bırakılıyor`);
    for (const b of all) this.freeBlockRaw(b);

    inode.direct = new Array(DIRECT_POINTERS).fill(-1);
    inode.singleIndirect = null;
    inode.doubleIndirect = null;
    inode.contigStart = null;
    inode.contigLen = 0;
    inode.linkedHead = null;
    inode.blocks = 0;

    yield {
      kind: "free-block",
      title: `${all.length} blok serbest bırakıldı`,
      detail: `Blok bitmap'te ${all.slice(0, 10).join(", ")}${all.length > 10 ? " …" : ""} bitleri 0 yapıldı`,
      blocks: all,
      us: T.bitmapScan * Math.min(all.length, 12),
    };
  }

  /* ================================================================ */
  /* Dizin okuma / yazma                                              */
  /* ================================================================ */

  readDirEntries(inode: Inode): DirEntry[] {
    if (inode.type !== "dir") throw new FsError("ENOTDIR");
    return decodeDirEntries(this.readFileData(inode));
  }

  private *writeDirEntries(inode: Inode, entries: DirEntry[], tx = -1): Op<void> {
    const data = encodeDirEntries(entries);
    yield* this.writeFileData(inode, data, null, tx);
    for (const b of this.fileBlocks(inode)) this.img.blockOwner[b] = inode.ino;
  }

  /* ================================================================ */
  /* Yol çözümleme                                                    */
  /* ================================================================ */

  /**
   * Yolu bileşen bileşen çözer. Her ara dizinde `x` (geçiş) izni aranır —
   * bu, UNIX'te "dizinin içinden geçebilme" iznidir ve `r`den farklıdır.
   */
  *resolve(
    path: string,
    ctx: ProcessContext,
    opts: { followFinal?: boolean; hops?: number } = {},
  ): Op<{ ino: number; inode: Inode; path: string }> {
    const followFinal = opts.followFinal ?? true;
    const hops = opts.hops ?? 0;
    if (hops > SYMLINK_MAX_HOPS) {
      throw new FsError("ELOOP", `${SYMLINK_MAX_HOPS} yönlendirme aşıldı`);
    }

    const abs = normalizePath(path, ctx.cwd);
    const parts = splitPath(abs);

    let curIno = ROOT_INO;
    let cur = this.inodeAt(ROOT_INO);
    let curPath = "/";

    yield {
      kind: "resolve",
      title: `Yol çözümleniyor: ${abs}`,
      detail: `Kök dizinden (inode ${ROOT_INO}) başlanıyor · ${parts.length} bileşen`,
      inodes: [ROOT_INO],
      us: T.resolve,
    };

    for (let idx = 0; idx < parts.length; idx++) {
      const name = parts[idx];
      const isFinal = idx === parts.length - 1;

      if (cur.type !== "dir") {
        throw new FsError(
          "ENOTDIR",
          `${curPath} bir dizin değil ama yolda ara bileşen olarak kullanıldı`,
        );
      }

      // Ara dizinlerde (ve son bileşene ulaşmak için) `x` izni şart
      const dec = checkAccess(cur, "x", ctx);
      if (!dec.allowed) {
        throw new FsError(
          "EACCES",
          `${curPath} dizininde geçiş (x) izni yok — ${dec.reason}`,
        );
      }
      yield {
        kind: "perm-ok",
        title: `${curPath} → geçiş izni (x) ✓`,
        detail: dec.reason,
        inodes: [curIno],
        us: T.perm,
      };

      const entries = this.readDirEntries(cur);
      const hit = entries.find((e) => e.name === name);
      if (!hit) {
        throw new FsError(
          "ENOENT",
          `${joinPath(curPath, name)} bulunamadı (dizinde ${realEntryCount(entries)} girdi tarandı)`,
        );
      }

      curIno = hit.ino;
      cur = this.inodeAt(curIno);
      curPath = joinPath(curPath, name);

      yield {
        kind: "lookup",
        title: `"${name}" bulundu → inode ${curIno}`,
        detail: `${modeToRwx(cur.mode, cur.type)} uid=${cur.uid} gid=${cur.gid} boyut=${cur.size}B`,
        inodes: [curIno],
        us: T.blockRead,
      };

      // Sembolik bağ takibi
      if (cur.type === "symlink" && (!isFinal || followFinal)) {
        const target = this.readFileText(cur);
        yield {
          kind: "resolve",
          title: `Sembolik bağ takip ediliyor: ${curPath} → ${target}`,
          detail: `Yönlendirme ${hops + 1}/${SYMLINK_MAX_HOPS}`,
          inodes: [curIno],
          us: T.blockRead,
        };
        const rest = parts.slice(idx + 1).join("/");
        const nextPath = target.startsWith("/")
          ? joinPath(target, rest)
          : joinPath(dirname(curPath), rest ? `${target}/${rest}` : target);
        return yield* this.resolve(nextPath, ctx, {
          followFinal,
          hops: hops + 1,
        });
      }
    }

    return { ino: curIno, inode: cur, path: curPath };
  }

  /** Ebeveyn dizini çözer, son bileşeni ad olarak döndürür. */
  *resolveParent(
    path: string,
    ctx: ProcessContext,
  ): Op<{ dirIno: number; dir: Inode; name: string; dirPath: string }> {
    const abs = normalizePath(path, ctx.cwd);
    if (abs === "/") throw new FsError("EINVAL", "Kök dizinin ebeveyni yok");
    const parent = dirname(abs);
    const name = basename(abs);
    const r = yield* this.resolve(parent, ctx);
    if (r.inode.type !== "dir") throw new FsError("ENOTDIR", `${parent} bir dizin değil`);
    return { dirIno: r.ino, dir: r.inode, name, dirPath: r.path };
  }

  private *requirePerm(
    inode: Inode,
    want: PermBit,
    ctx: ProcessContext,
    label: string,
  ): Op<void> {
    const dec = checkAccess(inode, want, ctx);
    if (!dec.allowed) {
      throw new FsError("EACCES", `${label}: ${dec.reason}`);
    }
    yield {
      kind: "perm-ok",
      title: `${label} ✓`,
      detail: dec.reason,
      inodes: [inode.ino],
      us: T.perm,
    };
  }

  /* ================================================================ */
  /* Sistem çağrıları                                                 */
  /* ================================================================ */

  /** Yeni bir inode oluşturup ebeveyn dizine bağlar (mkdir/create/symlink ortak yolu). */
  private *createEntry(
    path: string,
    type: FileType,
    requestedMode: number,
    ctx: ProcessContext,
    tx: number,
    payloadText?: string,
  ): Op<number> {
    const { dir, dirPath, name, dirIno } = yield* this.resolveParent(path, ctx);
    validateName(name);

    yield* this.requirePerm(
      dir,
      "w",
      ctx,
      `${dirPath} dizinine yazma izni (w) kontrolü`,
    );

    const entries = this.readDirEntries(dir);
    if (entries.some((e) => e.name === name)) {
      throw new FsError("EEXIST", `${joinPath(dirPath, name)} zaten var`);
    }
    yield {
      kind: "lookup",
      title: `"${name}" adı müsait mi? → evet`,
      detail: `${dirPath} içindeki ${realEntryCount(entries)} girdi tarandı, çakışma yok (EEXIST yok)`,
      inodes: [dirIno],
      us: T.blockRead,
    };

    // umask uygulaması
    const mode = type === "symlink" ? 0o777 : applyUmask(requestedMode, ctx.umask);
    // setgid dizin: grubu ebeveynden miras al
    const inheritGid = (dir.mode & S_ISGID) !== 0;
    const gid = inheritGid ? dir.gid : ctx.gid;

    const ino = this.allocInodeRaw();
    this.recordInodeImage(tx, ino, `inode ${ino} tahsisi`);
    const now = Date.now();
    const policy = type === "file" ? this.img.super.policy : "indexed";
    const node = makeInode(ino, type, mode, ctx.uid, gid, policy, now);
    node.nlink = type === "dir" ? 2 : 1;
    this.img.inodes[ino] = node;

    yield {
      kind: "alloc-inode",
      title: `Boş inode arandı (inode bitmap) → ino=${ino}`,
      detail:
        `bit ${ino} = 1 yapıldı · tip=${type} · mode=${(mode & 0o7777).toString(8).padStart(4, "0")} ` +
        `(${(requestedMode & 0o7777).toString(8)} istendi, umask ${ctx.umask.toString(8).padStart(3, "0")} uygulandı) · ` +
        `uid=${ctx.uid} gid=${gid}${inheritGid ? " (setgid dizinden miras)" : ""} · nlink=${node.nlink}`,
      inodes: [ino],
      us: T.bitmapScan + T.inodeIO,
    };
    this.maybeCrash("after-inode-alloc");

    if (type === "dir") {
      yield* this.writeDirEntries(
        node,
        [
          { name: ".", ino, type: "dir" },
          { name: "..", ino: dirIno, type: "dir" },
        ],
        tx,
      );
      yield {
        kind: "dirent",
        title: `Yeni dizine "." ve ".." girdileri yazıldı`,
        detail: `"." → ${ino} (kendisi), ".." → ${dirIno} (ebeveyn)`,
        blocks: this.fileBlocks(node),
        inodes: [ino],
        us: T.blockWrite,
      };
    } else if (type === "symlink" && payloadText !== undefined) {
      yield* this.writeFileData(node, enc.encode(payloadText), ctx, tx);
      yield {
        kind: "write-block",
        title: `Sembolik bağın hedefi veri bloğuna yazıldı`,
        detail: `"${payloadText}" (${payloadText.length} bayt) — symlink bir inode + küçük bir veri bloğudur`,
        blocks: this.fileBlocks(node),
        inodes: [ino],
        us: T.blockWrite,
      };
    }

    // Ebeveyne girdi ekle
    this.recordInodeImage(tx, dirIno, `ebeveyn ${dirIno} girdi ekleme`);
    entries.push({ name, ino, type });
    yield* this.writeDirEntries(dir, entries, tx);

    if (type === "dir") {
      dir.nlink++; // yeni dizinin ".." girdisi ebeveyni işaret ediyor
    }
    dir.mtime = now;
    dir.ctime = now;

    yield {
      kind: "dirent",
      title: `Ebeveyn dizine girdi eklendi: "${name}" → ${ino}`,
      detail:
        type === "dir"
          ? `${dirPath} nlink ${dir.nlink - 1} → ${dir.nlink} (yeni dizinin ".." girdisi yüzünden)`
          : `${dirPath} içindeki girdi sayısı: ${realEntryCount(entries)}`,
      blocks: this.fileBlocks(dir),
      inodes: [dirIno, ino],
      us: T.blockWrite,
    };

    return ino;
  }

  *mkdir(path: string, ctx: ProcessContext, mode = 0o777): Op<number> {
    const tx = yield* this.txBegin(`mkdir ${normalizePath(path, ctx.cwd)}`);
    const ino = yield* this.createEntry(path, "dir", mode, ctx, tx);
    yield* this.txCommit(tx, `mkdir ${normalizePath(path, ctx.cwd)}`);
    return ino;
  }

  /** `mkdir -p` — ara dizinleri de oluşturur. */
  *mkdirp(path: string, ctx: ProcessContext, mode = 0o777): Op<number> {
    const abs = normalizePath(path, ctx.cwd);
    const parts = splitPath(abs);
    let cur = "";
    let last = ROOT_INO;
    for (const p of parts) {
      cur = joinPath(cur || "/", p);
      let exists = false;
      try {
        const r = yield* this.resolve(cur, ctx);
        last = r.ino;
        exists = true;
      } catch {
        exists = false;
      }
      if (!exists) {
        last = yield* this.mkdir(cur, ctx, mode);
      }
    }
    return last;
  }

  *createFile(path: string, ctx: ProcessContext, mode = 0o666): Op<number> {
    const tx = yield* this.txBegin(`create ${normalizePath(path, ctx.cwd)}`);
    const ino = yield* this.createEntry(path, "file", mode, ctx, tx);
    yield* this.txCommit(tx, `create ${normalizePath(path, ctx.cwd)}`);
    return ino;
  }

  *symlink(target: string, path: string, ctx: ProcessContext): Op<number> {
    const tx = yield* this.txBegin(`symlink ${path} → ${target}`);
    const ino = yield* this.createEntry(path, "symlink", 0o777, ctx, tx, target);
    yield* this.txCommit(tx, `symlink ${path}`);
    return ino;
  }

  *writeFile(path: string, text: string, ctx: ProcessContext): Op<number> {
    const abs = normalizePath(path, ctx.cwd);
    const tx = yield* this.txBegin(`write ${abs}`);
    const r = yield* this.resolve(abs, ctx);
    if (r.inode.type === "dir") throw new FsError("EISDIR", `${abs} bir dizin`);
    yield* this.requirePerm(r.inode, "w", ctx, `${abs} dosyasına yazma izni (w)`);
    this.recordInodeImage(tx, r.ino, `write ${abs}`);
    const data = enc.encode(text);
    yield {
      kind: "info",
      title: `${data.length} bayt yazılacak (${Math.ceil(data.length / this.payload(r.inode.policy)) || 0} blok)`,
      detail: `Strateji: ${r.inode.policy} · blok boyutu ${this.bs} B · eski boyut ${r.inode.size} B`,
      inodes: [r.ino],
      us: 10,
    };
    yield* this.writeFileData(r.inode, data, ctx, tx);
    yield {
      kind: "inode-update",
      title: `Inode ${r.ino} güncellendi`,
      detail: `size=${r.inode.size} blocks=${r.inode.blocks} mtime yenilendi`,
      inodes: [r.ino],
      us: T.inodeIO,
    };
    yield* this.txCommit(tx, `write ${abs}`);
    return data.length;
  }

  *readFile(path: string, ctx: ProcessContext): Op<string> {
    const r = yield* this.resolve(path, ctx);
    if (r.inode.type === "dir") throw new FsError("EISDIR", `${r.path} bir dizin`);
    yield* this.requirePerm(r.inode, "r", ctx, `${r.path} dosyasına okuma izni (r)`);
    const blocks = this.fileBlocks(r.inode);
    yield {
      kind: "read-block",
      title: `${blocks.length} blok okundu`,
      detail:
        blocks.length > 0
          ? `Bloklar: ${blocks.slice(0, 12).join(", ")}${blocks.length > 12 ? " …" : ""}`
          : "Dosya boş, hiç blok tahsis edilmemiş",
      blocks,
      inodes: [r.ino],
      us: T.blockRead * Math.max(1, Math.min(blocks.length, 10)),
    };
    r.inode.atime = Date.now();
    return this.readFileText(r.inode);
  }

  *listDir(path: string, ctx: ProcessContext): Op<DirEntry[]> {
    const r = yield* this.resolve(path, ctx);
    if (r.inode.type !== "dir") throw new FsError("ENOTDIR", `${r.path} bir dizin değil`);
    yield* this.requirePerm(r.inode, "r", ctx, `${r.path} dizinini listeleme izni (r)`);
    const entries = this.readDirEntries(r.inode);
    yield {
      kind: "read-block",
      title: `${realEntryCount(entries)} girdi okundu`,
      detail: `Dizin verisi bloklardan çözüldü: ${this.fileBlocks(r.inode).join(", ")}`,
      blocks: this.fileBlocks(r.inode),
      inodes: [r.ino],
      us: T.blockRead,
    };
    r.inode.atime = Date.now();
    return entries;
  }

  /** Dizin girdisini kaldırır; nlink 0 olursa inode ve blokları serbest kalır. */
  *unlink(path: string, ctx: ProcessContext, allowDir = false): Op<void> {
    const abs = normalizePath(path, ctx.cwd);
    if (abs === "/") throw new FsError("EBUSY", "Kök dizin silinemez");

    const tx = yield* this.txBegin(`unlink ${abs}`);
    const { dir, dirIno, dirPath, name } = yield* this.resolveParent(abs, ctx);
    yield* this.requirePerm(dir, "w", ctx, `${dirPath} dizininden silme izni (w)`);

    const entries = this.readDirEntries(dir);
    const idx = entries.findIndex((e) => e.name === name);
    if (idx < 0) throw new FsError("ENOENT", `${abs} bulunamadı`);

    const targetIno = entries[idx].ino;
    const target = this.inodeAt(targetIno);

    // sticky bit kontrolü (örn. /tmp)
    const sticky = stickyAllows(dir, target, ctx);
    yield {
      kind: sticky.allowed ? "perm-ok" : "perm-deny",
      title: `Sticky bit kontrolü`,
      detail: sticky.reason,
      inodes: [dirIno, targetIno],
      us: T.perm,
    };
    if (!sticky.allowed) throw new FsError("EACCES", sticky.reason);

    if (target.type === "dir") {
      if (!allowDir) throw new FsError("EISDIR", `${abs} bir dizin — rmdir kullanın`);
      const sub = this.readDirEntries(target);
      if (realEntryCount(sub) > 0) {
        throw new FsError(
          "ENOTEMPTY",
          `${abs} içinde ${realEntryCount(sub)} girdi var`,
        );
      }
    }

    this.recordInodeImage(tx, targetIno, `unlink ${abs}`);
    this.recordInodeImage(tx, dirIno, `ebeveyn ${dirPath} girdi silme`);

    entries.splice(idx, 1);
    yield* this.writeDirEntries(dir, entries, tx);
    yield {
      kind: "dirent",
      title: `Dizin girdisi silindi: "${name}"`,
      detail: `${dirPath} artık ${realEntryCount(entries)} girdi içeriyor. Dikkat: inode HENÜZ silinmedi.`,
      blocks: this.fileBlocks(dir),
      inodes: [dirIno],
      us: T.blockWrite,
    };

    if (target.type === "dir") {
      target.nlink -= 2; // kendi "." girdisi + ebeveyndeki adı
      dir.nlink--; // hedefin ".." girdisi kayboldu
      yield {
        kind: "inode-update",
        title: `Ebeveyn nlink ${dir.nlink + 1} → ${dir.nlink}`,
        detail: `Silinen dizinin ".." girdisi ortadan kalktı`,
        inodes: [dirIno],
        us: T.inodeIO,
      };
    } else {
      target.nlink--;
    }

    yield {
      kind: "inode-update",
      title: `inode ${targetIno} nlink → ${target.nlink}`,
      detail:
        target.nlink > 0
          ? `Hâlâ ${target.nlink} hard link var, veri SİLİNMEZ. Bu, hard link'in özüdür.`
          : `nlink 0 oldu → inode ve tüm veri blokları serbest bırakılacak`,
      inodes: [targetIno],
      us: T.inodeIO,
    };

    if (target.nlink <= 0) {
      yield* this.freeFileBlocks(target, tx);
      this.freeInodeRaw(targetIno);
      yield {
        kind: "free-inode",
        title: `Inode ${targetIno} serbest bırakıldı`,
        detail: `Inode bitmap'te bit ${targetIno} = 0 · boş inode: ${this.img.super.freeInodes}`,
        inodes: [targetIno],
        us: T.bitmapScan,
      };
    }

    dir.mtime = Date.now();
    yield* this.txCommit(tx, `unlink ${abs}`);
  }

  *rmdir(path: string, ctx: ProcessContext): Op<void> {
    yield* this.unlink(path, ctx, true);
  }

  /** Özyinelemeli silme (`rm -r`). */
  *rmRecursive(path: string, ctx: ProcessContext): Op<number> {
    const abs = normalizePath(path, ctx.cwd);
    const r = yield* this.resolve(abs, ctx, { followFinal: false });
    let count = 0;

    if (r.inode.type === "dir") {
      const entries = this.readDirEntries(r.inode).filter(
        (e) => e.name !== "." && e.name !== "..",
      );
      yield {
        kind: "info",
        title: `${abs} özyinelemeli siliniyor — ${entries.length} girdi`,
        detail: "Derinlik öncelikli: önce çocuklar, sonra dizinin kendisi",
        inodes: [r.ino],
        us: 10,
      };
      for (const e of entries) {
        count += yield* this.rmRecursive(joinPath(abs, e.name), ctx);
      }
      yield* this.rmdir(abs, ctx);
    } else {
      yield* this.unlink(abs, ctx);
    }
    return count + 1;
  }

  /** Hard link — aynı inode'a ikinci bir ad. */
  *link(target: string, linkPath: string, ctx: ProcessContext): Op<void> {
    const absT = normalizePath(target, ctx.cwd);
    const absL = normalizePath(linkPath, ctx.cwd);
    const tx = yield* this.txBegin(`link ${absL} → ${absT}`);

    const t = yield* this.resolve(absT, ctx);
    if (t.inode.type === "dir") {
      throw new FsError("EPERM", "Dizinlere hard link kurulamaz (döngü riski)");
    }
    if (t.inode.nlink >= 65000) throw new FsError("EMLINK");

    const { dir, dirIno, dirPath, name } = yield* this.resolveParent(absL, ctx);
    validateName(name);
    yield* this.requirePerm(dir, "w", ctx, `${dirPath} dizinine yazma izni (w)`);

    const entries = this.readDirEntries(dir);
    if (entries.some((e) => e.name === name)) throw new FsError("EEXIST", absL);

    this.recordInodeImage(tx, t.ino, `link nlink artışı`);
    entries.push({ name, ino: t.ino, type: t.inode.type });
    yield* this.writeDirEntries(dir, entries, tx);
    t.inode.nlink++;
    t.inode.ctime = Date.now();

    yield {
      kind: "dirent",
      title: `Hard link kuruldu: ${absL} → inode ${t.ino}`,
      detail:
        `YENİ inode oluşturulmadı! Sadece dizin girdisi eklendi ve nlink ${t.inode.nlink - 1} → ${t.inode.nlink}. ` +
        `İki ad da aynı veriyi gösterir; birini silmek diğerini etkilemez.`,
      blocks: this.fileBlocks(dir),
      inodes: [dirIno, t.ino],
      us: T.blockWrite,
    };

    yield* this.txCommit(tx, `link ${absL}`);
  }

  /** Taşıma / yeniden adlandırma — sürükle-bırak bunu çağırır. */
  *rename(from: string, to: string, ctx: ProcessContext): Op<void> {
    const absF = normalizePath(from, ctx.cwd);
    let absT = normalizePath(to, ctx.cwd);

    if (absF === "/") throw new FsError("EBUSY", "Kök dizin taşınamaz");
    if (absT === absF) return;
    if (absT.startsWith(absF + "/")) {
      throw new FsError("EINVAL", "Bir dizin kendi alt dizinine taşınamaz");
    }

    // Hedef mevcut bir dizinse, içine taşı
    try {
      const probe = yield* this.resolve(absT, ctx, { followFinal: false });
      if (probe.inode.type === "dir") absT = joinPath(absT, basename(absF));
    } catch {
      /* hedef yok — yeniden adlandırma */
    }

    const tx = yield* this.txBegin(`rename ${absF} → ${absT}`);

    const src = yield* this.resolveParent(absF, ctx);
    const dst = yield* this.resolveParent(absT, ctx);
    validateName(dst.name);

    yield* this.requirePerm(src.dir, "w", ctx, `Kaynak dizin ${src.dirPath} (w)`);
    yield* this.requirePerm(dst.dir, "w", ctx, `Hedef dizin ${dst.dirPath} (w)`);

    const srcEntries = this.readDirEntries(src.dir);
    const idx = srcEntries.findIndex((e) => e.name === src.name);
    if (idx < 0) throw new FsError("ENOENT", absF);
    const moving = srcEntries[idx];
    const movingInode = this.inodeAt(moving.ino);

    const sticky = stickyAllows(src.dir, movingInode, ctx);
    if (!sticky.allowed) throw new FsError("EACCES", sticky.reason);

    const dstEntries =
      dst.dirIno === src.dirIno ? srcEntries : this.readDirEntries(dst.dir);
    if (dstEntries.some((e) => e.name === dst.name)) {
      throw new FsError("EEXIST", `${absT} zaten var`);
    }

    this.recordInodeImage(tx, src.dirIno, "rename kaynak");
    this.recordInodeImage(tx, dst.dirIno, "rename hedef");

    if (dst.dirIno === src.dirIno) {
      srcEntries[idx] = { ...moving, name: dst.name };
      yield* this.writeDirEntries(src.dir, srcEntries, tx);
      yield {
        kind: "dirent",
        title: `Yeniden adlandırıldı: "${src.name}" → "${dst.name}"`,
        detail:
          `inode ${moving.ino} DEĞİŞMEDİ, veri blokları taşınmadı. ` +
          `Yalnızca dizin girdisindeki ad alanı güncellendi — bu yüzden rename O(1)'dir.`,
        blocks: this.fileBlocks(src.dir),
        inodes: [src.dirIno, moving.ino],
        us: T.blockWrite,
      };
    } else {
      srcEntries.splice(idx, 1);
      yield* this.writeDirEntries(src.dir, srcEntries, tx);
      dstEntries.push({ ...moving, name: dst.name });
      yield* this.writeDirEntries(dst.dir, dstEntries, tx);

      if (movingInode.type === "dir") {
        // ".." girdisini yeni ebeveyne çevir
        const sub = this.readDirEntries(movingInode);
        const dotdot = sub.find((e) => e.name === "..");
        if (dotdot) dotdot.ino = dst.dirIno;
        yield* this.writeDirEntries(movingInode, sub, tx);
        src.dir.nlink--;
        dst.dir.nlink++;
        yield {
          kind: "inode-update",
          title: `".." girdisi güncellendi ve nlink'ler düzeltildi`,
          detail:
            `${src.dirPath} nlink ${src.dir.nlink + 1} → ${src.dir.nlink}, ` +
            `${dst.dirPath} nlink ${dst.dir.nlink - 1} → ${dst.dir.nlink}`,
          inodes: [src.dirIno, dst.dirIno, moving.ino],
          us: T.blockWrite,
        };
      }

      yield {
        kind: "dirent",
        title: `Taşındı: ${absF} → ${absT}`,
        detail:
          `Veri blokları KOPYALANMADI. Aynı disk üzerinde taşıma, girdiyi bir dizinden ` +
          `diğerine almaktan ibarettir; inode ${moving.ino} yerinde kaldı.`,
        blocks: [...this.fileBlocks(src.dir), ...this.fileBlocks(dst.dir)],
        inodes: [src.dirIno, dst.dirIno, moving.ino],
        us: T.blockWrite * 2,
      };
    }

    yield* this.txCommit(tx, `rename ${absF} → ${absT}`);
  }

  /** Kopyalama — taşımanın aksine veri gerçekten çoğaltılır. */
  *copy(from: string, to: string, ctx: ProcessContext): Op<void> {
    const absF = normalizePath(from, ctx.cwd);
    let absT = normalizePath(to, ctx.cwd);
    const src = yield* this.resolve(absF, ctx);
    if (src.inode.type === "dir") {
      throw new FsError("EISDIR", "Dizin kopyalama için `cp -r` gerekir (henüz desteklenmiyor)");
    }
    try {
      const probe = yield* this.resolve(absT, ctx, { followFinal: false });
      if (probe.inode.type === "dir") absT = joinPath(absT, basename(absF));
    } catch {
      /* yeni dosya */
    }
    yield* this.requirePerm(src.inode, "r", ctx, `${absF} okuma izni (r)`);
    const data = this.readFileText(src.inode);
    yield* this.createFile(absT, ctx, src.inode.mode);
    yield* this.writeFile(absT, data, ctx);
    yield {
      kind: "info",
      title: `Kopyalama tamamlandı: ${absT}`,
      detail:
        `Taşımadan farkı: YENİ inode ve YENİ veri blokları tahsis edildi. ` +
        `Disk kullanımı ${src.inode.blocks} blok arttı.`,
      us: 10,
    };
  }

  *chmod(path: string, mode: number | string, ctx: ProcessContext): Op<number> {
    const abs = normalizePath(path, ctx.cwd);
    const tx = yield* this.txBegin(`chmod ${abs}`);
    const r = yield* this.resolve(abs, ctx, { followFinal: false });

    if (!isOwnerOrRoot(r.inode, ctx)) {
      throw new FsError(
        "EPERM",
        `chmod yalnızca dosyanın sahibi (uid ${r.inode.uid}) veya root tarafından yapılabilir; siz uid ${ctx.uid}'siniz`,
      );
    }
    yield {
      kind: "perm-ok",
      title: "Sahiplik kontrolü ✓",
      detail:
        ctx.uid === 0 || ctx.elevated
          ? "root olduğunuz için izin verildi"
          : `inode.uid(${r.inode.uid}) = uid(${ctx.uid})`,
      inodes: [r.ino],
      us: T.perm,
    };

    this.recordInodeImage(tx, r.ino, `chmod ${abs}`);
    const old = r.inode.mode;
    const next =
      typeof mode === "number" ? mode & 0o7777 : applySymbolicMode(old, mode);
    r.inode.mode = next;
    r.inode.ctime = Date.now();

    yield {
      kind: "inode-update",
      title: `Mod değişti: ${old.toString(8).padStart(4, "0")} → ${next.toString(8).padStart(4, "0")}`,
      detail:
        `${modeToRwx(old, r.inode.type)} → ${modeToRwx(next, r.inode.type)} · ` +
        `Yalnızca inode güncellendi, veri blokları değişmedi.` +
        (next & S_ISVTX ? " · sticky bit AKTİF" : "") +
        (next & S_ISGID ? " · setgid AKTİF" : ""),
      inodes: [r.ino],
      us: T.inodeIO,
    };
    yield* this.txCommit(tx, `chmod ${abs}`);
    return next;
  }

  *chown(
    path: string,
    uid: number | null,
    gid: number | null,
    ctx: ProcessContext,
  ): Op<void> {
    const abs = normalizePath(path, ctx.cwd);
    const tx = yield* this.txBegin(`chown ${abs}`);
    const r = yield* this.resolve(abs, ctx, { followFinal: false });

    const isRoot = ctx.uid === 0 || ctx.elevated;
    if (uid !== null && !isRoot) {
      throw new FsError(
        "EPERM",
        "Sahip değiştirmek yalnızca root'a açıktır (aksi halde kotalar delinebilirdi)",
      );
    }
    if (gid !== null && !isRoot && r.inode.uid !== ctx.uid) {
      throw new FsError("EPERM", "Grup değiştirmek için sahip veya root olmalısınız");
    }

    this.recordInodeImage(tx, r.ino, `chown ${abs}`);
    const oldU = r.inode.uid;
    const oldG = r.inode.gid;
    if (uid !== null) r.inode.uid = uid;
    if (gid !== null) r.inode.gid = gid;
    r.inode.ctime = Date.now();

    yield {
      kind: "inode-update",
      title: `Sahiplik: uid ${oldU}→${r.inode.uid}, gid ${oldG}→${r.inode.gid}`,
      detail: "chown setuid/setgid bitlerini güvenlik gereği temizler (gerçek çekirdek davranışı)",
      inodes: [r.ino],
      us: T.inodeIO,
    };
    if (!isRoot) r.inode.mode &= ~0o6000;

    yield* this.txCommit(tx, `chown ${abs}`);
  }

  *stat(path: string, ctx: ProcessContext): Op<{ ino: number; inode: Inode; path: string }> {
    const r = yield* this.resolve(path, ctx, { followFinal: false });
    const blocks = this.fileBlocks(r.inode);
    yield {
      kind: "read-block",
      title: `stat ${r.path}`,
      detail:
        `ino=${r.ino} tip=${r.inode.type} mod=${modeToRwx(r.inode.mode, r.inode.type)} ` +
        `(${r.inode.mode.toString(8).padStart(4, "0")}) uid=${r.inode.uid} gid=${r.inode.gid} ` +
        `boyut=${r.inode.size}B nlink=${r.inode.nlink} bloklar=[${blocks.join(", ")}]`,
      blocks,
      inodes: [r.ino],
      us: T.inodeIO,
    };
    return r;
  }

  *truncate(path: string, size: number, ctx: ProcessContext): Op<void> {
    const abs = normalizePath(path, ctx.cwd);
    const tx = yield* this.txBegin(`truncate ${abs} → ${size}B`);
    const r = yield* this.resolve(abs, ctx);
    yield* this.requirePerm(r.inode, "w", ctx, `${abs} yazma izni (w)`);
    const old = this.readFileData(r.inode);
    const next = new Uint8Array(size);
    next.set(old.subarray(0, Math.min(size, old.length)));
    this.recordInodeImage(tx, r.ino, `truncate ${abs}`);
    yield* this.writeFileData(r.inode, next, ctx, tx);
    yield* this.txCommit(tx, `truncate ${abs}`);
  }

  /* ================================================================ */
  /* Raporlama (React tarafı bunları kullanır)                        */
  /* ================================================================ */

  statfs(): StatFs {
    const l = this.layout;
    const freeData = countFree(this.img.blockBitmap, l.dataStart, l.totalBlocks);
    let usedInodes = 0;
    for (let i = 1; i < l.inodeCount; i++) {
      if (getBit(this.img.inodeBitmap, i)) usedInodes++;
    }
    return {
      totalBlocks: l.totalBlocks,
      dataBlocks: l.dataBlocks,
      usedDataBlocks: l.dataBlocks - freeData,
      freeDataBlocks: freeData,
      totalInodes: l.inodeCount - 1,
      usedInodes,
      freeInodes: l.inodeCount - 1 - usedInodes,
      blockSize: l.blockSize,
      fragmentation: this.fragmentation(),
      largestFreeRun: largestFreeRun(this.img.blockBitmap, l.dataStart, l.totalBlocks),
    };
  }

  /**
   * Parçalanma yüzdesi: dosyaların blokları arasındaki "sıçrama" sayısının
   * olası sıçrama sayısına oranı. 0 = tüm dosyalar bitişik.
   */
  fragmentation(): number {
    let jumps = 0;
    let possible = 0;
    for (const i of this.img.inodes) {
      if (!i) continue;
      const b = this.fileBlocks(i);
      for (let k = 1; k < b.length; k++) {
        possible++;
        if (b[k] !== b[k - 1] + 1) jumps++;
      }
    }
    return possible === 0 ? 0 : (jumps / possible) * 100;
  }

  /** Bir bloğun rolünü (renk kodlaması için) döndürür. */
  blockRole(b: number): BlockRole {
    const meta = metaRoleOf(this.layout, b);
    if (meta) return meta;
    if (!getBit(this.img.blockBitmap, b)) return "free";
    const owner = this.img.blockOwner[b];
    if (owner >= 0) {
      const ino = this.img.inodes[owner];
      if (ino) {
        if (this.indirectBlocks(ino).includes(b)) return "indirect";
        return ino.type === "dir"
          ? "data-dir"
          : ino.type === "symlink"
            ? "data-symlink"
            : "data-file";
      }
    }
    return "data-file";
  }

  /** Bloğun hangi inode'un kaçıncı mantıksal bloğu olduğunu bulur. */
  blockInfo(b: number): { ino: number; index: number; role: BlockRole } {
    const role = this.blockRole(b);
    const owner = this.img.blockOwner[b];
    if (owner >= 0) {
      const ino = this.img.inodes[owner];
      if (ino) {
        const idx = this.fileBlocks(ino).indexOf(b);
        return { ino: owner, index: idx, role };
      }
    }
    return { ino: -1, index: -1, role };
  }

  /** Bir inode'a giden tüm yolları bulur (hard link'leri göstermek için). */
  pathsOf(ino: number): string[] {
    const out: string[] = [];
    const walk = (dirIno: number, prefix: string) => {
      const dir = this.img.inodes[dirIno];
      if (!dir || dir.type !== "dir") return;
      for (const e of this.readDirEntries(dir)) {
        if (e.name === "." || e.name === "..") continue;
        const p = joinPath(prefix, e.name);
        if (e.ino === ino) out.push(p);
        if (e.type === "dir") walk(e.ino, p);
      }
    };
    if (ino === ROOT_INO) return ["/"];
    walk(ROOT_INO, "/");
    return out;
  }

  /** Arayüzün çizeceği dosya ağacı. */
  tree(root = "/"): TreeNode {
    const build = (ino: number, name: string, path: string): TreeNode => {
      const i = this.inodeAt(ino);
      const node: TreeNode = {
        ino,
        name,
        path,
        type: i.type,
        mode: i.mode,
        uid: i.uid,
        gid: i.gid,
        size: i.size,
        nlink: i.nlink,
        mtime: i.mtime,
        blocks: i.blocks,
        policy: i.policy,
      };
      if (i.type === "symlink") node.target = this.readFileText(i);
      if (i.type === "dir") {
        node.children = this.readDirEntries(i)
          .filter((e) => e.name !== "." && e.name !== "..")
          .sort((a, b) =>
            a.type === b.type
              ? a.name.localeCompare(b.name, "tr")
              : a.type === "dir"
                ? -1
                : 1,
          )
          .map((e) => build(e.ino, e.name, joinPath(path, e.name)));
      }
      return node;
    };
    const parts = splitPath(root);
    let ino = ROOT_INO;
    for (const p of parts) {
      const dir = this.inodeAt(ino);
      const hit = this.readDirEntries(dir).find((e) => e.name === p);
      if (!hit) throw new FsError("ENOENT", root);
      ino = hit.ino;
    }
    return build(ino, root === "/" ? "/" : basename(root), root);
  }

  /** Bitmap'leri inode gerçeğinden yeniden üretir (kurtarma sonrası). */
  rebuildBitmaps(): void {
    const l = this.layout;
    this.img.blockBitmap = createBitmap(l.totalBlocks);
    this.img.blockOwner = new Int32Array(l.totalBlocks).fill(-1);
    for (let b = 0; b < l.dataStart; b++) {
      setBit(this.img.blockBitmap, b);
      this.img.blockOwner[b] = -2;
    }
    this.img.inodeBitmap = createBitmap(l.inodeCount);
    setBit(this.img.inodeBitmap, 0);

    let usedData = 0;
    for (let ino = 1; ino < l.inodeCount; ino++) {
      const i = this.img.inodes[ino];
      if (!i) continue;
      setBit(this.img.inodeBitmap, ino);
      for (const b of [...this.fileBlocks(i), ...this.indirectBlocks(i)]) {
        if (b >= l.dataStart && b < l.totalBlocks && !getBit(this.img.blockBitmap, b)) {
          setBit(this.img.blockBitmap, b);
          this.img.blockOwner[b] = ino;
          usedData++;
        }
      }
    }
    this.img.super.freeBlocks = l.dataBlocks - usedData;
    this.img.super.freeInodes =
      l.inodeCount - 1 - this.img.inodes.filter((x, k) => k > 0 && x).length;
  }

  /** Inode'un ham (256 baytlık) disk gösterimi — hex görüntüleyici için. */
  inodeBytes(ino: number): { block: number; offset: number; bytes: Uint8Array } {
    const block = inodeBlockOf(this.layout, ino);
    const perBlock = Math.floor(this.bs / 256);
    const offset = (ino % perBlock) * 256;
    return { block, offset, bytes: serializeInode(this.img.inodes[ino]) };
  }
}
