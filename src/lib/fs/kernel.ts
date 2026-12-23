/**
 * SimFS — Çekirdek sürücüsü (kernel driver).
 *
 * Dosya sistemi işlemleri generator'dır. Bu dosya onları iki farklı şekilde
 * çalıştırır:
 *   • `run()`      → işlemi baştan sona uygular, tüm adımları toplar
 *   • `Stepper`    → her `next()` çağrısında YALNIZCA bir çekirdek adımı uygular
 *
 * Arayüzdeki ⏭ düğmesi ikinci yolu kullanır; yani ekrandaki animasyon
 * çekirdeğin gerçek ilerlemesidir, önceden hesaplanmış bir kayıt değildir.
 */

import { CrashError, FsError } from "./errors";
import { SimFileSystem } from "./filesystem";
import { Op, OpResult, SimStep, StepDraft } from "./types";

export interface RunMeta {
  label: string;
  actor: string;
}

function toResult(
  meta: RunMeta,
  steps: SimStep[],
  error?: OpResult["error"],
  value?: unknown,
  crashed = false,
): OpResult {
  return {
    ok: !error,
    steps,
    error,
    value,
    label: meta.label,
    actor: meta.actor,
    at: Date.now(),
    us: steps.reduce((a, s) => a + s.us, 0),
    crashed,
  };
}

function describeError(e: unknown): OpResult["error"] {
  if (e instanceof FsError) {
    return { code: e.code, message: e.turkish, detail: e.detail };
  }
  if (e instanceof CrashError) {
    return { code: "CRASH", message: e.message, detail: e.phase };
  }
  return {
    code: "EINTERNAL",
    message: e instanceof Error ? e.message : String(e),
  };
}

/** Bir işlemi adım adım ilerletebilen sarmalayıcı. */
export class Stepper {
  private gen: Op<unknown>;
  private meta: RunMeta;
  steps: SimStep[] = [];
  finished = false;
  result: OpResult | null = null;

  constructor(meta: RunMeta, gen: Op<unknown>) {
    this.meta = meta;
    this.gen = gen;
  }

  /** Tek bir çekirdek adımını uygular. Döndürülen adım henüz uygulanmıştır. */
  next(): SimStep | null {
    if (this.finished) return null;
    try {
      const r = this.gen.next();
      if (r.done) {
        this.finished = true;
        this.result = toResult(this.meta, this.steps, undefined, r.value);
        return null;
      }
      const draft = r.value as StepDraft;
      const step: SimStep = { ...draft, n: this.steps.length + 1 };
      this.steps.push(step);
      return step;
    } catch (e) {
      this.finished = true;
      const err = describeError(e);
      const step: SimStep = {
        n: this.steps.length + 1,
        kind: e instanceof CrashError ? "crash" : "error",
        title:
          e instanceof CrashError
            ? `⚡ ELEKTRİK KESİNTİSİ — ${e.phase}`
            : `${err?.code}: ${err?.message}`,
        detail: err?.detail,
        us: 0,
      };
      this.steps.push(step);
      this.result = toResult(this.meta, this.steps, err, undefined, e instanceof CrashError);
      return step;
    }
  }

  /** Kalan tüm adımları uygular. */
  runToEnd(): OpResult {
    while (!this.finished) this.next();
    return this.result!;
  }
}

export class Kernel {
  fs: SimFileSystem;
  /** tüm işlemlerin kalıcı günlüğü (denetim/audit) */
  history: OpResult[] = [];
  private maxHistory = 400;

  constructor(fs: SimFileSystem) {
    this.fs = fs;
  }

  /** İşlemi tek seferde çalıştırır. */
  run(meta: RunMeta, gen: Op<unknown>): OpResult {
    const s = new Stepper(meta, gen);
    const res = s.runToEnd();
    this.record(res);
    return res;
  }

  /** Adım adım ilerletmek için bir stepper üretir (günlüğe bitince yazılır). */
  stepper(meta: RunMeta, gen: Op<unknown>): Stepper {
    return new Stepper(meta, gen);
  }

  record(res: OpResult): void {
    this.history.push(res);
    if (this.history.length > this.maxHistory) {
      this.history.splice(0, this.history.length - this.maxHistory);
    }
  }

  /**
   * Disk "mount" edilir. Superblock kirliyse kurtarma çalıştırılır:
   * journaling açıksa journal replay, değilse fsck önerilir.
   */
  *mount(): Op<{ recovered: boolean; message: string }> {
    const sb = this.fs.img.super;
    sb.mountCount++;
    sb.lastMount = Date.now();

    yield {
      kind: "info",
      title: `Disk bağlanıyor (mount #${sb.mountCount}) — ${sb.label}`,
      detail: `${sb.layout.totalBlocks} blok × ${sb.layout.blockSize} B · strateji: ${sb.policy} · journaling: ${sb.journaling ? "açık" : "kapalı"}`,
      blocks: [0],
      us: 60,
    };

    if (sb.clean) {
      yield {
        kind: "done",
        title: "Superblock temiz — kurtarmaya gerek yok",
        detail: "Dosya sistemi düzgün ayrılmış (clean unmount).",
        us: 30,
      };
      return { recovered: false, message: "Temiz bağlandı" };
    }

    yield {
      kind: "warn",
      title: "⚠ Superblock KİRLİ — düzgün ayrılmamış",
      detail:
        "Son oturumda bir çökme yaşandı. Journal varsa geri sarılacak, yoksa fsck gerekiyor.",
      blocks: [0],
      us: 40,
    };

    if (sb.journaling && this.fs.img.journal.openTx !== null) {
      const undone = yield* this.fs.journalRollback();
      return {
        recovered: true,
        message: `Journal replay: ${undone} değişiklik geri alındı, disk tutarlı.`,
      };
    }

    yield {
      kind: "warn",
      title: "Journal yok veya boş — otomatik kurtarma yapılamıyor",
      detail:
        "Journaling kapalıyken çökme yaşandığında dosya sistemi yarım kalmış olabilir. " +
        "Sağ paneldeki 🔧 fsck düğmesiyle tutarlılık denetimi çalıştırın.",
      us: 40,
    };
    return {
      recovered: false,
      message: "Kirli bağlandı — fsck önerilir",
    };
  }

  /** Diski düzgün ayır (temiz bit). */
  unmount(): void {
    this.fs.img.super.clean = true;
  }
}
