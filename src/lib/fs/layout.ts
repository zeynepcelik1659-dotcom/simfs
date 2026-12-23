/**
 * SimFS — Disk yerleşimi (disk layout).
 *
 * Disk şu bölgelere ayrılır (ext2 mantığına yakın):
 *
 *   [0]                     Superblock
 *   [1]                     Journal superblock
 *   [2 .. 2+J-1]            Journal alanı (write-ahead log)
 *   [..]                    Inode bitmap
 *   [..]                    Blok bitmap
 *   [..]                    Inode tablosu
 *   [.. sona kadar]         Veri blokları
 */

import { DiskLayout, INODE_SIZE, BlockRole } from "./types";

export interface MkfsConfig {
  blockSize: number;
  totalBlocks: number;
  inodeCount: number;
  journalBlocks: number;
  label: string;
}

export const DEFAULT_MKFS: MkfsConfig = {
  blockSize: 512,
  totalBlocks: 2048,
  inodeCount: 192,
  journalBlocks: 16,
  label: "SIMFS_ROOT",
};

export function computeLayout(cfg: MkfsConfig): DiskLayout {
  const { blockSize, totalBlocks, inodeCount, journalBlocks } = cfg;

  const superBlockStart = 0;
  const journalSuperStart = 1;
  const journalStart = 2;

  const inodeBitmapStart = journalStart + journalBlocks;
  const inodeBitmapBlocks = Math.max(
    1,
    Math.ceil(inodeCount / 8 / blockSize),
  );

  const blockBitmapStart = inodeBitmapStart + inodeBitmapBlocks;
  const blockBitmapBlocks = Math.max(
    1,
    Math.ceil(totalBlocks / 8 / blockSize),
  );

  const inodeTableStart = blockBitmapStart + blockBitmapBlocks;
  const inodeTableBlocks = Math.ceil((inodeCount * INODE_SIZE) / blockSize);

  const dataStart = inodeTableStart + inodeTableBlocks;
  const dataBlocks = totalBlocks - dataStart;

  if (dataBlocks < 16) {
    throw new Error(
      "Disk çok küçük: meta veri bölgelerinden sonra yeterli veri bloğu kalmıyor.",
    );
  }

  return {
    blockSize,
    totalBlocks,
    inodeCount,
    superBlockStart,
    journalSuperStart,
    journalStart,
    journalBlocks,
    inodeBitmapStart,
    inodeBitmapBlocks,
    blockBitmapStart,
    blockBitmapBlocks,
    inodeTableStart,
    inodeTableBlocks,
    dataStart,
    dataBlocks,
  };
}

/** Bir bloğun hangi meta veri bölgesine düştüğünü döndürür. */
export function metaRoleOf(layout: DiskLayout, blockNo: number): BlockRole | null {
  if (blockNo === layout.superBlockStart) return "superblock";
  if (blockNo === layout.journalSuperStart) return "journal-super";
  if (
    blockNo >= layout.journalStart &&
    blockNo < layout.journalStart + layout.journalBlocks
  )
    return "journal";
  if (
    blockNo >= layout.inodeBitmapStart &&
    blockNo < layout.inodeBitmapStart + layout.inodeBitmapBlocks
  )
    return "inode-bitmap";
  if (
    blockNo >= layout.blockBitmapStart &&
    blockNo < layout.blockBitmapStart + layout.blockBitmapBlocks
  )
    return "block-bitmap";
  if (
    blockNo >= layout.inodeTableStart &&
    blockNo < layout.inodeTableStart + layout.inodeTableBlocks
  )
    return "inode-table";
  return null;
}

/** Bir inode'un disk üzerinde hangi blokta durduğunu hesaplar. */
export function inodeBlockOf(layout: DiskLayout, ino: number): number {
  const perBlock = Math.floor(layout.blockSize / INODE_SIZE);
  return layout.inodeTableStart + Math.floor(ino / perBlock);
}

/** İnsan okunur bölge adı. */
export const ROLE_LABEL: Record<BlockRole, string> = {
  superblock: "Superblock",
  "journal-super": "Journal superblock",
  journal: "Journal",
  "inode-bitmap": "Inode bitmap",
  "block-bitmap": "Blok bitmap",
  "inode-table": "Inode tablosu",
  "data-file": "Dosya verisi",
  "data-dir": "Dizin verisi",
  "data-symlink": "Sembolik bağ",
  indirect: "Dolaylı blok",
  free: "Boş",
};
