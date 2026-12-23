/**
 * SimFS çekirdek testleri.
 *
 * Bu testler simülatörün "gerçekten çalıştığının" kanıtıdır: dosya sistemi
 * davranışları (nlink, izin bitleri, blok tahsisi, journal geri alma, fsck)
 * arayüzden bağımsız olarak doğrulanır.
 */

import { describe, expect, it } from "vitest";

import { SimFileSystem, ROOT_INO } from "./filesystem";
import { Stepper } from "./kernel";
import { defrag, fsck } from "./fsck";
import { FsError } from "./errors";
import { modeToRwx, applySymbolicMode, S_ISVTX } from "./inode";
import { getBit } from "./bitmap";
import type { Op, ProcessContext } from "./types";
import { DIRECT_POINTERS } from "./types";

/* ---------------------------------------------------------------- */
/* Yardımcılar                                                       */
/* ---------------------------------------------------------------- */

function run<T>(gen: Op<T>): T {
  let r = gen.next();
  while (!r.done) r = gen.next();
  return r.value as T;
}

function expectFail(fn: () => unknown, code: string) {
  try {
    fn();
    throw new Error(`Beklenen hata alınmadı: ${code}`);
  } catch (e) {
    expect(e).toBeInstanceOf(FsError);
    expect((e as FsError).code).toBe(code);
  }
}

const root: ProcessContext = {
  uid: 0,
  gid: 0,
  groups: [0],
  umask: 0o022,
  cwd: "/",
  elevated: false,
  quotaBlocks: 0,
};

function userCtx(over: Partial<ProcessContext> = {}): ProcessContext {
  return {
    uid: 1000,
    gid: 1000,
    groups: [1000, 100],
    umask: 0o022,
    cwd: "/",
    elevated: false,
    quotaBlocks: 0,
    ...over,
  };
}

function mkfs(cfg = {}) {
  return run(SimFileSystem.mkfs(cfg));
}

/**
 * Kök dizin 0755 ve root'a aittir; normal kullanıcı oraya yazamaz (doğru davranış).
 * Kullanıcı testleri için herkese açık bir çalışma dizini hazırlar.
 */
function mkfsWithWorkdir(cfg = {}) {
  const fs = mkfs(cfg);
  run(fs.mkdir("/w", root));
  run(fs.chmod("/w", 0o777, root));
  return fs;
}

/* ---------------------------------------------------------------- */

describe("mkfs ve disk yerleşimi", () => {
  it("kök dizini inode 1 olarak oluşturur, nlink=2", () => {
    const fs = mkfs();
    const rootInode = fs.inodeAt(ROOT_INO);
    expect(rootInode.type).toBe("dir");
    expect(rootInode.nlink).toBe(2);
    expect(modeToRwx(rootInode.mode, "dir")).toBe("drwxr-xr-x");
  });

  it("kökte . ve .. girdileri kendine işaret eder", () => {
    const fs = mkfs();
    const entries = fs.readDirEntries(fs.inodeAt(ROOT_INO));
    expect(entries.find((e) => e.name === ".")?.ino).toBe(ROOT_INO);
    expect(entries.find((e) => e.name === "..")?.ino).toBe(ROOT_INO);
  });

  it("meta veri blokları bitmap'te dolu işaretlenir", () => {
    const fs = mkfs();
    for (let b = 0; b < fs.layout.dataStart; b++) {
      expect(getBit(fs.img.blockBitmap, b)).toBe(true);
    }
  });

  it("superblock sayaçları statfs ile tutarlıdır", () => {
    const fs = mkfs();
    const s = fs.statfs();
    expect(s.freeDataBlocks).toBe(fs.img.super.freeBlocks);
  });
});

describe("dizin ve dosya oluşturma", () => {
  it("mkdir ebeveynin nlink'ini artırır", () => {
    const fs = mkfs();
    const before = fs.inodeAt(ROOT_INO).nlink;
    run(fs.mkdir("/veri", root));
    expect(fs.inodeAt(ROOT_INO).nlink).toBe(before + 1);
  });

  it("yeni dizinin . ve .. girdileri doğrudur", () => {
    const fs = mkfs();
    const ino = run(fs.mkdir("/veri", root));
    const entries = fs.readDirEntries(fs.inodeAt(ino));
    expect(entries.find((e) => e.name === ".")?.ino).toBe(ino);
    expect(entries.find((e) => e.name === "..")?.ino).toBe(ROOT_INO);
  });

  it("aynı ad ikinci kez oluşturulamaz (EEXIST)", () => {
    const fs = mkfs();
    run(fs.mkdir("/veri", root));
    expectFail(() => run(fs.mkdir("/veri", root)), "EEXIST");
  });

  it("olmayan yol ENOENT verir", () => {
    const fs = mkfs();
    expectFail(() => run(fs.mkdir("/yok/olan", root)), "ENOENT");
  });

  it("umask istenen izinlerden bit siler", () => {
    const fs = mkfsWithWorkdir();
    const ino = run(fs.createFile("/w/a.txt", userCtx({ umask: 0o022 }), 0o666));
    expect(fs.inodeAt(ino).mode).toBe(0o644);

    const ino2 = run(fs.createFile("/w/b.txt", userCtx({ umask: 0o077 }), 0o666));
    expect(fs.inodeAt(ino2).mode).toBe(0o600);
  });

  it("normal kullanıcı root'a ait 0755 dizine yazamaz (EACCES)", () => {
    const fs = mkfs();
    expectFail(() => run(fs.createFile("/olmaz.txt", userCtx())), "EACCES");
  });

  it("boş dosya inode tüketir ama blok tüketmez", () => {
    const fs = mkfs();
    const freeBefore = fs.img.super.freeBlocks;
    const ino = run(fs.createFile("/bos.txt", root));
    expect(fs.inodeAt(ino).blocks).toBe(0);
    expect(fs.img.super.freeBlocks).toBe(freeBefore);
  });
});

describe("veri yazma ve blok tahsisi", () => {
  it("yazılan veri aynen geri okunur", () => {
    const fs = mkfs();
    run(fs.createFile("/n.txt", root));
    const text = "Merhaba SimFS!\nİkinci satır — Türkçe karakterler: ğüşöçı\n";
    run(fs.writeFile("/n.txt", text, root));
    expect(run(fs.readFile("/n.txt", root))).toBe(text);
  });

  it("blok sayısı içerik boyutuna göre hesaplanır", () => {
    const fs = mkfs({ blockSize: 512 });
    run(fs.createFile("/x", root));
    run(fs.writeFile("/x", "a".repeat(1000), root));
    const i = run(fs.stat("/x", root)).inode;
    expect(fs.fileBlocks(i).length).toBe(2);
  });

  it("12 bloğu aşınca tek dolaylı blok devreye girer", () => {
    const fs = mkfs({ blockSize: 512 });
    run(fs.createFile("/buyuk", root));
    // 13 blok gerektirecek boyut
    run(fs.writeFile("/buyuk", "x".repeat(512 * 13), root));
    const i = run(fs.stat("/buyuk", root)).inode;
    expect(fs.fileBlocks(i).length).toBe(13);
    expect(i.singleIndirect).not.toBeNull();
    expect(fs.indirectBlocks(i).length).toBe(1);
    // 12 doğrudan işaretçi tamamen dolu olmalı
    expect(i.direct.filter((b) => b >= 0).length).toBe(DIRECT_POINTERS);
  });

  it("yeniden yazma eski blokları serbest bırakır", () => {
    const fs = mkfs();
    run(fs.createFile("/y", root));
    run(fs.writeFile("/y", "a".repeat(2000), root));
    const freeAfterBig = fs.img.super.freeBlocks;
    run(fs.writeFile("/y", "kısa", root));
    expect(fs.img.super.freeBlocks).toBeGreaterThan(freeAfterBig);
    expect(run(fs.readFile("/y", root))).toBe("kısa");
  });

  it("disk dolunca ENOSPC verir", () => {
    const fs = mkfs({ totalBlocks: 700, blockSize: 256, inodeCount: 64 });
    run(fs.createFile("/dolu", root));
    const cap = fs.statfs().freeDataBlocks * 256;
    expectFail(() => run(fs.writeFile("/dolu", "z".repeat(cap + 5000), root)), "ENOSPC");
  });

  it("kota aşılınca EDQUOT verir", () => {
    const fs = mkfsWithWorkdir();
    const ctx = userCtx({ quotaBlocks: 3 });
    run(fs.createFile("/w/k.txt", ctx));
    expectFail(() => run(fs.writeFile("/w/k.txt", "a".repeat(4000), ctx)), "EDQUOT");
  });
});

describe("tahsis stratejileri", () => {
  it("bitişik tahsis ardışık blok verir", () => {
    const fs = mkfs();
    fs.img.super.policy = "contiguous";
    run(fs.createFile("/c", root));
    run(fs.writeFile("/c", "a".repeat(2000), root));
    const i = run(fs.stat("/c", root)).inode;
    const blocks = fs.fileBlocks(i);
    for (let k = 1; k < blocks.length; k++) {
      expect(blocks[k]).toBe(blocks[k - 1] + 1);
    }
  });

  it("bağlı tahsiste veri yine doğru okunur (blok başına 4 bayt işaretçi)", () => {
    const fs = mkfs({ blockSize: 512 });
    fs.img.super.policy = "linked";
    run(fs.createFile("/l", root));
    const text = "z".repeat(1500);
    run(fs.writeFile("/l", text, root));
    expect(run(fs.readFile("/l", root))).toBe(text);
    const i = run(fs.stat("/l", root)).inode;
    // yararlı yük 508 bayt → 1500/508 = 3 blok
    expect(fs.fileBlocks(i).length).toBe(3);
  });
});

describe("izin modeli", () => {
  it("yazma izni olmayan dizinde dosya oluşturulamaz (EACCES)", () => {
    const fs = mkfs();
    run(fs.mkdir("/kilitli", root));
    run(fs.chmod("/kilitli", 0o555, root));
    expectFail(() => run(fs.createFile("/kilitli/a", userCtx())), "EACCES");
  });

  it("x izni olmayan dizinden geçilemez", () => {
    const fs = mkfs();
    run(fs.mkdir("/gecilmez", root));
    run(fs.createFile("/gecilmez/dosya", root));
    run(fs.chmod("/gecilmez", 0o644, root));
    expectFail(() => run(fs.readFile("/gecilmez/dosya", userCtx())), "EACCES");
  });

  it("r izni olmayan dizin listelenemez ama içinden geçilebilir", () => {
    const fs = mkfs();
    run(fs.mkdir("/gizli", root));
    run(fs.createFile("/gizli/bilinen", root));
    run(fs.chmod("/gizli/bilinen", 0o644, root));
    run(fs.chmod("/gizli", 0o711, root));
    expectFail(() => run(fs.listDir("/gizli", userCtx())), "EACCES");
    expect(run(fs.readFile("/gizli/bilinen", userCtx()))).toBe("");
  });

  it("sahip sınıfı eşleşince grup bitlerine bakılmaz", () => {
    const fs = mkfsWithWorkdir();
    const ctx = userCtx();
    run(fs.createFile("/w/o.txt", ctx));
    // sahip: yok, grup: rw
    run(fs.chmod("/w/o.txt", 0o060, ctx));
    expectFail(() => run(fs.readFile("/w/o.txt", ctx)), "EACCES");
  });

  it("root tüm izin kontrollerini atlar", () => {
    const fs = mkfs();
    run(fs.createFile("/r.txt", root));
    run(fs.chmod("/r.txt", 0o000, root));
    expect(run(fs.readFile("/r.txt", root))).toBe("");
  });

  it("sudo (elevated) root gibi davranır", () => {
    const fs = mkfs();
    run(fs.createFile("/s.txt", root));
    run(fs.chmod("/s.txt", 0o000, root));
    expect(run(fs.readFile("/s.txt", userCtx({ elevated: true })))).toBe("");
  });

  it("chmod yalnızca sahip veya root tarafından yapılabilir (EPERM)", () => {
    const fs = mkfs();
    run(fs.createFile("/p.txt", root));
    expectFail(() => run(fs.chmod("/p.txt", 0o777, userCtx())), "EPERM");
  });

  it("chown yalnızca root'a açıktır (EPERM)", () => {
    const fs = mkfsWithWorkdir();
    const ctx = userCtx();
    run(fs.createFile("/w/c.txt", ctx));
    expectFail(() => run(fs.chown("/w/c.txt", 0, null, ctx)), "EPERM");
  });

  it("sticky bit başkasının dosyasını silmeyi engeller", () => {
    const fs = mkfs();
    run(fs.mkdir("/tmp", root));
    run(fs.chmod("/tmp", 0o777 | S_ISVTX, root));
    // root'a ait dosya
    run(fs.createFile("/tmp/rootun", root));
    expectFail(() => run(fs.unlink("/tmp/rootun", userCtx())), "EACCES");
    // kendi dosyasını silebilir
    const ctx = userCtx();
    run(fs.createFile("/tmp/benim", ctx));
    run(fs.unlink("/tmp/benim", ctx));
  });

  it("setgid dizinde oluşturulan dosya grubu miras alır", () => {
    const fs = mkfs();
    run(fs.mkdir("/proje", root));
    run(fs.chown("/proje", null, 101, root));
    run(fs.chmod("/proje", 0o2777, root));
    const ino = run(fs.createFile("/proje/a", userCtx()));
    expect(fs.inodeAt(ino).gid).toBe(101);
  });

  it("sembolik mod ifadeleri doğru uygulanır", () => {
    expect(applySymbolicMode(0o644, "u+x")).toBe(0o744);
    expect(applySymbolicMode(0o777, "go-w")).toBe(0o755);
    expect(applySymbolicMode(0o000, "a=rw")).toBe(0o666);
    expect(applySymbolicMode(0o755, "+t") & S_ISVTX).toBe(S_ISVTX);
  });
});

describe("bağlantılar ve silme", () => {
  it("hard link nlink'i artırır, yeni inode açmaz", () => {
    const fs = mkfs();
    const ino = run(fs.createFile("/a.txt", root));
    run(fs.writeFile("/a.txt", "veri", root));
    const usedInodes = fs.statfs().usedInodes;

    run(fs.link("/a.txt", "/b.txt", root));
    expect(fs.inodeAt(ino).nlink).toBe(2);
    expect(fs.statfs().usedInodes).toBe(usedInodes);
    expect(run(fs.readFile("/b.txt", root))).toBe("veri");
  });

  it("bir adı silmek veriyi silmez (nlink > 0)", () => {
    const fs = mkfs();
    run(fs.createFile("/a.txt", root));
    run(fs.writeFile("/a.txt", "kalıcı", root));
    run(fs.link("/a.txt", "/b.txt", root));

    run(fs.unlink("/a.txt", root));
    expect(run(fs.readFile("/b.txt", root))).toBe("kalıcı");
  });

  it("son ad silinince inode ve bloklar serbest kalır", () => {
    const fs = mkfs();
    const freeBlocks = fs.img.super.freeBlocks;
    const freeInodes = fs.img.super.freeInodes;

    run(fs.createFile("/tek.txt", root));
    run(fs.writeFile("/tek.txt", "a".repeat(1500), root));
    run(fs.unlink("/tek.txt", root));

    expect(fs.img.super.freeBlocks).toBe(freeBlocks);
    expect(fs.img.super.freeInodes).toBe(freeInodes);
  });

  it("dizinlere hard link kurulamaz (EPERM)", () => {
    const fs = mkfs();
    run(fs.mkdir("/d", root));
    expectFail(() => run(fs.link("/d", "/d2", root)), "EPERM");
  });

  it("dolu dizin rmdir ile silinemez (ENOTEMPTY)", () => {
    const fs = mkfs();
    run(fs.mkdir("/d", root));
    run(fs.createFile("/d/f", root));
    expectFail(() => run(fs.rmdir("/d", root)), "ENOTEMPTY");
  });

  it("rm -r tüm alt ağacı siler", () => {
    const fs = mkfs();
    run(fs.mkdirp("/a/b/c", root));
    run(fs.createFile("/a/b/c/f.txt", root));
    run(fs.writeFile("/a/b/c/f.txt", "veri", root));
    const removed = run(fs.rmRecursive("/a", root));
    expect(removed).toBe(4);
    expectFail(() => run(fs.stat("/a", root)), "ENOENT");
  });
});

describe("sembolik bağlar", () => {
  it("symlink hedefe yönlendirir", () => {
    const fs = mkfs();
    run(fs.mkdir("/hedef", root));
    run(fs.createFile("/hedef/f.txt", root));
    run(fs.writeFile("/hedef/f.txt", "içerik", root));
    run(fs.symlink("/hedef/f.txt", "/kisayol", root));
    expect(run(fs.readFile("/kisayol", root))).toBe("içerik");
  });

  it("döngüsel bağ ELOOP verir", () => {
    const fs = mkfs();
    run(fs.symlink("/b", "/a", root));
    run(fs.symlink("/a", "/b", root));
    expectFail(() => run(fs.readFile("/a", root)), "ELOOP");
  });
});

describe("taşıma ve kopyalama", () => {
  it("mv inode'u korur, veriyi kopyalamaz", () => {
    const fs = mkfs();
    run(fs.mkdir("/k1", root));
    run(fs.mkdir("/k2", root));
    const ino = run(fs.createFile("/k1/f.txt", root));
    run(fs.writeFile("/k1/f.txt", "taşınan", root));
    const blocksBefore = fs.fileBlocks(fs.inodeAt(ino));

    run(fs.rename("/k1/f.txt", "/k2", root));

    const after = run(fs.stat("/k2/f.txt", root));
    expect(after.ino).toBe(ino);
    expect(fs.fileBlocks(after.inode)).toEqual(blocksBefore);
    expectFail(() => run(fs.stat("/k1/f.txt", root)), "ENOENT");
  });

  it("dizin taşınınca .. girdisi ve nlink'ler güncellenir", () => {
    const fs = mkfs();
    run(fs.mkdir("/a", root));
    run(fs.mkdir("/b", root));
    const moved = run(fs.mkdir("/a/alt", root));
    const aNlinkBefore = run(fs.stat("/a", root)).inode.nlink;

    run(fs.rename("/a/alt", "/b", root));

    const b = run(fs.stat("/b", root));
    const dotdot = fs.readDirEntries(fs.inodeAt(moved)).find((e) => e.name === "..");
    expect(dotdot?.ino).toBe(b.ino);
    expect(run(fs.stat("/a", root)).inode.nlink).toBe(aNlinkBefore - 1);
  });

  it("dizin kendi altına taşınamaz (EINVAL)", () => {
    const fs = mkfs();
    run(fs.mkdirp("/a/b", root));
    expectFail(() => run(fs.rename("/a", "/a/b", root)), "EINVAL");
  });

  it("cp yeni inode ve yeni bloklar tahsis eder", () => {
    const fs = mkfs();
    const src = run(fs.createFile("/src.txt", root));
    run(fs.writeFile("/src.txt", "çoğaltılan", root));
    run(fs.copy("/src.txt", "/kopya.txt", root));
    const dst = run(fs.stat("/kopya.txt", root));
    expect(dst.ino).not.toBe(src);
    expect(run(fs.readFile("/kopya.txt", root))).toBe("çoğaltılan");
  });
});

describe("journaling, çökme ve kurtarma", () => {
  it("journaling açıkken commit öncesi çökme geri alınır", () => {
    const fs = mkfs();
    const beforeInodes = fs.statfs().usedInodes;
    const beforeEntries = fs.readDirEntries(fs.inodeAt(ROOT_INO)).length;

    fs.armCrash("before-commit");
    const st = new Stepper({ label: "mkdir /yarim", actor: "test" }, fs.mkdir("/yarim", root));
    const res = st.runToEnd();

    expect(res.crashed).toBe(true);
    expect(fs.img.super.clean).toBe(false);

    run(fs.journalRollback());

    expect(fs.img.super.clean).toBe(true);
    expect(fs.statfs().usedInodes).toBe(beforeInodes);
    expect(fs.readDirEntries(fs.inodeAt(ROOT_INO)).length).toBe(beforeEntries);
  });

  it("journaling kapalıyken çökme yetim inode bırakır ve fsck bulur", () => {
    const fs = mkfs();
    fs.img.super.journaling = false;
    fs.armCrash("after-inode-alloc");

    const st = new Stepper({ label: "mkdir /kayip", actor: "test" }, fs.mkdir("/kayip", root));
    const res = st.runToEnd();
    expect(res.crashed).toBe(true);

    const report = run(fsck(fs, false));
    expect(report.clean).toBe(false);
    expect(report.issues.some((i) => i.code === "ORPHAN_INODE")).toBe(true);

    const repaired = run(fsck(fs, true));
    expect(repaired.issues.some((i) => i.repaired)).toBe(true);

    const after = run(fsck(fs, false));
    expect(after.clean).toBe(true);
  });

  it("temiz bir disk fsck'den hatasız geçer", () => {
    const fs = mkfs();
    run(fs.mkdirp("/home/zeynep/ders", root));
    run(fs.createFile("/home/zeynep/ders/not.txt", root));
    run(fs.writeFile("/home/zeynep/ders/not.txt", "a".repeat(3000), root));
    run(fs.link("/home/zeynep/ders/not.txt", "/home/zeynep/link.txt", root));

    const report = run(fsck(fs, false));
    expect(report.clean).toBe(true);
  });

  it("journal kayıtları TX_BEGIN → COMMIT sırasını izler", () => {
    const fs = mkfs();
    run(fs.mkdir("/j", root));
    const kinds = fs.img.journal.records.map((r) => r.kind);
    expect(kinds).toContain("TX_BEGIN");
    expect(kinds).toContain("TX_COMMIT");
    expect(kinds.indexOf("TX_BEGIN")).toBeLessThan(kinds.lastIndexOf("TX_COMMIT"));
    expect(fs.img.journal.openTx).toBeNull();
  });
});

describe("defrag ve parçalanma", () => {
  it("defrag parçalanmayı azaltır ve veriyi korur", () => {
    const fs = mkfs({ blockSize: 256, totalBlocks: 1200, inodeCount: 96 });
    // parçalanma üret: sırayla yaz, aradan sil, tekrar yaz
    for (let i = 0; i < 8; i++) {
      run(fs.createFile(`/f${i}`, root));
      run(fs.writeFile(`/f${i}`, `${i}`.repeat(700), root));
    }
    for (let i = 0; i < 8; i += 2) run(fs.unlink(`/f${i}`, root));
    for (let i = 0; i < 8; i += 2) {
      run(fs.createFile(`/g${i}`, root));
      run(fs.writeFile(`/g${i}`, `${i}`.repeat(1500), root));
    }

    const before = fs.fragmentation();
    const contents = [1, 3, 5, 7].map((i) => run(fs.readFile(`/f${i}`, root)));

    const rep = run(defrag(fs));
    expect(rep.after).toBeLessThanOrEqual(before);
    expect(fs.fragmentation()).toBeLessThanOrEqual(before);

    [1, 3, 5, 7].forEach((i, k) => {
      expect(run(fs.readFile(`/f${i}`, root))).toBe(contents[k]);
    });
    expect(run(fsck(fs, false)).clean).toBe(true);
  });
});

describe("adım adım çalıştırma (Stepper)", () => {
  it("her next() yalnızca bir adım uygular", () => {
    const fs = mkfs();
    const st = new Stepper({ label: "mkdir /adim", actor: "test" }, fs.mkdir("/adim", root));

    let count = 0;
    while (!st.finished) {
      st.next();
      count++;
      expect(st.steps.length).toBeLessThanOrEqual(count);
    }
    expect(st.result?.ok).toBe(true);
    expect(st.steps.length).toBeGreaterThan(5);
    expect(run(fs.stat("/adim", root)).inode.type).toBe("dir");
  });

  it("adım numaraları 1'den ardışık artar", () => {
    const fs = mkfs();
    const st = new Stepper({ label: "create", actor: "test" }, fs.createFile("/x", root));
    st.runToEnd();
    st.steps.forEach((s, i) => expect(s.n).toBe(i + 1));
  });
});

describe("uzun adlar ve geçersiz girdiler", () => {
  it("çok uzun ad ENAMETOOLONG verir", () => {
    const fs = mkfs();
    expectFail(() => run(fs.createFile(`/${"a".repeat(120)}`, root)), "ENAMETOOLONG");
  });

  it("dosya üzerinden yol geçmek ENOTDIR verir", () => {
    const fs = mkfs();
    run(fs.createFile("/dosya", root));
    expectFail(() => run(fs.createFile("/dosya/alt", root)), "ENOTDIR");
  });

  it("dizin okumaya çalışmak EISDIR verir", () => {
    const fs = mkfs();
    run(fs.mkdir("/d", root));
    expectFail(() => run(fs.readFile("/d", root)), "EISDIR");
  });
});
