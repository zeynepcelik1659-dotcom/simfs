/**
 * SimFS — POSIX benzeri hata modeli.
 *
 * Simülatörün "gerçek" hissettirmesinin en önemli parçalarından biri hatalardır.
 * Her hata gerçek bir errno adı, Türkçe açıklama ve "hangi kontrolde takıldığı"
 * bilgisini taşır.
 */

export type Errno =
  | "ENOENT"
  | "EACCES"
  | "EEXIST"
  | "ENOTDIR"
  | "EISDIR"
  | "ENOTEMPTY"
  | "ENOSPC"
  | "EDQUOT"
  | "EMLINK"
  | "ELOOP"
  | "ENAMETOOLONG"
  | "EPERM"
  | "EINVAL"
  | "EXDEV"
  | "EFBIG"
  | "EBUSY"
  | "EROFS"
  | "ENFILE";

const ERRNO_TR: Record<Errno, string> = {
  ENOENT: "Böyle bir dosya veya dizin yok",
  EACCES: "Erişim reddedildi (izin yetersiz)",
  EEXIST: "Dosya veya dizin zaten mevcut",
  ENOTDIR: "Yol bileşeni bir dizin değil",
  EISDIR: "Hedef bir dizin",
  ENOTEMPTY: "Dizin boş değil",
  ENOSPC: "Diskte yer kalmadı",
  EDQUOT: "Disk kotası aşıldı",
  EMLINK: "Çok fazla bağlantı (nlink sınırı)",
  ELOOP: "Sembolik bağ döngüsü (çok fazla yönlendirme)",
  ENAMETOOLONG: "Dosya adı çok uzun",
  EPERM: "İşlem izni yok (yalnızca sahip veya root yapabilir)",
  EINVAL: "Geçersiz argüman",
  EXDEV: "Aygıtlar arası bağlantı kurulamaz",
  EFBIG: "Dosya çok büyük",
  EBUSY: "Kaynak meşgul",
  EROFS: "Dosya sistemi salt okunur",
  ENFILE: "Inode tablosu dolu",
};

export class FsError extends Error {
  readonly code: Errno;
  readonly detail?: string;

  constructor(code: Errno, detail?: string) {
    super(`${code}: ${ERRNO_TR[code]}`);
    this.name = "FsError";
    this.code = code;
    this.detail = detail;
  }

  get turkish(): string {
    return ERRNO_TR[this.code];
  }
}

/** Çökme simülasyonu — normal hatadan ayrı ele alınır. */
export class CrashError extends Error {
  readonly phase: string;
  constructor(phase: string) {
    super(`Simüle edilmiş elektrik kesintisi (${phase})`);
    this.name = "CrashError";
    this.phase = phase;
  }
}

export function errnoText(code: Errno): string {
  return ERRNO_TR[code];
}

export function isFsError(e: unknown): e is FsError {
  return e instanceof FsError;
}

export function isCrash(e: unknown): e is CrashError {
  return e instanceof CrashError;
}
