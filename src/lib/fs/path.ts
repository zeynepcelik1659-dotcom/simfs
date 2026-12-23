/** SimFS — Yol (path) dizgi yardımcıları. */

import { FsError } from "./errors";
import { NAME_MAX } from "./types";

export function isAbsolute(p: string): boolean {
  return p.startsWith("/");
}

/** `.` ve `..` bileşenlerini sadeleştirir, mutlak yola çevirir. */
export function normalizePath(p: string, cwd = "/"): string {
  const raw = isAbsolute(p) ? p : `${cwd === "/" ? "" : cwd}/${p}`;
  const parts = raw.split("/");
  const out: string[] = [];
  for (const part of parts) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      out.pop();
      continue;
    }
    out.push(part);
  }
  return "/" + out.join("/");
}

export function splitPath(p: string): string[] {
  return normalizePath(p)
    .split("/")
    .filter((s) => s.length > 0);
}

export function dirname(p: string): string {
  const parts = splitPath(p);
  if (parts.length <= 1) return "/";
  return "/" + parts.slice(0, -1).join("/");
}

export function basename(p: string): string {
  const parts = splitPath(p);
  return parts.length === 0 ? "/" : parts[parts.length - 1];
}

export function joinPath(dir: string, name: string): string {
  return normalizePath(dir === "/" ? `/${name}` : `${dir}/${name}`);
}

export function validateName(name: string): void {
  if (name.length === 0) throw new FsError("EINVAL", "Boş dosya adı");
  if (name === "." || name === "..")
    throw new FsError("EINVAL", "`.` ve `..` adları kullanılamaz");
  if (name.includes("/"))
    throw new FsError("EINVAL", "Dosya adı `/` içeremez");
  if (new TextEncoder().encode(name).length > NAME_MAX)
    throw new FsError(
      "ENAMETOOLONG",
      `Ad ${NAME_MAX} baytı aşıyor (girilen: ${name.length} karakter)`,
    );
}
