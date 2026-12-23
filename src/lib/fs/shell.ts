/**
 * SimFS — Kabuk (shell) yorumlayıcısı.
 *
 * Terminal, grafik arayüzle TAM OLARAK AYNI çekirdeği kullanır.
 * `mkdir /home/zeynep/ders` komutu ile sağ tık → "Yeni klasör" aynı
 * generator'ı çalıştırır; sadece tetikleyici farklıdır.
 */

import { groupName, userName, type UserDb } from "@/lib/auth/accounts";
import { defrag, fsck } from "./fsck";
import { SimFileSystem } from "./filesystem";
import { humanSize, microTime } from "./format";
import { modeToRwx, parseOctalMode, POLICY_LABEL } from "./inode";
import { basename, joinPath, normalizePath } from "./path";
import { umaskToString } from "./permissions";
import { CrashPhase, Op, OpResult, ProcessContext } from "./types";

export type LineClass = "out" | "err" | "ok" | "muted" | "accent" | "head";

export interface ShellLine {
  text: string;
  cls: LineClass;
}

export interface ShellHost {
  fs: SimFileSystem;
  ctx: ProcessContext;
  db: UserDb;
  /** İşlemi çalıştırır ve günlüğe yazar. */
  run(label: string, gen: Op<unknown>): OpResult;
  setCwd(path: string): void;
  setUmask(mask: number): void;
  setPolicy(p: "indexed" | "contiguous" | "linked"): void;
  setJournaling(on: boolean): void;
  armCrash(phase: CrashPhase): void;
  switchUser(name: string): string | null;
  setSudo(on: boolean): void;
  clear(): void;
  refresh(): void;
}

export interface ShellResult {
  lines: ShellLine[];
}

const out = (text: string, cls: LineClass = "out"): ShellLine => ({ text, cls });

/* ------------------------------------------------------------------ */
/* Tokenizer                                                           */
/* ------------------------------------------------------------------ */

export function tokenize(line: string): string[] {
  const tokens: string[] = [];
  let cur = "";
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === quote) quote = null;
      else cur += c;
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (/\s/.test(c)) {
      if (cur) tokens.push(cur);
      cur = "";
    } else {
      cur += c;
    }
  }
  if (cur) tokens.push(cur);
  return tokens;
}

/* ------------------------------------------------------------------ */
/* Yardım metni                                                        */
/* ------------------------------------------------------------------ */

const HELP: [string, string][] = [
  ["ls [-l] [-a] [yol]", "Dizini listele (-l ayrıntılı, -a gizli/nokta girdiler)"],
  ["cd <yol>", "Çalışma dizinini değiştir"],
  ["pwd", "Bulunduğun dizini yazdır"],
  ["mkdir [-p] <yol>", "Dizin oluştur (-p ara dizinleri de oluşturur)"],
  ["touch <yol>", "Boş dosya oluştur"],
  ["cat <dosya>", "Dosya içeriğini göster"],
  ["echo <metin> [> dosya]", "Metin yazdır veya dosyaya yaz (>> ekler)"],
  ["rm [-r] <yol>", "Sil (-r özyinelemeli)"],
  ["rmdir <yol>", "Boş dizini sil"],
  ["cp <kaynak> <hedef>", "Kopyala (yeni inode + yeni bloklar)"],
  ["mv <kaynak> <hedef>", "Taşı / yeniden adlandır (inode taşınmaz)"],
  ["chmod <mod> <yol>", "İzin değiştir: 755 veya u+x,go-w"],
  ["chown <kullanıcı>[:grup] <yol>", "Sahip değiştir (yalnızca root)"],
  ["ln [-s] <hedef> <ad>", "Hard link veya sembolik bağ oluştur"],
  ["stat <yol>", "Inode ayrıntılarını göster"],
  ["df [-h]", "Disk kullanım özeti"],
  ["du <yol>", "Dizin boyutunu hesapla"],
  ["find <yol> [ad]", "Alt ağaçta ara"],
  ["tree [yol]", "Ağaç görünümü"],
  ["blocks <dosya>", "Dosyanın blok haritasını göster"],
  ["whoami / id / groups", "Kimlik bilgileri"],
  ["umask [maske]", "Varsayılan izin maskesini göster/ayarla"],
  ["quota", "Disk kotası kullanımı"],
  ["su <kullanıcı>", "Kullanıcı değiştir (yalnızca root)"],
  ["sudo <komut>", "Komutu geçici root yetkisiyle çalıştır"],
  ["policy <indexed|contiguous|linked>", "Tahsis stratejisini değiştir"],
  ["journal <on|off|show>", "Journaling'i aç/kapat veya kayıtları göster"],
  ["crash [aşama]", "Elektrik kesintisi simüle et"],
  ["fsck [--repair]", "Tutarlılık denetimi"],
  ["defrag", "Diski birleştir"],
  ["history / clear / help", "Kabuk yardımcıları"],
];

/* ------------------------------------------------------------------ */
/* Çalıştırıcı                                                         */
/* ------------------------------------------------------------------ */

export function runShellCommand(host: ShellHost, raw: string): ShellResult {
  const lines: ShellLine[] = [];
  const trimmed = raw.trim();
  if (!trimmed) return { lines };

  let tokens = tokenize(trimmed);

  // sudo öneki
  let sudo = false;
  if (tokens[0] === "sudo") {
    sudo = true;
    tokens = tokens.slice(1);
    if (tokens.length === 0) return { lines: [out("sudo: komut belirtilmedi", "err")] };
  }

  // yönlendirme (> ve >>)
  let redirect: { path: string; append: boolean } | null = null;
  const gtIdx = tokens.findIndex((t) => t === ">" || t === ">>");
  if (gtIdx >= 0) {
    const target = tokens[gtIdx + 1];
    if (!target) return { lines: [out("Yönlendirme hedefi eksik", "err")] };
    redirect = { path: target, append: tokens[gtIdx] === ">>" };
    tokens = tokens.slice(0, gtIdx);
  }

  const cmd = tokens[0];
  const args = tokens.slice(1);
  const flags = args.filter((a) => a.startsWith("-"));
  const rest = args.filter((a) => !a.startsWith("-"));
  const has = (f: string) => flags.some((x) => x.includes(f.replace("-", "")));

  const { fs, ctx, db } = host;

  if (sudo) host.setSudo(true);
  try {
    switch (cmd) {
      /* ---------------- Yardım ---------------- */
      case "help": {
        lines.push(out("SimFS kabuk komutları", "head"));
        for (const [c, d] of HELP) {
          lines.push(out(`  ${c.padEnd(34)} ${d}`, "muted"));
        }
        lines.push(out("İpucu: Tab tamamlama ve ↑/↓ komut geçmişi çalışır.", "accent"));
        break;
      }

      case "clear":
        host.clear();
        break;

      /* ---------------- Gezinme ---------------- */
      case "pwd":
        lines.push(out(ctx.cwd));
        break;

      case "cd": {
        const target = rest[0] ?? findHome(host);
        const abs = normalizePath(target, ctx.cwd);
        const res = host.run(`cd ${abs}`, fs.stat(abs, ctx));
        if (!res.ok) {
          lines.push(out(`cd: ${res.error?.code}: ${res.error?.detail ?? res.error?.message}`, "err"));
          break;
        }
        const node = res.value as { inode: { type: string } };
        if (node.inode.type !== "dir") {
          lines.push(out(`cd: ${abs}: bir dizin değil (ENOTDIR)`, "err"));
          break;
        }
        host.setCwd(abs);
        break;
      }

      case "ls": {
        const target = rest[0] ?? ".";
        const abs = normalizePath(target, ctx.cwd);
        const res = host.run(`ls ${abs}`, fs.listDir(abs, ctx));
        if (!res.ok) {
          lines.push(out(`ls: ${res.error?.code}: ${res.error?.detail ?? res.error?.message}`, "err"));
          break;
        }
        let entries = res.value as { name: string; ino: number; type: string }[];
        if (!has("a")) entries = entries.filter((e) => !e.name.startsWith("."));
        entries = [...entries].sort((a, b) => a.name.localeCompare(b.name, "tr"));

        if (has("l")) {
          lines.push(out(`toplam ${entries.length} girdi`, "muted"));
          for (const e of entries) {
            const i = fs.inodeAt(e.ino);
            lines.push(
              out(
                `${modeToRwx(i.mode, i.type)} ${String(i.nlink).padStart(3)} ` +
                  `${userName(db, i.uid).padEnd(9)} ${groupName(db, i.gid).padEnd(9)} ` +
                  `${humanSize(i.size).padStart(9)}  ino=${String(e.ino).padStart(3)}  ${e.name}` +
                  (i.type === "symlink" ? ` → ${fs.readFileText(i)}` : ""),
                i.type === "dir" ? "accent" : "out",
              ),
            );
          }
        } else {
          lines.push(
            out(
              entries
                .map((e) => (e.type === "dir" ? `${e.name}/` : e.name))
                .join("   "),
            ),
          );
        }
        break;
      }

      case "tree": {
        const abs = normalizePath(rest[0] ?? ".", ctx.cwd);
        try {
          const t = fs.tree(abs);
          const walk = (n: ReturnType<SimFileSystem["tree"]>, prefix: string, last: boolean, root = false) => {
            if (!root) {
              lines.push(
                out(
                  `${prefix}${last ? "└─ " : "├─ "}${n.name}${n.type === "dir" ? "/" : ""}` +
                    `  ${modeToRwx(n.mode, n.type).slice(1)} ino=${n.ino}`,
                  n.type === "dir" ? "accent" : "out",
                ),
              );
            } else {
              lines.push(out(`${n.path}`, "head"));
            }
            const kids = n.children ?? [];
            kids.forEach((k, i) =>
              walk(k, root ? "" : prefix + (last ? "   " : "│  "), i === kids.length - 1),
            );
          };
          walk(t, "", true, true);
        } catch (e) {
          lines.push(out(`tree: ${(e as Error).message}`, "err"));
        }
        break;
      }

      /* ---------------- Oluşturma ---------------- */
      case "mkdir": {
        if (rest.length === 0) return fail(lines, "mkdir: dizin adı gerekli");
        for (const p of rest) {
          const abs = normalizePath(p, ctx.cwd);
          const res = has("p")
            ? host.run(`mkdir -p ${abs}`, fs.mkdirp(abs, ctx))
            : host.run(`mkdir ${abs}`, fs.mkdir(abs, ctx));
          report(lines, res, `mkdir ${abs}`, `${abs} oluşturuldu`);
        }
        break;
      }

      case "touch": {
        if (rest.length === 0) return fail(lines, "touch: dosya adı gerekli");
        for (const p of rest) {
          const abs = normalizePath(p, ctx.cwd);
          const res = host.run(`touch ${abs}`, fs.createFile(abs, ctx));
          report(lines, res, `touch ${abs}`, `${abs} oluşturuldu (inode ${res.value})`);
        }
        break;
      }

      case "cat": {
        if (rest.length === 0) return fail(lines, "cat: dosya adı gerekli");
        const abs = normalizePath(rest[0], ctx.cwd);
        const res = host.run(`cat ${abs}`, fs.readFile(abs, ctx));
        if (!res.ok) return failRes(lines, res, "cat");
        const text = String(res.value ?? "");
        if (redirect) {
          writeTo(host, lines, redirect, text);
        } else if (text.length === 0) {
          lines.push(out("(dosya boş)", "muted"));
        } else {
          for (const l of text.split("\n")) lines.push(out(l));
        }
        break;
      }

      case "echo": {
        const text = args
          .slice(0, gtIdx >= 0 ? undefined : args.length)
          .join(" ");
        if (redirect) writeTo(host, lines, redirect, text);
        else lines.push(out(text));
        break;
      }

      /* ---------------- Silme ---------------- */
      case "rm": {
        if (rest.length === 0) return fail(lines, "rm: hedef gerekli");
        for (const p of rest) {
          const abs = normalizePath(p, ctx.cwd);
          const res = has("r")
            ? host.run(`rm -r ${abs}`, fs.rmRecursive(abs, ctx))
            : host.run(`rm ${abs}`, fs.unlink(abs, ctx));
          if (!res.ok && has("f")) continue;
          report(lines, res, `rm ${abs}`, `${abs} silindi`);
        }
        break;
      }

      case "rmdir": {
        if (rest.length === 0) return fail(lines, "rmdir: dizin gerekli");
        const abs = normalizePath(rest[0], ctx.cwd);
        report(lines, host.run(`rmdir ${abs}`, fs.rmdir(abs, ctx)), "rmdir", `${abs} silindi`);
        break;
      }

      /* ---------------- Taşıma / kopyalama ---------------- */
      case "mv": {
        if (rest.length < 2) return fail(lines, "mv: kaynak ve hedef gerekli");
        const a = normalizePath(rest[0], ctx.cwd);
        const b = normalizePath(rest[1], ctx.cwd);
        report(lines, host.run(`mv ${a} → ${b}`, fs.rename(a, b, ctx)), "mv", `${a} → ${b}`);
        break;
      }

      case "cp": {
        if (rest.length < 2) return fail(lines, "cp: kaynak ve hedef gerekli");
        const a = normalizePath(rest[0], ctx.cwd);
        const b = normalizePath(rest[1], ctx.cwd);
        report(lines, host.run(`cp ${a} → ${b}`, fs.copy(a, b, ctx)), "cp", `${a} kopyalandı → ${b}`);
        break;
      }

      /* ---------------- İzinler ---------------- */
      case "chmod": {
        if (rest.length < 2) return fail(lines, "chmod: kullanım — chmod 755 <yol> veya chmod u+x <yol>");
        const spec = rest[0];
        const abs = normalizePath(rest[1], ctx.cwd);
        const mode = /^[0-7]{1,4}$/.test(spec) ? parseOctalMode(spec) : spec;
        const res = host.run(`chmod ${spec} ${abs}`, fs.chmod(abs, mode, ctx));
        if (!res.ok) return failRes(lines, res, "chmod");
        const i = fs.inodeAt((host.run(`stat ${abs}`, fs.stat(abs, ctx)).value as { ino: number }).ino);
        lines.push(out(`${abs}: ${modeToRwx(i.mode, i.type)} (${i.mode.toString(8).padStart(4, "0")})`, "ok"));
        break;
      }

      case "chown":
      case "chgrp": {
        if (rest.length < 2) return fail(lines, `${cmd}: kullanım — ${cmd} <kullanıcı[:grup]> <yol>`);
        const [uPart, gPart] = rest[0].split(":");
        const abs = normalizePath(rest[1], ctx.cwd);
        let uid: number | null = null;
        let gid: number | null = null;
        if (cmd === "chown" && uPart) {
          const u = db.users.find((x) => x.name === uPart || String(x.uid) === uPart);
          if (!u) return fail(lines, `chown: geçersiz kullanıcı: ${uPart}`);
          uid = u.uid;
        }
        const gname = cmd === "chgrp" ? rest[0] : gPart;
        if (gname) {
          const g = db.groups.find((x) => x.name === gname || String(x.gid) === gname);
          if (!g) return fail(lines, `${cmd}: geçersiz grup: ${gname}`);
          gid = g.gid;
        }
        report(
          lines,
          host.run(`${cmd} ${rest[0]} ${abs}`, fs.chown(abs, uid, gid, ctx)),
          cmd,
          `${abs} sahipliği güncellendi`,
        );
        break;
      }

      case "umask": {
        if (rest.length === 0) {
          lines.push(out(`${umaskToString(ctx.umask)}  (yeni dosya: ${(0o666 & ~ctx.umask).toString(8)}, yeni dizin: ${(0o777 & ~ctx.umask).toString(8)})`));
        } else {
          const m = parseOctalMode(rest[0]);
          host.setUmask(m);
          lines.push(out(`umask ${umaskToString(m)} olarak ayarlandı`, "ok"));
        }
        break;
      }

      /* ---------------- Bağlantılar ---------------- */
      case "ln": {
        if (rest.length < 2) return fail(lines, "ln: kullanım — ln [-s] <hedef> <bağlantı adı>");
        const target = rest[0];
        const linkPath = normalizePath(rest[1], ctx.cwd);
        const res = has("s")
          ? host.run(`ln -s ${linkPath} → ${target}`, fs.symlink(target, linkPath, ctx))
          : host.run(`ln ${linkPath} → ${target}`, fs.link(normalizePath(target, ctx.cwd), linkPath, ctx));
        report(lines, res, "ln", `${linkPath} oluşturuldu`);
        break;
      }

      /* ---------------- Bilgi ---------------- */
      case "stat": {
        if (rest.length === 0) return fail(lines, "stat: yol gerekli");
        const abs = normalizePath(rest[0], ctx.cwd);
        const res = host.run(`stat ${abs}`, fs.stat(abs, ctx));
        if (!res.ok) return failRes(lines, res, "stat");
        const { ino } = res.value as { ino: number };
        const i = fs.inodeAt(ino);
        const blocks = fs.fileBlocks(i);
        const indirect = fs.indirectBlocks(i);
        lines.push(out(`  Dosya: ${abs}`, "head"));
        lines.push(out(`  Inode: ${ino}      Tür: ${i.type}      Bağlantı (nlink): ${i.nlink}`));
        lines.push(out(`  İzin: ${modeToRwx(i.mode, i.type)} (${i.mode.toString(8).padStart(4, "0")})   Sahip: ${userName(db, i.uid)}(${i.uid})   Grup: ${groupName(db, i.gid)}(${i.gid})`));
        lines.push(out(`  Boyut: ${i.size} B   Blok: ${i.blocks}   Strateji: ${POLICY_LABEL[i.policy]}`));
        lines.push(out(`  Veri blokları: [${blocks.join(", ") || "yok"}]`, "muted"));
        if (indirect.length) lines.push(out(`  Dolaylı bloklar: [${indirect.join(", ")}]`, "muted"));
        const paths = fs.pathsOf(ino);
        if (paths.length > 1) {
          lines.push(out(`  Bu inode'a giden ${paths.length} yol (hard link): ${paths.join(", ")}`, "accent"));
        }
        break;
      }

      case "df": {
        const s = fs.statfs();
        lines.push(out("Dosya sistemi     Blok   Kullanılan     Boş  Kullanım%   Inode  Kul.  Boş", "head"));
        lines.push(
          out(
            `${fs.img.super.label.padEnd(16)} ${String(s.dataBlocks).padStart(5)} ` +
              `${String(s.usedDataBlocks).padStart(12)} ${String(s.freeDataBlocks).padStart(7)} ` +
              `${((s.usedDataBlocks / s.dataBlocks) * 100).toFixed(1).padStart(9)}% ` +
              `${String(s.totalInodes).padStart(7)} ${String(s.usedInodes).padStart(5)} ${String(s.freeInodes).padStart(5)}`,
          ),
        );
        lines.push(
          out(
            `Blok boyutu ${s.blockSize} B · toplam ${humanSize(s.dataBlocks * s.blockSize)} · ` +
              `parçalanma %${s.fragmentation.toFixed(1)} · en büyük bitişik boş alan ${s.largestFreeRun} blok`,
            "muted",
          ),
        );
        break;
      }

      case "du": {
        const abs = normalizePath(rest[0] ?? ".", ctx.cwd);
        try {
          const t = fs.tree(abs);
          let bytes = 0;
          let blocks = 0;
          let files = 0;
          const walk = (n: ReturnType<SimFileSystem["tree"]>) => {
            bytes += n.size;
            blocks += n.blocks;
            files++;
            n.children?.forEach(walk);
          };
          walk(t);
          lines.push(out(`${abs}: ${humanSize(bytes)} mantıksal · ${blocks} blok (${humanSize(blocks * fs.bs)} diskte) · ${files} girdi`));
          lines.push(out(`İç parçalanma kaybı: ${humanSize(blocks * fs.bs - bytes)}`, "muted"));
        } catch (e) {
          lines.push(out(`du: ${(e as Error).message}`, "err"));
        }
        break;
      }

      case "find": {
        const abs = normalizePath(rest[0] ?? ".", ctx.cwd);
        const needle = rest[1];
        try {
          const t = fs.tree(abs);
          let n = 0;
          const walk = (node: ReturnType<SimFileSystem["tree"]>) => {
            if (!needle || node.name.includes(needle)) {
              lines.push(out(`${node.path}${node.type === "dir" ? "/" : ""}  (ino ${node.ino})`));
              n++;
            }
            node.children?.forEach(walk);
          };
          walk(t);
          lines.push(out(`${n} sonuç`, "muted"));
        } catch (e) {
          lines.push(out(`find: ${(e as Error).message}`, "err"));
        }
        break;
      }

      case "blocks": {
        if (rest.length === 0) return fail(lines, "blocks: dosya gerekli");
        const abs = normalizePath(rest[0], ctx.cwd);
        const res = host.run(`stat ${abs}`, fs.stat(abs, ctx));
        if (!res.ok) return failRes(lines, res, "blocks");
        const { ino } = res.value as { ino: number };
        const i = fs.inodeAt(ino);
        const b = fs.fileBlocks(i);
        lines.push(out(`${abs} — ${POLICY_LABEL[i.policy]}`, "head"));
        if (b.length === 0) lines.push(out("Hiç blok tahsis edilmemiş (boş dosya)", "muted"));
        b.forEach((blk, idx) => {
          const contig = idx === 0 || blk === b[idx - 1] + 1;
          lines.push(
            out(
              `  mantıksal #${String(idx).padStart(3)} → fiziksel blok ${String(blk).padStart(4)}` +
                (contig ? "" : "   ⚠ sıçrama (parçalanma)"),
              contig ? "out" : "err",
            ),
          );
        });
        break;
      }

      /* ---------------- Kimlik ---------------- */
      case "whoami":
        lines.push(out(userName(db, ctx.elevated ? 0 : ctx.uid)));
        break;

      case "id": {
        const u = db.users.find((x) => x.uid === ctx.uid);
        lines.push(
          out(
            `uid=${ctx.uid}(${userName(db, ctx.uid)}) gid=${ctx.gid}(${groupName(db, ctx.gid)}) ` +
              `gruplar=${ctx.groups.map((g) => `${g}(${groupName(db, g)})`).join(",")}` +
              (ctx.elevated ? "  [sudo aktif]" : ""),
          ),
        );
        if (u) lines.push(out(`ev dizini=${u.home} kabuk=${u.shell} umask=${umaskToString(u.umask)} kota=${u.quotaBlocks || "sınırsız"} blok`, "muted"));
        break;
      }

      case "groups":
        lines.push(out(ctx.groups.map((g) => groupName(db, g)).join(" ")));
        break;

      case "quota": {
        const used = fs.usedBlocksByUid(ctx.uid);
        const limit = ctx.quotaBlocks;
        lines.push(
          out(
            limit === 0
              ? `${userName(db, ctx.uid)}: ${used} blok kullanılıyor (kota sınırsız)`
              : `${userName(db, ctx.uid)}: ${used}/${limit} blok (%${((used / limit) * 100).toFixed(1)}) · ${humanSize(used * fs.bs)}`,
            used > limit * 0.9 && limit > 0 ? "err" : "out",
          ),
        );
        break;
      }

      case "su": {
        if (rest.length === 0) return fail(lines, "su: kullanıcı adı gerekli");
        const err = host.switchUser(rest[0]);
        if (err) lines.push(out(`su: ${err}`, "err"));
        else lines.push(out(`Artık ${rest[0]} olarak çalışıyorsunuz.`, "ok"));
        break;
      }

      /* ---------------- Yönetim ---------------- */
      case "policy": {
        const p = rest[0];
        if (!p) {
          lines.push(out(`Aktif strateji: ${POLICY_LABEL[fs.img.super.policy]}`));
          break;
        }
        if (p !== "indexed" && p !== "contiguous" && p !== "linked") {
          return fail(lines, "policy: indexed | contiguous | linked");
        }
        host.setPolicy(p);
        lines.push(out(`Yeni dosyalar için strateji: ${POLICY_LABEL[p]}`, "ok"));
        break;
      }

      case "journal": {
        const sub = rest[0] ?? "show";
        if (sub === "on" || sub === "off") {
          host.setJournaling(sub === "on");
          lines.push(out(`Journaling ${sub === "on" ? "AÇIK" : "KAPALI"}`, sub === "on" ? "ok" : "err"));
        } else {
          const recs = fs.img.journal.records.slice(-20);
          lines.push(out(`Son ${recs.length} journal kaydı (açık TX: ${fs.img.journal.openTx ?? "yok"})`, "head"));
          for (const r of recs) {
            lines.push(out(`  #${r.seq} TX${r.tx} ${r.kind.padEnd(12)} ${r.desc}`, r.kind === "TX_COMMIT" ? "ok" : "muted"));
          }
        }
        break;
      }

      case "crash": {
        const phase = (rest[0] ?? "after-inode-alloc") as CrashPhase;
        const valid: CrashPhase[] = [
          "after-inode-alloc",
          "after-block-alloc",
          "before-commit",
          "after-commit",
        ];
        if (!valid.includes(phase)) {
          return fail(lines, `crash: aşama şunlardan biri olmalı — ${valid.join(", ")}`);
        }
        host.armCrash(phase);
        lines.push(out(`⚡ Çökme silahlandırıldı: bir sonraki işlem "${phase}" noktasında kesilecek.`, "err"));
        break;
      }

      case "fsck": {
        const repair = args.includes("--repair") || has("r");
        const res = host.run(`fsck${repair ? " --repair" : ""}`, fsck(fs, repair));
        const rep = res.value as { issues: { severity: string; title: string; detail: string }[]; clean: boolean };
        if (!rep) return failRes(lines, res, "fsck");
        lines.push(out(`fsck: ${rep.issues.length} bulgu · ${rep.clean ? "TUTARLI ✓" : "TUTARSIZ ✗"}`, rep.clean ? "ok" : "err"));
        for (const i of rep.issues) {
          lines.push(out(`  [${i.severity}] ${i.title}`, i.severity === "error" ? "err" : "muted"));
          lines.push(out(`         ${i.detail}`, "muted"));
        }
        host.refresh();
        break;
      }

      case "defrag": {
        const res = host.run("defrag", defrag(fs));
        const rep = res.value as { before: number; after: number; moved: number };
        if (rep) {
          lines.push(out(`Parçalanma %${rep.before.toFixed(1)} → %${rep.after.toFixed(1)} · ${rep.moved} blok taşındı`, "ok"));
        }
        host.refresh();
        break;
      }

      default:
        lines.push(out(`${cmd}: komut bulunamadı. "help" yazın.`, "err"));
    }
  } catch (e) {
    lines.push(out(`Beklenmeyen hata: ${(e as Error).message}`, "err"));
  } finally {
    if (sudo) host.setSudo(false);
  }

  return { lines };
}

/* ------------------------------------------------------------------ */
/* Yardımcılar                                                         */
/* ------------------------------------------------------------------ */

function fail(lines: ShellLine[], msg: string): ShellResult {
  lines.push(out(msg, "err"));
  return { lines };
}

function failRes(lines: ShellLine[], res: OpResult, cmd: string): ShellResult {
  lines.push(
    out(`${cmd}: ${res.error?.code}: ${res.error?.detail ?? res.error?.message}`, "err"),
  );
  return { lines };
}

function report(lines: ShellLine[], res: OpResult, cmd: string, okMsg: string): void {
  if (res.ok) {
    lines.push(out(`${okMsg}  (${res.steps.length} adım, ${microTime(res.us)})`, "ok"));
  } else if (res.crashed) {
    lines.push(out(`⚡ ${res.error?.message}`, "err"));
  } else {
    lines.push(
      out(`${cmd}: ${res.error?.code}: ${res.error?.detail ?? res.error?.message}`, "err"),
    );
  }
}

function writeTo(
  host: ShellHost,
  lines: ShellLine[],
  redirect: { path: string; append: boolean },
  text: string,
): void {
  const abs = normalizePath(redirect.path, host.ctx.cwd);
  let existing = "";
  const probe = host.run(`stat ${abs}`, host.fs.stat(abs, host.ctx));
  if (!probe.ok) {
    const created = host.run(`create ${abs}`, host.fs.createFile(abs, host.ctx));
    if (!created.ok) {
      lines.push(out(`${abs}: ${created.error?.code}: ${created.error?.detail}`, "err"));
      return;
    }
  } else if (redirect.append) {
    const r = host.run(`read ${abs}`, host.fs.readFile(abs, host.ctx));
    if (r.ok) existing = String(r.value ?? "");
  }
  const content = redirect.append && existing ? `${existing}\n${text}` : text;
  const res = host.run(`write ${abs}`, host.fs.writeFile(abs, content, host.ctx));
  report(lines, res, "yazma", `${abs} yazıldı (${content.length} bayt)`);
}

function findHome(host: ShellHost): string {
  const u = host.db.users.find((x) => x.uid === host.ctx.uid);
  return u?.home ?? "/";
}

/** Tab tamamlama için aday üretir. */
export function completions(fs: SimFileSystem, ctx: ProcessContext, partial: string): string[] {
  const tokens = tokenize(partial);
  const last = partial.endsWith(" ") ? "" : (tokens[tokens.length - 1] ?? "");

  if (tokens.length <= 1 && !partial.endsWith(" ")) {
    return HELP.map(([c]) => c.split(" ")[0]).filter((c) => c.startsWith(last));
  }

  const slash = last.lastIndexOf("/");
  const dirPart = slash >= 0 ? last.slice(0, slash + 1) : "";
  const namePart = slash >= 0 ? last.slice(slash + 1) : last;
  const dirAbs = normalizePath(dirPart || ".", ctx.cwd);
  try {
    const node = fs.tree(dirAbs);
    return (node.children ?? [])
      .filter((c) => c.name.startsWith(namePart))
      .map((c) => dirPart + c.name + (c.type === "dir" ? "/" : ""));
  } catch {
    return [];
  }
}

export { joinPath, basename };
