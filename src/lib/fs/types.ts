/**
 * SimFS — Çekirdek tip tanımları
 *
 * Bu dosya (ve `src/lib/fs` altındaki tüm dosyalar) React'ten tamamen bağımsızdır.
 * Amaç: dosya sistemi çekirdeğinin arayüzden ayrı, test edilebilir ve
 * "gerçekten çalışan" bir birim olmasıdır.
 */

/** Dosya türü — inode içindeki `type` alanına karşılık gelir. */
export type FileType = "file" | "dir" | "symlink";

/** Disk blok tahsis stratejisi. */
export type AllocPolicy = "indexed" | "contiguous" | "linked";

/** Bir bloğun disk üzerindeki rolü (blok haritasını renklendirmek için). */
export type BlockRole =
  | "superblock"
  | "journal-super"
  | "journal"
  | "inode-bitmap"
  | "block-bitmap"
  | "inode-table"
  | "data-file"
  | "data-dir"
  | "data-symlink"
  | "indirect"
  | "free";

/* ------------------------------------------------------------------ */
/* Inode                                                               */
/* ------------------------------------------------------------------ */

/** Inode boyutu (bayt). Gerçek ext2'de 128/256 bayttır. */
export const INODE_SIZE = 256;

/** Inode'daki doğrudan blok işaretçisi sayısı. */
export const DIRECT_POINTERS = 12;

/** Bir dosya adının en fazla uzunluğu (bayt). */
export const NAME_MAX = 60;

/** Bir sembolik bağın en fazla takip sayısı (ELOOP eşiği). */
export const SYMLINK_MAX_HOPS = 8;

export interface Inode {
  /** inode numarası (0 kullanılmaz; kök dizin 1'dir) */
  ino: number;
  type: FileType;
  /**
   * 12 bitlik mod: setuid(0o4000) | setgid(0o2000) | sticky(0o1000) | rwxrwxrwx
   * Örn. 0o755 = rwxr-xr-x
   */
  mode: number;
  /** sahip kullanıcı kimliği */
  uid: number;
  /** sahip grup kimliği */
  gid: number;
  /** bayt cinsinden mantıksal boyut */
  size: number;
  /** hard link sayısı — 0 olduğunda inode gerçekten serbest bırakılır */
  nlink: number;
  /** son erişim / son değişiklik / inode değişikliği / oluşturma zamanı */
  atime: number;
  mtime: number;
  ctime: number;
  crtime: number;
  /** doğrudan blok işaretçileri (indexed strateji) */
  direct: number[];
  /** tek dolaylı blok (128 işaretçi tutar) */
  singleIndirect: number | null;
  /** çift dolaylı blok (128 × 128 işaretçi) */
  doubleIndirect: number | null;
  /** bitişik tahsis için başlangıç bloğu ve uzunluğu */
  contigStart: number | null;
  contigLen: number;
  /** bağlı tahsis için zincirin ilk bloğu */
  linkedHead: number | null;
  /** bu inode hangi strateji ile tahsis edildi */
  policy: AllocPolicy;
  /** kaç veri bloğu kullanıyor (dolaylı bloklar dahil) */
  blocks: number;
}

/* ------------------------------------------------------------------ */
/* Dizin girdisi                                                       */
/* ------------------------------------------------------------------ */

export interface DirEntry {
  name: string;
  ino: number;
  type: FileType;
}

/* ------------------------------------------------------------------ */
/* Superblock ve disk yerleşimi                                        */
/* ------------------------------------------------------------------ */

export const SIMFS_MAGIC = 0x5f53_4653; // "_SFS"

export interface DiskLayout {
  blockSize: number;
  totalBlocks: number;
  inodeCount: number;

  superBlockStart: number; // her zaman 0
  journalSuperStart: number;
  journalStart: number;
  journalBlocks: number;
  inodeBitmapStart: number;
  inodeBitmapBlocks: number;
  blockBitmapStart: number;
  blockBitmapBlocks: number;
  inodeTableStart: number;
  inodeTableBlocks: number;
  dataStart: number;
  dataBlocks: number;
}

export interface SuperBlock {
  magic: number;
  label: string;
  layout: DiskLayout;
  freeBlocks: number;
  freeInodes: number;
  /** false ise disk düzgün ayrılmamış (kirli) — mount'ta kurtarma gerekir */
  clean: boolean;
  mountCount: number;
  lastMount: number;
  createdAt: number;
  /** aktif tahsis stratejisi (yeni dosyalar için varsayılan) */
  policy: AllocPolicy;
  /** journaling açık mı */
  journaling: boolean;
}

/* ------------------------------------------------------------------ */
/* Journal                                                             */
/* ------------------------------------------------------------------ */

export type JournalRecordKind =
  | "TX_BEGIN"
  | "BLOCK_IMAGE"
  | "INODE_IMAGE"
  | "SUPER_IMAGE"
  | "TX_COMMIT"
  | "CHECKPOINT";

export interface JournalRecord {
  seq: number;
  tx: number;
  kind: JournalRecordKind;
  /** insan tarafından okunabilir açıklama */
  desc: string;
  /** geri alma için "önceki görüntü" */
  blockNo?: number;
  before?: number[] | null;
  ino?: number;
  inodeBefore?: Inode | null;
  superBefore?: Pick<SuperBlock, "freeBlocks" | "freeInodes" | "clean"> | null;
  at: number;
}

export interface JournalState {
  records: JournalRecord[];
  nextTx: number;
  nextSeq: number;
  /** açık (commit edilmemiş) işlem numarası */
  openTx: number | null;
  /** commit edilmiş ama diske uygulanmamış işlemler */
  committed: number[];
}

/* ------------------------------------------------------------------ */
/* Disk imajı                                                          */
/* ------------------------------------------------------------------ */

export interface DiskImage {
  super: SuperBlock;
  /** ham blok verisi — her blok `blockSize` uzunluğunda */
  blocks: Uint8Array[];
  /** inode tablosu; index = ino (0. eleman kullanılmaz) */
  inodes: (Inode | null)[];
  /** inode bitmap — bit başına bir inode */
  inodeBitmap: Uint8Array;
  /** blok bitmap — bit başına bir blok */
  blockBitmap: Uint8Array;
  /** bloğun rolü (görselleştirme ve fsck için) */
  blockOwner: Int32Array; // hangi inode'a ait, -1 = yok
  journal: JournalState;
}

/* ------------------------------------------------------------------ */
/* Kullanıcı / grup                                                    */
/* ------------------------------------------------------------------ */

export interface Group {
  gid: number;
  name: string;
  members: number[]; // uid listesi
}

export interface UserAccount {
  uid: number;
  name: string;
  email: string;
  /** PBKDF2-SHA256 türetilmiş anahtar (base64) */
  passwordHash: string;
  /** rastgele tuz (base64) */
  salt: string;
  iterations: number;
  gid: number;
  /** ek grup üyelikleri */
  groups: number[];
  home: string;
  shell: string;
  umask: number;
  /** blok cinsinden disk kotası; 0 = sınırsız */
  quotaBlocks: number;
  createdAt: number;
  lastLogin: number | null;
  failedAttempts: number;
  lockedUntil: number | null;
  disabled: boolean;
}

/** Bir işlemi yürüten "süreç" bağlamı — çekirdek izin kararlarını buna göre verir. */
export interface ProcessContext {
  uid: number;
  gid: number;
  groups: number[];
  umask: number;
  cwd: string;
  /** sudo ile geçici yükseltme aktif mi */
  elevated: boolean;
  quotaBlocks: number;
}

/* ------------------------------------------------------------------ */
/* Simülasyon adımları                                                 */
/* ------------------------------------------------------------------ */

export type StepKind =
  | "resolve"
  | "perm-ok"
  | "perm-deny"
  | "lookup"
  | "alloc-inode"
  | "free-inode"
  | "alloc-block"
  | "free-block"
  | "write-block"
  | "read-block"
  | "inode-update"
  | "dirent"
  | "journal"
  | "superblock"
  | "quota"
  | "info"
  | "warn"
  | "error"
  | "crash"
  | "done";

export interface SimStep {
  /** adım sırası (1'den başlar) */
  n: number;
  kind: StepKind;
  title: string;
  detail?: string;
  /** blok haritasında vurgulanacak bloklar */
  blocks?: number[];
  /** inode tablosunda vurgulanacak satırlar */
  inodes?: number[];
  /** simüle edilen süre (mikrosaniye) */
  us: number;
}

export interface FsErrorInfo {
  code: string;
  message: string;
  detail?: string;
}

export interface OpResult<T = unknown> {
  ok: boolean;
  steps: SimStep[];
  error?: FsErrorInfo;
  value?: T;
  /** işlemin insan tarafından okunabilir başlığı, örn. `mkdir /home/zeynep` */
  label: string;
  /** işlemi çalıştıran kullanıcı adı */
  actor: string;
  at: number;
  /** toplam simüle edilmiş süre (mikrosaniye) */
  us: number;
  crashed?: boolean;
}

/** Adım taslağı — sıra numarasını sürücü (Kernel) atar. */
export type StepDraft = Omit<SimStep, "n">;

/**
 * Çekirdek işlemleri birer generator'dır: her `yield` bir simülasyon adımıdır.
 * Böylece aynı kod hem "anında çalıştır" hem de "adım adım ilerlet" modunda
 * kullanılabilir — arayüzdeki oynatıcı gerçek çekirdeği tek tek adımlatır.
 */
export type Op<T = unknown> = Generator<StepDraft, T, void>;

/* ------------------------------------------------------------------ */
/* Çökme (crash) simülasyonu                                           */
/* ------------------------------------------------------------------ */

export type CrashPhase =
  | "after-inode-alloc"
  | "after-block-alloc"
  | "before-commit"
  | "after-commit";

export interface CrashArm {
  phase: CrashPhase;
  /** tek seferlik mi */
  once: boolean;
}
