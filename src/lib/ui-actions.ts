"use client";

/**
 * SimFS — Arayüz eylemleri.
 *
 * Buradaki her fonksiyon, sonunda bir çekirdek generator'ı çalıştırır.
 * Arayüz hiçbir zaman diski doğrudan değiştirmez.
 */

import { toast } from "sonner";
import { useSim } from "@/store/sim";
import { useUi } from "@/store/ui";
import { basename, dirname, joinPath } from "@/lib/fs/path";
import { microTime } from "@/lib/fs/format";
import type { OpResult } from "@/lib/fs/types";

function announce(res: OpResult | null, okMsg: string) {
  if (res === null) {
    toast.info("Adım adım mod", {
      description:
        "İşlem sıraya alındı. Alt bardaki ▶ / ⏭ düğmeleriyle çekirdek adımlarını tek tek uygulayın.",
    });
    return;
  }
  if (res.ok) {
    toast.success(okMsg, {
      description: `${res.steps.length} çekirdek adımı · ${microTime(res.us)}`,
    });
  } else if (res.crashed) {
    toast.error("⚡ Elektrik kesintisi", {
      description:
        (res.error?.message ?? "") +
        " — disk kirli işaretlendi. Yeniden bağlamak için 🔧 fsck veya sayfayı yenileyin.",
    });
  } else {
    toast.error(`${res.error?.code}: ${res.error?.message}`, {
      description: res.error?.detail,
    });
  }
}

export const fsActions = {
  newFolder(parentPath: string) {
    useUi.getState().askPrompt({
      title: "Yeni klasör",
      description: `${parentPath} içinde oluşturulacak. umask uygulanarak izinler belirlenir.`,
      label: "Klasör adı",
      placeholder: "dersler",
      confirmText: "Oluştur",
      onSubmit: (name) => {
        const s = useSim.getState();
        const path = joinPath(parentPath, name);
        const res = s.exec(`mkdir ${path}`, s.kernel!.fs.mkdir(path, s.ctx));
        announce(res, `Klasör oluşturuldu: ${path}`);
      },
    });
  },

  newFile(parentPath: string) {
    useUi.getState().askPrompt({
      title: "Yeni dosya",
      description: `${parentPath} içinde boş bir dosya oluşturulur (inode tahsis edilir, veri bloğu henüz alınmaz).`,
      label: "Dosya adı",
      placeholder: "notlar.txt",
      confirmText: "Oluştur",
      onSubmit: (name) => {
        const s = useSim.getState();
        const path = joinPath(parentPath, name);
        const res = s.exec(`create ${path}`, s.kernel!.fs.createFile(path, s.ctx));
        announce(res, `Dosya oluşturuldu: ${path}`);
      },
    });
  },

  rename(path: string) {
    useUi.getState().askPrompt({
      title: "Yeniden adlandır",
      description:
        "Yalnızca dizin girdisindeki ad değişir; inode ve veri blokları yerinde kalır (O(1) işlem).",
      label: "Yeni ad",
      defaultValue: basename(path),
      confirmText: "Değiştir",
      onSubmit: (name) => {
        const s = useSim.getState();
        const target = joinPath(dirname(path), name);
        const res = s.exec(
          `rename ${path} → ${target}`,
          s.kernel!.fs.rename(path, target, s.ctx),
        );
        announce(res, `Yeniden adlandırıldı: ${name}`);
      },
    });
  },

  move(from: string, toDir: string) {
    const s = useSim.getState();
    const target = joinPath(toDir, basename(from));
    if (from === target) return;
    const res = s.exec(`mv ${from} → ${target}`, s.kernel!.fs.rename(from, toDir, s.ctx));
    announce(res, `Taşındı: ${basename(from)} → ${toDir}`);
  },

  copy(from: string, toDir: string) {
    const s = useSim.getState();
    const res = s.exec(`cp ${from} → ${toDir}`, s.kernel!.fs.copy(from, toDir, s.ctx));
    announce(res, `Kopyalandı: ${basename(from)}`);
  },

  remove(path: string, isDir: boolean) {
    useUi.getState().askConfirm({
      title: `${isDir ? "Klasörü" : "Dosyayı"} sil`,
      description:
        `${path} silinecek. ` +
        (isDir
          ? "Özyinelemeli silme: önce alt girdiler, sonra dizinin kendisi kaldırılır."
          : "Dizin girdisi kaldırılır, nlink azaltılır; nlink 0 olursa inode ve veri blokları serbest bırakılır."),
      confirmText: "Sil",
      destructive: true,
      onConfirm: () => {
        const s = useSim.getState();
        const res = isDir
          ? s.exec(`rm -r ${path}`, s.kernel!.fs.rmRecursive(path, s.ctx))
          : s.exec(`rm ${path}`, s.kernel!.fs.unlink(path, s.ctx));
        announce(res, `Silindi: ${path}`);
        if (useSim.getState().selectedPath === path) useSim.getState().select(null);
      },
    });
  },

  hardLink(path: string) {
    useUi.getState().askPrompt({
      title: "Hard link oluştur",
      description:
        "Yeni inode AÇILMAZ. Sadece ikinci bir dizin girdisi eklenir ve nlink artar. İki ad da aynı veriyi gösterir.",
      label: "Bağlantı yolu",
      defaultValue: `${path}.link`,
      confirmText: "Bağlantı kur",
      onSubmit: (linkPath) => {
        const s = useSim.getState();
        const res = s.exec(
          `ln ${linkPath} → ${path}`,
          s.kernel!.fs.link(path, linkPath, s.ctx),
        );
        announce(res, `Hard link kuruldu: ${linkPath}`);
      },
    });
  },

  symLink(path: string) {
    useUi.getState().askPrompt({
      title: "Sembolik bağ oluştur",
      description:
        "Yeni bir inode açılır ve içine hedef YOL metni yazılır. Hedef silinirse bağ kırılır (dangling).",
      label: "Bağlantı yolu",
      defaultValue: `${path}.sym`,
      confirmText: "Bağ oluştur",
      onSubmit: (linkPath) => {
        const s = useSim.getState();
        const res = s.exec(
          `ln -s ${linkPath} → ${path}`,
          s.kernel!.fs.symlink(path, linkPath, s.ctx),
        );
        announce(res, `Sembolik bağ oluşturuldu: ${linkPath}`);
      },
    });
  },

  chmod(path: string, mode: number) {
    const s = useSim.getState();
    const res = s.exec(`chmod ${mode.toString(8)} ${path}`, s.kernel!.fs.chmod(path, mode, s.ctx));
    announce(res, `İzinler güncellendi: ${path}`);
    return res;
  },

  chown(path: string, uid: number | null, gid: number | null) {
    const s = useSim.getState();
    const res = s.exec(`chown ${path}`, s.kernel!.fs.chown(path, uid, gid, s.ctx));
    announce(res, `Sahiplik güncellendi: ${path}`);
    return res;
  },
};

export { announce };
