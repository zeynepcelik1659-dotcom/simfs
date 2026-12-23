/**
 * SimFS — Kullanıcı hesapları, gruplar ve parola güvenliği.
 *
 * Parolalar ASLA düz metin saklanmaz. Web Crypto API ile
 * PBKDF2-SHA256 (100.000 tur) + 16 baytlık rastgele tuz kullanılır.
 * Bu, tarayıcıda çalışan bir simülatörde bile doğru alışkanlığı gösterir.
 */

import { Group, UserAccount } from "@/lib/fs/types";

export const PBKDF2_ITERATIONS = 100_000;
export const LOCK_THRESHOLD = 5;
export const LOCK_DURATION_MS = 60_000;

export interface AuditEntry {
  at: number;
  actor: string;
  action: string;
  detail: string;
  ok: boolean;
}

export interface UserDb {
  users: UserAccount[];
  groups: Group[];
  nextUid: number;
  nextGid: number;
  audit: AuditEntry[];
}

export function emptyUserDb(): UserDb {
  return {
    users: [],
    groups: [
      { gid: 0, name: "root", members: [0] },
      { gid: 100, name: "users", members: [] },
      { gid: 101, name: "developers", members: [] },
      { gid: 102, name: "students", members: [] },
    ],
    nextUid: 1000,
    nextGid: 1000,
    audit: [],
  };
}

/* ------------------------------------------------------------------ */
/* Parola                                                              */
/* ------------------------------------------------------------------ */

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

export function randomSalt(len = 16): string {
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  return toBase64(bytes.buffer);
}

function fromBase64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function derivePassword(
  password: string,
  saltB64: string,
  iterations = PBKDF2_ITERATIONS,
): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: fromBase64(saltB64) as unknown as BufferSource,
      iterations,
      hash: "SHA-256",
    },
    key,
    256,
  );
  return toBase64(bits);
}

/** Sabit zamanlı karşılaştırma — zamanlama saldırılarına karşı. */
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function verifyPassword(
  user: UserAccount,
  password: string,
): Promise<boolean> {
  const hash = await derivePassword(password, user.salt, user.iterations);
  return timingSafeEqual(hash, user.passwordHash);
}

/* ------------------------------------------------------------------ */
/* Doğrulama kuralları                                                 */
/* ------------------------------------------------------------------ */

/** Gerçek UNIX kullanıcı adı kuralı. */
export const USERNAME_RE = /^[a-z_][a-z0-9_-]{2,15}$/;

export function validateUsername(name: string): string | null {
  if (!name) return "Kullanıcı adı boş olamaz";
  if (!USERNAME_RE.test(name)) {
    return "3–16 karakter; küçük harfle veya _ ile başlamalı; yalnızca a-z 0-9 _ - içerebilir";
  }
  return null;
}

export function validateEmail(email: string): string | null {
  if (!email) return "E-posta boş olamaz";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return "Geçerli bir e-posta girin";
  return null;
}

export interface PasswordStrength {
  score: 0 | 1 | 2 | 3 | 4;
  label: string;
  hints: string[];
}

export function passwordStrength(pw: string): PasswordStrength {
  const hints: string[] = [];
  let score = 0;
  if (pw.length >= 8) score++;
  else hints.push("en az 8 karakter");
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score++;
  else hints.push("büyük ve küçük harf");
  if (/[0-9]/.test(pw)) score++;
  else hints.push("en az bir rakam");
  if (/[^A-Za-z0-9]/.test(pw)) score++;
  else hints.push("en az bir özel karakter");
  if (pw.length >= 14) score = Math.min(4, score + 1);

  const labels = ["Çok zayıf", "Zayıf", "Orta", "Güçlü", "Çok güçlü"];
  return { score: score as 0 | 1 | 2 | 3 | 4, label: labels[score], hints };
}

/* ------------------------------------------------------------------ */
/* Hesap işlemleri                                                     */
/* ------------------------------------------------------------------ */

export interface NewUserInput {
  name: string;
  email: string;
  password: string;
  groupName: string;
}

export async function buildUser(
  db: UserDb,
  input: NewUserInput,
  makeRoot: boolean,
): Promise<{ user: UserAccount; group: Group }> {
  const salt = randomSalt();
  const passwordHash = await derivePassword(input.password, salt);

  const uid = makeRoot ? 0 : db.nextUid;
  // Her kullanıcı için kendi adında birincil grup (Debian/Ubuntu geleneği)
  const gid = makeRoot ? 0 : db.nextGid;
  const group: Group = makeRoot
    ? db.groups.find((g) => g.gid === 0)!
    : { gid, name: input.name, members: [uid] };

  const user: UserAccount = {
    uid,
    name: input.name,
    email: input.email,
    passwordHash,
    salt,
    iterations: PBKDF2_ITERATIONS,
    gid,
    groups: makeRoot
      ? [0]
      : [gid, db.groups.find((g) => g.name === input.groupName)?.gid ?? 100],
    home: makeRoot ? "/root" : `/home/${input.name}`,
    shell: "/bin/simsh",
    umask: 0o022,
    quotaBlocks: makeRoot ? 0 : 512,
    createdAt: Date.now(),
    lastLogin: null,
    failedAttempts: 0,
    lockedUntil: null,
    disabled: false,
  };

  return { user, group };
}

export function findUser(db: UserDb, name: string): UserAccount | undefined {
  return db.users.find((u) => u.name === name);
}

export function findUserByUid(db: UserDb, uid: number): UserAccount | undefined {
  return db.users.find((u) => u.uid === uid);
}

export function groupName(db: UserDb, gid: number): string {
  return db.groups.find((g) => g.gid === gid)?.name ?? String(gid);
}

export function userName(db: UserDb, uid: number): string {
  return db.users.find((u) => u.uid === uid)?.name ?? String(uid);
}

export function isLocked(u: UserAccount): boolean {
  return u.lockedUntil !== null && u.lockedUntil > Date.now();
}

export function lockRemainingSec(u: UserAccount): number {
  if (!u.lockedUntil) return 0;
  return Math.max(0, Math.ceil((u.lockedUntil - Date.now()) / 1000));
}

export function audit(
  db: UserDb,
  actor: string,
  action: string,
  detail: string,
  ok = true,
): void {
  db.audit.push({ at: Date.now(), actor, action, detail, ok });
  if (db.audit.length > 300) db.audit.splice(0, db.audit.length - 300);
}
