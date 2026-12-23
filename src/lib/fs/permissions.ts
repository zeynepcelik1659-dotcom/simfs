/**
 * SimFS — UNIX izin modeli.
 *
 * Erişim kararı sırası (gerçek çekirdekteki gibi):
 *   1. uid == 0 (root) ise her şeye izin verilir (yürütme hariç bazı durumlar)
 *   2. inode.uid == süreç uid'i ise SAHİP bitleri kullanılır
 *   3. inode.gid süreç gruplarındaysa GRUP bitleri kullanılır
 *   4. aksi halde DİĞER bitleri kullanılır
 *
 * Önemli: eşleşen sınıfın bitleri yetmiyorsa alt sınıflara BAKILMAZ.
 * Yani dosyanın sahibiyseniz ve sahip bitlerinde `r` yoksa, grup `r` verse
 * bile okuyamazsınız. Bu, öğrencilerin en sık şaşırdığı davranıştır ve
 * simülatörde bilinçli olarak doğru uygulanmıştır.
 */

import { Inode, ProcessContext } from "./types";
import { S_ISVTX } from "./inode";

export type PermBit = "r" | "w" | "x";
export type PermClass = "owner" | "group" | "other" | "root";

export interface PermDecision {
  allowed: boolean;
  klass: PermClass;
  /** hangi bit istendi */
  want: PermBit;
  /** karar gerekçesi (Türkçe, adım günlüğünde gösterilir) */
  reason: string;
}

const BIT_VALUE: Record<PermBit, number> = { r: 4, w: 2, x: 1 };
const BIT_NAME: Record<PermBit, string> = {
  r: "okuma (r)",
  w: "yazma (w)",
  x: "çalıştırma/geçiş (x)",
};

export function effectiveUid(ctx: ProcessContext): number {
  return ctx.elevated ? 0 : ctx.uid;
}

export function classify(inode: Inode, ctx: ProcessContext): PermClass {
  if (effectiveUid(ctx) === 0) return "root";
  if (inode.uid === ctx.uid) return "owner";
  if (inode.gid === ctx.gid || ctx.groups.includes(inode.gid)) return "group";
  return "other";
}

/** İzin kontrolü — kararın gerekçesiyle birlikte döner. */
export function checkAccess(
  inode: Inode,
  want: PermBit,
  ctx: ProcessContext,
): PermDecision {
  const klass = classify(inode, ctx);

  if (klass === "root") {
    return {
      allowed: true,
      klass,
      want,
      reason: `root (uid 0) tüm izin kontrollerini atlar${
        ctx.elevated ? " — sudo ile yükseltilmiş oturum" : ""
      }`,
    };
  }

  const shift = klass === "owner" ? 6 : klass === "group" ? 3 : 0;
  const bits = (inode.mode >> shift) & 0o7;
  const allowed = (bits & BIT_VALUE[want]) !== 0;

  const klassTr =
    klass === "owner" ? "SAHİP" : klass === "group" ? "GRUP" : "DİĞER";
  const rwx = `${bits & 4 ? "r" : "-"}${bits & 2 ? "w" : "-"}${bits & 1 ? "x" : "-"}`;

  const why =
    klass === "owner"
      ? `inode.uid(${inode.uid}) = süreç uid(${ctx.uid})`
      : klass === "group"
        ? `inode.gid(${inode.gid}) süreç gruplarında`
        : `ne sahip ne grup eşleşti`;

  return {
    allowed,
    klass,
    want,
    reason: `${klassTr} sınıfı seçildi (${why}); bitler = ${rwx}; istenen ${BIT_NAME[want]} → ${
      allowed ? "izin var ✓" : "izin YOK ✗"
    }`,
  };
}

/**
 * Sticky bit kontrolü: sticky işaretli bir dizinde (örn. /tmp) bir girdiyi
 * yalnızca girdinin sahibi, dizinin sahibi veya root silebilir/yeniden adlandırabilir.
 */
export function stickyAllows(
  dir: Inode,
  target: Inode,
  ctx: ProcessContext,
): { allowed: boolean; reason: string } {
  if ((dir.mode & S_ISVTX) === 0) {
    return { allowed: true, reason: "dizinde sticky bit yok, ek kontrol gerekmez" };
  }
  if (effectiveUid(ctx) === 0) {
    return { allowed: true, reason: "sticky bit var ama root muaftır" };
  }
  if (target.uid === ctx.uid) {
    return { allowed: true, reason: "sticky bit var; hedefin sahibi sizsiniz ✓" };
  }
  if (dir.uid === ctx.uid) {
    return { allowed: true, reason: "sticky bit var; dizinin sahibi sizsiniz ✓" };
  }
  return {
    allowed: false,
    reason: `sticky bit (t) aktif: hedefin sahibi uid=${target.uid}, siz uid=${ctx.uid} — silemezsiniz ✗`,
  };
}

/**
 * chown/chmod gibi işlemler için sahiplik kontrolü.
 * chmod'u yalnızca dosyanın sahibi veya root yapabilir.
 * chown (sahip değiştirme) yalnızca root'a açıktır.
 */
export function isOwnerOrRoot(inode: Inode, ctx: ProcessContext): boolean {
  return effectiveUid(ctx) === 0 || inode.uid === ctx.uid;
}

/** umask uygulaması: istenen modun maskede işaretli bitleri kaldırılır. */
export function applyUmask(requested: number, umask: number): number {
  return requested & ~umask & 0o7777;
}

export function umaskToString(umask: number): string {
  return (umask & 0o777).toString(8).padStart(3, "0");
}
