/**
 * SimFS — Inode yardımcıları.
 *
 * Inode, bir dosyanın "kimlik kartıdır": adını DEĞİL, sahibini, izinlerini,
 * boyutunu, zaman damgalarını ve verisinin hangi bloklarda durduğunu tutar.
 * İsim ise dizin girdisinde saklanır — bu ayrım hard link'i mümkün kılar.
 */

import {
  AllocPolicy,
  DIRECT_POINTERS,
  FileType,
  Inode,
  INODE_SIZE,
} from "./types";

export function makeInode(
  ino: number,
  type: FileType,
  mode: number,
  uid: number,
  gid: number,
  policy: AllocPolicy,
  now: number,
): Inode {
  return {
    ino,
    type,
    mode: mode & 0o7777,
    uid,
    gid,
    size: 0,
    nlink: 0,
    atime: now,
    mtime: now,
    ctime: now,
    crtime: now,
    direct: new Array(DIRECT_POINTERS).fill(-1),
    singleIndirect: null,
    doubleIndirect: null,
    contigStart: null,
    contigLen: 0,
    linkedHead: null,
    policy,
    blocks: 0,
  };
}

export function cloneInode(i: Inode): Inode {
  return { ...i, direct: [...i.direct] };
}

/* ------------------------------------------------------------------ */
/* Mod (izin) yardımcıları                                             */
/* ------------------------------------------------------------------ */

export const S_ISUID = 0o4000;
export const S_ISGID = 0o2000;
export const S_ISVTX = 0o1000; // sticky bit

/** 0o755 → "rwxr-xr-x" (setuid/setgid/sticky bitleri de yansıtılır) */
export function modeToRwx(mode: number, type: FileType = "file"): string {
  const bits = ["r", "w", "x"];
  let out = type === "dir" ? "d" : type === "symlink" ? "l" : "-";
  for (let cls = 0; cls < 3; cls++) {
    const shift = 6 - cls * 3;
    for (let b = 0; b < 3; b++) {
      const on = (mode >> (shift + (2 - b))) & 1;
      out += on ? bits[b] : "-";
    }
  }
  // özel bitler
  const chars = out.split("");
  if (mode & S_ISUID) chars[3] = chars[3] === "x" ? "s" : "S";
  if (mode & S_ISGID) chars[6] = chars[6] === "x" ? "s" : "S";
  if (mode & S_ISVTX) chars[9] = chars[9] === "x" ? "t" : "T";
  return chars.join("");
}

export function modeToOctal(mode: number): string {
  return (mode & 0o7777).toString(8).padStart(4, "0");
}

/**
 * Sembolik mod ifadesini uygular: `u+x`, `go-w`, `a=rw`, `+t`, `u+s` …
 * Birden çok ifade virgülle ayrılabilir: `u+rwx,go-w`
 */
export function applySymbolicMode(current: number, expr: string): number {
  let mode = current;
  for (const clause of expr.split(",")) {
    const m = /^([ugoa]*)([+\-=])([rwxsSt]*)$/.exec(clause.trim());
    if (!m) throw new Error(`Geçersiz sembolik mod: ${clause}`);
    const who = m[1] === "" || m[1].includes("a") ? "ugo" : m[1];
    const op = m[2];
    const perms = m[3];

    let mask = 0;
    let special = 0;
    for (const p of perms) {
      if (p === "r") mask |= 4;
      else if (p === "w") mask |= 2;
      else if (p === "x") mask |= 1;
      else if (p === "s") {
        if (who.includes("u")) special |= S_ISUID;
        if (who.includes("g")) special |= S_ISGID;
      } else if (p === "t") special |= S_ISVTX;
    }

    for (const w of new Set(who)) {
      const shift = w === "u" ? 6 : w === "g" ? 3 : 0;
      if (w !== "u" && w !== "g" && w !== "o") continue;
      const field = mask << shift;
      if (op === "+") mode |= field;
      else if (op === "-") mode &= ~field;
      else mode = (mode & ~(0o7 << shift)) | field;
    }
    if (op === "+") mode |= special;
    else if (op === "-") mode &= ~special;
    else if (special) mode |= special;
  }
  return mode & 0o7777;
}

/** "755" veya "0755" → 493 */
export function parseOctalMode(s: string): number {
  if (!/^[0-7]{1,4}$/.test(s)) throw new Error(`Geçersiz oktal mod: ${s}`);
  return parseInt(s, 8) & 0o7777;
}

/* ------------------------------------------------------------------ */
/* Inode → ham baytlar (hex görüntüleyici için)                        */
/* ------------------------------------------------------------------ */

/**
 * Inode'u disk üzerindeki 256 baytlık gösterimine dönüştürür.
 * Çekirdeğin gerçeği JS nesnesidir; bu fonksiyon o nesnenin
 * bire bir ikili karşılığını üretir (hex dökümü ve fsck için).
 */
export function serializeInode(i: Inode | null): Uint8Array {
  const buf = new Uint8Array(INODE_SIZE);
  if (!i) return buf;
  const dv = new DataView(buf.buffer);
  dv.setUint16(0, i.type === "dir" ? 0x4000 : i.type === "symlink" ? 0xa000 : 0x8000, true);
  dv.setUint16(2, i.mode, true);
  dv.setUint32(4, i.uid, true);
  dv.setUint32(8, i.gid, true);
  dv.setUint32(12, i.size, true);
  dv.setUint32(16, i.nlink, true);
  dv.setUint32(20, Math.floor(i.atime / 1000), true);
  dv.setUint32(24, Math.floor(i.mtime / 1000), true);
  dv.setUint32(28, Math.floor(i.ctime / 1000), true);
  dv.setUint32(32, Math.floor(i.crtime / 1000), true);
  dv.setUint32(36, i.blocks, true);
  for (let k = 0; k < DIRECT_POINTERS; k++) {
    dv.setInt32(40 + k * 4, i.direct[k] ?? -1, true);
  }
  dv.setInt32(88, i.singleIndirect ?? -1, true);
  dv.setInt32(92, i.doubleIndirect ?? -1, true);
  dv.setInt32(96, i.contigStart ?? -1, true);
  dv.setInt32(100, i.contigLen, true);
  dv.setInt32(104, i.linkedHead ?? -1, true);
  buf[108] = i.policy === "indexed" ? 0 : i.policy === "contiguous" ? 1 : 2;
  return buf;
}

export const POLICY_LABEL: Record<AllocPolicy, string> = {
  indexed: "İndeksli (ext2 modeli)",
  contiguous: "Bitişik",
  linked: "Bağlı (zincirli)",
};
