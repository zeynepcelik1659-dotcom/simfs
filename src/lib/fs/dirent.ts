/**
 * SimFS — Dizin girdilerinin ikili (binary) biçimi.
 *
 * Dizinler de birer dosyadır: içerikleri veri bloklarında saklanır.
 * Her girdi şu biçimdedir:
 *
 *   u32  ino        (0 = kayıt sonu işareti)
 *   u8   type       (0 = file, 1 = dir, 2 = symlink)
 *   u8   nameLen
 *   u8[] name       (UTF-8)
 *
 * Bu sayede blok haritasındaki bir dizin bloğuna tıklandığında
 * gerçek baytlar hex olarak görüntülenebilir.
 */

import { DirEntry, FileType, NAME_MAX } from "./types";

const TYPE_TO_BYTE: Record<FileType, number> = {
  file: 0,
  dir: 1,
  symlink: 2,
};
const BYTE_TO_TYPE: FileType[] = ["file", "dir", "symlink"];

const enc = new TextEncoder();
const dec = new TextDecoder();

export function encodeDirEntries(entries: DirEntry[]): Uint8Array {
  const parts: Uint8Array[] = [];
  let total = 0;

  for (const e of entries) {
    const nameBytes = enc.encode(e.name);
    if (nameBytes.length > NAME_MAX) {
      throw new Error(`Dosya adı çok uzun: ${e.name}`);
    }
    const rec = new Uint8Array(6 + nameBytes.length);
    const dv = new DataView(rec.buffer);
    dv.setUint32(0, e.ino, true);
    rec[4] = TYPE_TO_BYTE[e.type];
    rec[5] = nameBytes.length;
    rec.set(nameBytes, 6);
    parts.push(rec);
    total += rec.length;
  }

  // kayıt sonu işareti: ino = 0
  const out = new Uint8Array(total + 6);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

export function decodeDirEntries(data: Uint8Array): DirEntry[] {
  const entries: DirEntry[] = [];
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let off = 0;

  while (off + 6 <= data.length) {
    const ino = dv.getUint32(off, true);
    if (ino === 0) break;
    const type = BYTE_TO_TYPE[data[off + 4]] ?? "file";
    const nameLen = data[off + 5];
    if (off + 6 + nameLen > data.length) break;
    const name = dec.decode(data.subarray(off + 6, off + 6 + nameLen));
    entries.push({ ino, type, name });
    off += 6 + nameLen;
  }

  return entries;
}

/** Bir dizinin `.` ve `..` dışındaki girdilerini sayar. */
export function realEntryCount(entries: DirEntry[]): number {
  return entries.filter((e) => e.name !== "." && e.name !== "..").length;
}
