"use client";

/**
 * SimFS — Merkezi durum (Zustand).
 *
 * Bu mağaza, React tarafı ile çekirdek arasındaki TEK köprüdür.
 * Kural: arayüz asla diski doğrudan değiştirmez; her değişiklik
 * `exec()` üzerinden bir çekirdek generator'ı çalıştırarak olur.
 */

import { create } from "zustand";
import {
  audit,
  buildUser,
  emptyUserDb,
  findUser,
  isLocked,
  LOCK_DURATION_MS,
  LOCK_THRESHOLD,
  lockRemainingSec,
  NewUserInput,
  UserDb,
  verifyPassword,
} from "@/lib/auth/accounts";
import { SimFileSystem, ROOT_INO, StatFs, TreeNode } from "@/lib/fs/filesystem";
import { Kernel, Stepper } from "@/lib/fs/kernel";
import { S_ISVTX } from "@/lib/fs/inode";
import { MkfsConfig } from "@/lib/fs/layout";
import {
  cloneImage,
  clearSession,
  exportImage,
  importImage,
  loadSession,
  persist,
  saveSession,
  Snapshot,
} from "@/lib/persist";
import {
  AllocPolicy,
  CrashPhase,
  DiskImage,
  Op,
  OpResult,
  ProcessContext,
  SimStep,
  UserAccount,
} from "@/lib/fs/types";

export type ExecMode = "instant" | "step";
export type MainTab = "explorer" | "editor" | "terminal" | "admin" | "compare";

export interface EditorDoc {
  path: string;
  ino: number;
  text: string;
  original: string;
  readOnly: boolean;
}

export interface Highlight {
  blocks: number[];
  inodes: number[];
  kind?: SimStep["kind"];
}

interface SimState {
  /* --- çekirdek --- */
  kernel: Kernel | null;
  db: UserDb;
  booted: boolean;
  bootMessage: string;

  /* --- oturum --- */
  user: UserAccount | null;
  ctx: ProcessContext;
  authError: string | null;
  authBusy: boolean;

  /* --- türetilmiş görünüm --- */
  version: number;
  tree: TreeNode | null;
  stat: StatFs | null;
  history: OpResult[];

  /* --- arayüz --- */
  tab: MainTab;
  selectedPath: string | null;
  expanded: Record<string, boolean>;
  editor: EditorDoc | null;
  highlight: Highlight;
  selectedBlock: number | null;
  selectedInode: number | null;

  /* --- adım adım oynatıcı --- */
  mode: ExecMode;
  stepper: Stepper | null;
  stepperLabel: string;
  steps: SimStep[];
  playing: boolean;
  speed: number;
  activeStep: number;

  /* --- anlık görüntüler --- */
  snapshots: Snapshot[];

  /* --- eylemler --- */
  boot: () => Promise<void>;
  register: (input: NewUserInput) => Promise<string | null>;
  login: (name: string, password: string, remember: boolean) => Promise<string | null>;
  loginGuest: () => Promise<string | null>;
  logout: () => void;
  switchUser: (name: string) => string | null;
  setSudo: (on: boolean) => void;

  exec: (label: string, gen: Op<unknown>) => OpResult | null;
  execNow: (label: string, gen: Op<unknown>) => OpResult;
  stepNext: () => void;
  stepAll: () => void;
  play: () => void;
  pause: () => void;
  setSpeed: (s: number) => void;
  cancelStepper: () => void;

  refresh: () => void;
  setTab: (t: MainTab) => void;
  select: (path: string | null) => void;
  toggleExpand: (path: string) => void;
  openEditor: (path: string) => void;
  closeEditor: () => void;
  setEditorText: (t: string) => void;
  saveEditor: () => void;
  setHighlight: (h: Highlight) => void;
  selectBlock: (b: number | null) => void;
  selectInode: (i: number | null) => void;

  setMode: (m: ExecMode) => void;
  setPolicy: (p: AllocPolicy) => void;
  setJournaling: (on: boolean) => void;
  setUmask: (m: number) => void;
  setCwd: (p: string) => void;
  armCrash: (phase: CrashPhase) => void;

  formatDisk: (cfg: Partial<MkfsConfig>) => Promise<void>;
  takeSnapshot: (name: string, note?: string) => Promise<void>;
  restoreSnapshot: (id: string) => Promise<void>;
  deleteSnapshot: (id: string) => Promise<void>;
  exportJson: () => string;
  importJson: (json: string) => void;

  updateUser: (uid: number, patch: Partial<UserAccount>) => void;
  deleteUser: (uid: number) => string | null;
}

const GUEST_CTX: ProcessContext = {
  uid: 65534,
  gid: 65534,
  groups: [65534],
  umask: 0o022,
  cwd: "/",
  elevated: false,
  quotaBlocks: 0,
};

const ROOT_CTX: ProcessContext = {
  uid: 0,
  gid: 0,
  groups: [0],
  umask: 0o022,
  cwd: "/",
  elevated: false,
  quotaBlocks: 0,
};

function ctxFor(u: UserAccount): ProcessContext {
  return {
    uid: u.uid,
    gid: u.gid,
    groups: [...new Set([u.gid, ...u.groups])],
    umask: u.umask,
    cwd: u.home,
    elevated: false,
    quotaBlocks: u.quotaBlocks,
  };
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let playTimer: ReturnType<typeof setTimeout> | null = null;

export const useSim = create<SimState>((set, get) => {
  const scheduleSave = () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      const s = get();
      if (s.kernel) void persist.saveDisk(s.kernel.fs.img);
      void persist.saveUsers(s.db);
    }, 400);
  };

  const derive = () => {
    const k = get().kernel;
    if (!k) return;
    let tree: TreeNode | null = null;
    try {
      tree = k.fs.tree("/");
    } catch {
      tree = null;
    }
    set({
      version: get().version + 1,
      tree,
      stat: k.fs.statfs(),
      history: [...k.history].reverse(),
    });
    scheduleSave();
  };

  return {
    kernel: null,
    db: emptyUserDb(),
    booted: false,
    bootMessage: "",

    user: null,
    ctx: { ...GUEST_CTX },
    authError: null,
    authBusy: false,

    version: 0,
    tree: null,
    stat: null,
    history: [],

    tab: "explorer",
    selectedPath: null,
    expanded: { "/": true, "/home": true },
    editor: null,
    highlight: { blocks: [], inodes: [] },
    selectedBlock: null,
    selectedInode: null,

    mode: "instant",
    stepper: null,
    stepperLabel: "",
    steps: [],
    playing: false,
    speed: 1,
    activeStep: -1,

    snapshots: [],

    /* ================================================================ */
    /* Açılış                                                           */
    /* ================================================================ */

    async boot() {
      const savedImage = await persist.loadDisk();
      const savedUsers = await persist.loadUsers();
      const snapshots = await persist.loadSnapshots();

      let kernel: Kernel;
      let bootMessage: string;

      if (savedImage) {
        const fs = new SimFileSystem(savedImage as DiskImage);
        kernel = new Kernel(fs);
        const res = kernel.run({ label: "mount", actor: "kernel" }, kernel.mount());
        const v = res.value as { message: string } | undefined;
        bootMessage = v?.message ?? "Disk bağlandı";
      } else {
        const boot = new Kernel(null as unknown as SimFileSystem);
        const stepper = new Stepper(
          { label: "mkfs", actor: "kernel" },
          SimFileSystem.mkfs(),
        );
        const res = stepper.runToEnd();
        const fs = res.value as SimFileSystem;
        kernel = new Kernel(fs);
        kernel.record(res);
        void boot;
        bootMessage = "Yeni disk biçimlendirildi";
      }

      const db = (savedUsers as UserDb) ?? emptyUserDb();
      set({ kernel, db, snapshots, booted: true, bootMessage });

      // İskelet dizinler (yalnızca yeni diskte)
      if (!savedImage) {
        seedFilesystem(kernel);
      }

      // Kayıtlı oturum
      const sess = loadSession();
      if (sess) {
        const u = findUser(db, sess.username);
        if (u && !u.disabled) {
          set({ user: u, ctx: ctxFor(u) });
        }
      }
      derive();
    },

    /* ================================================================ */
    /* Kimlik doğrulama                                                 */
    /* ================================================================ */

    async register(input) {
      set({ authBusy: true, authError: null });
      try {
        const { db, kernel } = get();
        if (!kernel) return "Sistem henüz hazır değil";
        if (findUser(db, input.name)) return "Bu kullanıcı adı zaten alınmış";
        if (db.users.some((u) => u.email === input.email))
          return "Bu e-posta ile kayıtlı bir hesap var";

        const makeRoot = db.users.length === 0;
        const { user, group } = await buildUser(db, input, makeRoot);

        const next: UserDb = {
          ...db,
          users: [...db.users, user],
          groups: makeRoot ? db.groups : [...db.groups, group],
          nextUid: makeRoot ? db.nextUid : db.nextUid + 1,
          nextGid: makeRoot ? db.nextGid : db.nextGid + 1,
        };
        // seçilen ek gruba üye yap
        const extra = next.groups.find((g) => g.name === input.groupName);
        if (extra && !extra.members.includes(user.uid)) extra.members.push(user.uid);

        // Ev dizinini GERÇEKTEN oluştur (adımları günlüğe düşer)
        const homeRes = kernel.run(
          { label: `mkdir ${user.home} (kayıt)`, actor: "root" },
          kernel.fs.mkdirp(user.home, { ...ROOT_CTX, umask: 0o077 }),
        );
        if (homeRes.ok) {
          kernel.run(
            { label: `chown ${user.name} ${user.home}`, actor: "root" },
            kernel.fs.chown(user.home, user.uid, user.gid, ROOT_CTX),
          );
          kernel.run(
            { label: `chmod 0700 ${user.home}`, actor: "root" },
            kernel.fs.chmod(user.home, 0o700, ROOT_CTX),
          );
        }

        audit(next, user.name, "register", `uid=${user.uid} gid=${user.gid} home=${user.home}`);
        set({ db: next });
        derive();
        return null;
      } catch (e) {
        return (e as Error).message;
      } finally {
        set({ authBusy: false });
      }
    },

    async login(name, password, remember) {
      set({ authBusy: true, authError: null });
      try {
        const { db } = get();
        const u = findUser(db, name);
        if (!u) {
          audit(db, name, "login", "bilinmeyen kullanıcı", false);
          return "Kullanıcı adı veya parola hatalı";
        }
        if (u.disabled) return "Bu hesap devre dışı bırakılmış";
        if (isLocked(u)) {
          return `Hesap kilitli — ${lockRemainingSec(u)} saniye sonra tekrar deneyin`;
        }

        const ok = await verifyPassword(u, password);
        if (!ok) {
          u.failedAttempts++;
          if (u.failedAttempts >= LOCK_THRESHOLD) {
            u.lockedUntil = Date.now() + LOCK_DURATION_MS;
            u.failedAttempts = 0;
            audit(db, name, "login", "çok fazla hatalı deneme → kilit", false);
            set({ db: { ...db } });
            return `Çok fazla hatalı deneme. Hesap ${LOCK_DURATION_MS / 1000} saniye kilitlendi.`;
          }
          audit(db, name, "login", `hatalı parola (${u.failedAttempts}/${LOCK_THRESHOLD})`, false);
          set({ db: { ...db } });
          return `Kullanıcı adı veya parola hatalı (${LOCK_THRESHOLD - u.failedAttempts} deneme kaldı)`;
        }

        u.failedAttempts = 0;
        u.lockedUntil = null;
        u.lastLogin = Date.now();
        audit(db, name, "login", "başarılı");
        saveSession({
          username: u.name,
          expiresAt: Date.now() + (remember ? 30 * 24 : 8) * 3600_000,
          remember,
        });
        set({ db: { ...db }, user: u, ctx: ctxFor(u), authError: null });
        derive();
        return null;
      } finally {
        set({ authBusy: false });
      }
    },

    async loginGuest() {
      const { kernel } = get();
      if (!kernel) return "Sistem hazır değil";
      const guest: UserAccount = {
        uid: 65534,
        name: "misafir",
        email: "-",
        passwordHash: "",
        salt: "",
        iterations: 0,
        gid: 65534,
        groups: [65534],
        home: "/",
        shell: "/bin/simsh",
        umask: 0o022,
        quotaBlocks: 16,
        createdAt: Date.now(),
        lastLogin: Date.now(),
        failedAttempts: 0,
        lockedUntil: null,
        disabled: false,
      };
      set({ user: guest, ctx: { ...GUEST_CTX } });
      derive();
      return null;
    },

    logout() {
      clearSession();
      get().kernel?.unmount();
      set({
        user: null,
        ctx: { ...GUEST_CTX },
        editor: null,
        tab: "explorer",
        stepper: null,
        steps: [],
      });
      scheduleSave();
    },

    switchUser(name) {
      const { db, ctx } = get();
      if (ctx.uid !== 0 && !ctx.elevated) {
        return "Yalnızca root başka bir kullanıcıya parolasız geçebilir (üst bardan 'Kullanıcı değiştir' kullanın)";
      }
      const u = findUser(db, name);
      if (!u) return `Kullanıcı bulunamadı: ${name}`;
      audit(db, "root", "su", `→ ${name}`);
      set({ user: u, ctx: ctxFor(u), db: { ...db } });
      derive();
      return null;
    },

    setSudo(on) {
      const { ctx, user, db } = get();
      if (on && user) audit(db, user.name, "sudo", "geçici root yetkisi kullanıldı");
      set({ ctx: { ...ctx, elevated: on } });
    },

    /* ================================================================ */
    /* Çekirdek çalıştırma                                              */
    /* ================================================================ */

    exec(label, gen) {
      const { kernel, mode, user, stepper } = get();
      if (!kernel) return null;
      const actor = user?.name ?? "misafir";

      if (mode === "step") {
        if (stepper && !stepper.finished) {
          return null; // devam eden bir işlem var
        }
        const st = kernel.stepper({ label, actor }, gen);
        set({
          stepper: st,
          stepperLabel: label,
          steps: [],
          activeStep: -1,
          playing: false,
          highlight: { blocks: [], inodes: [] },
        });
        return null;
      }

      const res = kernel.run({ label, actor }, gen);
      set({
        steps: res.steps,
        stepperLabel: label,
        activeStep: res.steps.length - 1,
        highlight: {
          blocks: res.steps.flatMap((s) => s.blocks ?? []),
          inodes: res.steps.flatMap((s) => s.inodes ?? []),
        },
      });
      derive();
      return res;
    },

    execNow(label, gen) {
      const { kernel, user } = get();
      const k = kernel!;
      const res = k.run({ label, actor: user?.name ?? "sistem" }, gen);
      derive();
      return res;
    },

    stepNext() {
      const { stepper, kernel } = get();
      if (!stepper || stepper.finished) return;
      const step = stepper.next();
      if (step) {
        set({
          steps: [...stepper.steps],
          activeStep: stepper.steps.length - 1,
          highlight: {
            blocks: step.blocks ?? [],
            inodes: step.inodes ?? [],
            kind: step.kind,
          },
        });
      }
      if (stepper.finished) {
        if (stepper.result) kernel?.record(stepper.result);
        set({ playing: false });
      }
      derive();
    },

    stepAll() {
      const { stepper, kernel } = get();
      if (!stepper) return;
      const res = stepper.runToEnd();
      kernel?.record(res);
      set({
        steps: [...stepper.steps],
        activeStep: stepper.steps.length - 1,
        playing: false,
        highlight: {
          blocks: res.steps.flatMap((s) => s.blocks ?? []),
          inodes: res.steps.flatMap((s) => s.inodes ?? []),
        },
      });
      derive();
    },

    play() {
      set({ playing: true });
      const tick = () => {
        const s = get();
        if (!s.playing || !s.stepper || s.stepper.finished) {
          set({ playing: false });
          return;
        }
        s.stepNext();
        playTimer = setTimeout(tick, 700 / get().speed);
      };
      if (playTimer) clearTimeout(playTimer);
      playTimer = setTimeout(tick, 200);
    },

    pause() {
      if (playTimer) clearTimeout(playTimer);
      set({ playing: false });
    },

    setSpeed(s) {
      set({ speed: s });
    },

    cancelStepper() {
      const { stepper, kernel } = get();
      if (stepper && !stepper.finished) {
        const res = stepper.runToEnd();
        kernel?.record(res);
      }
      if (playTimer) clearTimeout(playTimer);
      set({ stepper: null, playing: false });
      derive();
    },

    refresh: derive,

    /* ================================================================ */
    /* Arayüz eylemleri                                                 */
    /* ================================================================ */

    setTab(t) {
      set({ tab: t });
    },

    select(path) {
      set({ selectedPath: path });
      const { kernel } = get();
      if (!kernel || !path) return;
      try {
        const parts = path.split("/").filter(Boolean);
        let ino = ROOT_INO;
        for (const p of parts) {
          const dir = kernel.fs.inodeAt(ino);
          const hit = kernel.fs.readDirEntries(dir).find((e) => e.name === p);
          if (!hit) return;
          ino = hit.ino;
        }
        const inode = kernel.fs.inodeAt(ino);
        set({
          selectedInode: ino,
          highlight: {
            blocks: [...kernel.fs.fileBlocks(inode), ...kernel.fs.indirectBlocks(inode)],
            inodes: [ino],
          },
        });
      } catch {
        /* yoksay */
      }
    },

    toggleExpand(path) {
      const e = { ...get().expanded };
      e[path] = !e[path];
      set({ expanded: e });
    },

    openEditor(path) {
      const { kernel, ctx } = get();
      if (!kernel) return;
      const res = get().execNow(`cat ${path}`, kernel.fs.readFile(path, ctx));
      if (!res.ok) {
        set({
          editor: {
            path,
            ino: -1,
            text: "",
            original: "",
            readOnly: true,
          },
          tab: "editor",
        });
        return;
      }
      const statRes = get().execNow(`stat ${path}`, kernel.fs.stat(path, ctx));
      const ino = (statRes.value as { ino: number } | undefined)?.ino ?? -1;
      const inode = ino > 0 ? kernel.fs.inodeAt(ino) : null;
      const canWrite =
        inode !== null &&
        (ctx.uid === 0 ||
          ctx.elevated ||
          (inode.uid === ctx.uid && (inode.mode & 0o200) !== 0) ||
          (ctx.groups.includes(inode.gid) && (inode.mode & 0o020) !== 0) ||
          (inode.mode & 0o002) !== 0);

      const text = String(res.value ?? "");
      set({
        editor: { path, ino, text, original: text, readOnly: !canWrite },
        tab: "editor",
        selectedInode: ino,
      });
    },

    closeEditor() {
      set({ editor: null, tab: "explorer" });
    },

    setEditorText(t) {
      const e = get().editor;
      if (!e) return;
      set({ editor: { ...e, text: t } });
    },

    saveEditor() {
      const { editor, kernel, ctx } = get();
      if (!editor || !kernel || editor.readOnly) return;
      const res = get().exec(
        `write ${editor.path}`,
        kernel.fs.writeFile(editor.path, editor.text, ctx),
      );
      if (res === null || res.ok) {
        set({ editor: { ...editor, original: editor.text } });
      }
    },

    setHighlight(h) {
      set({ highlight: h });
    },

    selectBlock(b) {
      set({ selectedBlock: b });
    },

    selectInode(i) {
      set({ selectedInode: i });
      const { kernel } = get();
      if (!kernel || i === null) return;
      const inode = kernel.fs.tryInode(i);
      if (inode) {
        set({
          highlight: {
            blocks: [...kernel.fs.fileBlocks(inode), ...kernel.fs.indirectBlocks(inode)],
            inodes: [i],
          },
        });
      }
    },

    /* ================================================================ */
    /* Ayarlar                                                          */
    /* ================================================================ */

    setMode(m) {
      set({ mode: m });
    },

    setPolicy(p) {
      const { kernel } = get();
      if (!kernel) return;
      kernel.fs.img.super.policy = p;
      derive();
    },

    setJournaling(on) {
      const { kernel } = get();
      if (!kernel) return;
      kernel.fs.img.super.journaling = on;
      derive();
    },

    setUmask(m) {
      const { ctx, user, db } = get();
      set({ ctx: { ...ctx, umask: m } });
      if (user) {
        user.umask = m;
        set({ db: { ...db } });
      }
      scheduleSave();
    },

    setCwd(p) {
      set({ ctx: { ...get().ctx, cwd: p } });
    },

    armCrash(phase) {
      get().kernel?.fs.armCrash(phase);
      derive();
    },

    /* ================================================================ */
    /* Disk yönetimi                                                    */
    /* ================================================================ */

    async formatDisk(cfg) {
      const stepper = new Stepper(
        { label: "mkfs", actor: "root" },
        SimFileSystem.mkfs(cfg),
      );
      const res = stepper.runToEnd();
      const fs = res.value as SimFileSystem;
      const kernel = new Kernel(fs);
      kernel.record(res);
      seedFilesystem(kernel);
      // kayıtlı kullanıcıların ev dizinlerini yeniden oluştur
      const { db } = get();
      for (const u of db.users) {
        kernel.run(
          { label: `mkdir ${u.home}`, actor: "root" },
          fs.mkdirp(u.home, { ...ROOT_CTX, umask: 0o077 }),
        );
        kernel.run(
          { label: `chown ${u.name}`, actor: "root" },
          fs.chown(u.home, u.uid, u.gid, ROOT_CTX),
        );
      }
      set({ kernel, steps: res.steps, stepperLabel: "mkfs", activeStep: res.steps.length - 1 });
      derive();
    },

    async takeSnapshot(name, note) {
      const { kernel, snapshots } = get();
      if (!kernel) return;
      const snap: Snapshot = {
        id: crypto.randomUUID(),
        name,
        note,
        at: Date.now(),
        image: cloneImage(kernel.fs.img),
      };
      const list = [snap, ...snapshots].slice(0, 12);
      set({ snapshots: list });
      await persist.saveSnapshots(list);
    },

    async restoreSnapshot(id) {
      const { snapshots } = get();
      const snap = snapshots.find((s) => s.id === id);
      if (!snap) return;
      const fs = new SimFileSystem(cloneImage(snap.image));
      const kernel = new Kernel(fs);
      kernel.run({ label: "mount (snapshot)", actor: "kernel" }, kernel.mount());
      set({ kernel, editor: null });
      derive();
    },

    async deleteSnapshot(id) {
      const list = get().snapshots.filter((s) => s.id !== id);
      set({ snapshots: list });
      await persist.saveSnapshots(list);
    },

    exportJson() {
      const { kernel } = get();
      return kernel ? exportImage(kernel.fs.img) : "{}";
    },

    importJson(json) {
      const img = importImage(json);
      const fs = new SimFileSystem(img);
      const kernel = new Kernel(fs);
      kernel.run({ label: "mount (içe aktarma)", actor: "kernel" }, kernel.mount());
      set({ kernel, editor: null });
      derive();
    },

    /* ================================================================ */
    /* Kullanıcı yönetimi (root paneli)                                 */
    /* ================================================================ */

    updateUser(uid, patch) {
      const { db, user, ctx } = get();
      if (ctx.uid !== 0 && !ctx.elevated) return;
      const next = {
        ...db,
        users: db.users.map((u) => (u.uid === uid ? { ...u, ...patch } : u)),
      };
      audit(next, user?.name ?? "root", "usermod", `uid=${uid} ${JSON.stringify(patch)}`);
      set({ db: next });
      if (user?.uid === uid) {
        const updated = next.users.find((u) => u.uid === uid)!;
        set({ user: updated, ctx: { ...ctxFor(updated), cwd: ctx.cwd, elevated: ctx.elevated } });
      }
      scheduleSave();
    },

    deleteUser(uid) {
      const { db, ctx, user } = get();
      if (ctx.uid !== 0 && !ctx.elevated) return "Yalnızca root kullanıcı silebilir";
      if (uid === 0) return "root hesabı silinemez";
      if (user?.uid === uid) return "Oturum açmış kullanıcı silinemez";
      const target = db.users.find((u) => u.uid === uid);
      if (!target) return "Kullanıcı bulunamadı";
      const next = {
        ...db,
        users: db.users.filter((u) => u.uid !== uid),
        groups: db.groups.map((g) => ({ ...g, members: g.members.filter((m) => m !== uid) })),
      };
      audit(next, user?.name ?? "root", "userdel", `${target.name} (uid=${uid}) silindi; ev dizini korundu`);
      set({ db: next });
      scheduleSave();
      return null;
    },
  };
});

/* ================================================================== */
/* İlk açılışta örnek dizin yapısı                                    */
/* ================================================================== */

function seedFilesystem(kernel: Kernel) {
  const fs = kernel.fs;
  const root: ProcessContext = { ...ROOT_CTX };
  const mk = (p: string) =>
    kernel.run({ label: `mkdir ${p}`, actor: "sistem" }, fs.mkdirp(p, root));
  const wr = (p: string, text: string) => {
    kernel.run({ label: `create ${p}`, actor: "sistem" }, fs.createFile(p, root));
    kernel.run({ label: `write ${p}`, actor: "sistem" }, fs.writeFile(p, text, root));
  };

  for (const d of ["/home", "/etc", "/tmp", "/var/log", "/bin", "/root"]) mk(d);

  wr(
    "/etc/hosts",
    "127.0.0.1   localhost\n127.0.1.1   simfs\n::1         localhost ip6-localhost\n",
  );
  wr(
    "/etc/fstab",
    "# <aygıt>    <bağlama noktası>  <tür>   <seçenekler>       <dump> <geçiş>\n" +
      "/dev/sim0    /                  simfs   defaults,journal    0      1\n",
  );
  wr(
    "/etc/passwd",
    "root:x:0:0:root:/root:/bin/simsh\nnobody:x:65534:65534:misafir:/:/bin/false\n",
  );
  wr(
    "/var/log/system.log",
    "[boot] SimFS çekirdeği başlatıldı\n[mount] / bağlandı (journal etkin)\n",
  );
  wr(
    "/root/BENIOKU.md",
    "# SimFS\n\nBu dosya gerçekten disk bloklarında duruyor.\n\n" +
      "Sağ paneldeki blok haritasında bu dosyanın bloklarını görebilir,\n" +
      "üzerine tıklayarak ham baytlarını hex olarak inceleyebilirsiniz.\n\n" +
      "## Deneyin\n\n- Bu metni değiştirip Ctrl+S ile kaydedin: eski bloklar serbest bırakılıp\n" +
      "  yenileri tahsis edilecek.\n- Metni çok uzatın (12 bloğu aşın): TEK DOLAYLI blok devreye girecek.\n",
  );

  // /tmp herkese açık ama sticky — başkasının dosyasını silemezsiniz
  kernel.run(
    { label: "chmod 1777 /tmp", actor: "sistem" },
    fs.chmod("/tmp", 0o1777 | S_ISVTX, root),
  );
  kernel.run({ label: "chmod 0700 /root", actor: "sistem" }, fs.chmod("/root", 0o700, root));
  kernel.run({ label: "chmod 0755 /home", actor: "sistem" }, fs.chmod("/home", 0o755, root));
}
