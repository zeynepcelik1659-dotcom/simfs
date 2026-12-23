/**
 * SimFS — Kalıcılık katmanı (IndexedDB).
 *
 * Disk imajı, kullanıcı veritabanı ve anlık görüntüler tarayıcıda saklanır.
 * Böylece sayfa yenilendiğinde dosya sistemi kaldığı yerden devam eder —
 * gerçek bir diskte olduğu gibi.
 */

import { openDB, type IDBPDatabase } from "idb";
import type { DiskImage } from "@/lib/fs/types";
import type { UserDb } from "@/lib/auth/accounts";

const DB_NAME = "simfs";
const DB_VERSION = 1;
const STORE = "state";

export interface Snapshot {
  id: string;
  name: string;
  at: number;
  image: DiskImage;
  note?: string;
}

export interface SessionRecord {
  username: string;
  expiresAt: number;
  remember: boolean;
}

let dbp: Promise<IDBPDatabase> | null = null;

function db(): Promise<IDBPDatabase> {
  if (!dbp) {
    dbp = openDB(DB_NAME, DB_VERSION, {
      upgrade(d) {
        if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE);
      },
    });
  }
  return dbp;
}

async function put<T>(key: string, value: T): Promise<void> {
  const d = await db();
  await d.put(STORE, value, key);
}

async function get<T>(key: string): Promise<T | undefined> {
  const d = await db();
  return (await d.get(STORE, key)) as T | undefined;
}

export const persist = {
  async saveDisk(image: DiskImage) {
    await put("disk", image);
  },
  async loadDisk(): Promise<DiskImage | undefined> {
    return get<DiskImage>("disk");
  },
  async saveUsers(users: UserDb) {
    await put("users", users);
  },
  async loadUsers(): Promise<UserDb | undefined> {
    return get<UserDb>("users");
  },
  async saveSnapshots(list: Snapshot[]) {
    await put("snapshots", list);
  },
  async loadSnapshots(): Promise<Snapshot[]> {
    return (await get<Snapshot[]>("snapshots")) ?? [];
  },
  async clearAll() {
    const d = await db();
    await d.clear(STORE);
  },
};

/* ------------------------------------------------------------------ */
/* Oturum (sessionStorage / localStorage)                              */
/* ------------------------------------------------------------------ */

const SESSION_KEY = "simfs.session";

export function saveSession(rec: SessionRecord): void {
  const store = rec.remember ? localStorage : sessionStorage;
  store.setItem(SESSION_KEY, JSON.stringify(rec));
  (rec.remember ? sessionStorage : localStorage).removeItem(SESSION_KEY);
}

export function loadSession(): SessionRecord | null {
  for (const store of [sessionStorage, localStorage]) {
    const raw = store.getItem(SESSION_KEY);
    if (!raw) continue;
    try {
      const rec = JSON.parse(raw) as SessionRecord;
      if (rec.expiresAt > Date.now()) return rec;
      store.removeItem(SESSION_KEY);
    } catch {
      store.removeItem(SESSION_KEY);
    }
  }
  return null;
}

export function clearSession(): void {
  sessionStorage.removeItem(SESSION_KEY);
  localStorage.removeItem(SESSION_KEY);
}

/* ------------------------------------------------------------------ */
/* Dışa / içe aktarma (JSON)                                           */
/* ------------------------------------------------------------------ */

interface SerializedImage {
  super: DiskImage["super"];
  blocks: string[];
  inodes: DiskImage["inodes"];
  inodeBitmap: string;
  blockBitmap: string;
  blockOwner: number[];
  journal: DiskImage["journal"];
}

function b64(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function unb64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function exportImage(image: DiskImage): string {
  const s: SerializedImage = {
    super: image.super,
    blocks: image.blocks.map(b64),
    inodes: image.inodes,
    inodeBitmap: b64(image.inodeBitmap),
    blockBitmap: b64(image.blockBitmap),
    blockOwner: Array.from(image.blockOwner),
    journal: image.journal,
  };
  return JSON.stringify(s);
}

export function importImage(json: string): DiskImage {
  const s = JSON.parse(json) as SerializedImage;
  return {
    super: s.super,
    blocks: s.blocks.map(unb64),
    inodes: s.inodes,
    inodeBitmap: unb64(s.inodeBitmap),
    blockBitmap: unb64(s.blockBitmap),
    blockOwner: Int32Array.from(s.blockOwner),
    journal: s.journal,
  };
}

/** Derin kopya — snapshot almak için (yapılandırılmış klonlama). */
export function cloneImage(image: DiskImage): DiskImage {
  return {
    super: JSON.parse(JSON.stringify(image.super)),
    blocks: image.blocks.map((b) => new Uint8Array(b)),
    inodes: image.inodes.map((i) => (i ? { ...i, direct: [...i.direct] } : null)),
    inodeBitmap: new Uint8Array(image.inodeBitmap),
    blockBitmap: new Uint8Array(image.blockBitmap),
    blockOwner: new Int32Array(image.blockOwner),
    journal: JSON.parse(JSON.stringify(image.journal)),
  };
}
