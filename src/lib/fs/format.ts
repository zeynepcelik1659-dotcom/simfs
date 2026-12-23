/** SimFS — Görüntüleme yardımcıları (tamamen saf fonksiyonlar). */

export function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

export function humanTime(ts: number): string {
  const d = new Date(ts);
  return d.toLocaleString("tr-TR", {
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function clockTime(ts: number): string {
  return new Date(ts).toLocaleTimeString("tr-TR", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function microTime(us: number): string {
  if (us < 1000) return `${us.toFixed(0)} µs`;
  return `${(us / 1000).toFixed(2)} ms`;
}

/** Ham baytları klasik hex dökümü olarak biçimlendirir. */
export function hexDump(
  bytes: Uint8Array,
  baseOffset = 0,
  bytesPerLine = 16,
): { offset: string; hex: string; ascii: string }[] {
  const lines: { offset: string; hex: string; ascii: string }[] = [];
  for (let i = 0; i < bytes.length; i += bytesPerLine) {
    const chunk = bytes.subarray(i, i + bytesPerLine);
    const hex = Array.from(chunk)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join(" ")
      .padEnd(bytesPerLine * 3 - 1, " ");
    const ascii = Array.from(chunk)
      .map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : "."))
      .join("");
    lines.push({
      offset: (baseOffset + i).toString(16).padStart(6, "0"),
      hex,
      ascii,
    });
  }
  return lines;
}

/** Dosya adına göre basit bir dil etiketi (editör vurgusu için). */
export function langOf(name: string): string {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  const map: Record<string, string> = {
    js: "JavaScript",
    ts: "TypeScript",
    tsx: "TypeScript",
    json: "JSON",
    md: "Markdown",
    txt: "Düz metin",
    sh: "Shell",
    conf: "Yapılandırma",
    cfg: "Yapılandırma",
    log: "Günlük",
    c: "C",
    py: "Python",
    html: "HTML",
    css: "CSS",
  };
  return map[ext] ?? "Düz metin";
}
