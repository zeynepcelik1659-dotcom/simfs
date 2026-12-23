"use client";

import { useEffect, useMemo, useRef } from "react";
import { FileWarning, Lock, Save, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { humanSize, langOf } from "@/lib/fs/format";
import { modeToRwx } from "@/lib/fs/inode";
import { DIRECT_POINTERS } from "@/lib/fs/types";
import { useSim } from "@/store/sim";
import { cn } from "@/lib/utils";

export function TextEditor() {
  const editor = useSim((s) => s.editor);
  const setText = useSim((s) => s.setEditorText);
  const save = useSim((s) => s.saveEditor);
  const close = useSim((s) => s.closeEditor);
  const kernel = useSim((s) => s.kernel);
  const version = useSim((s) => s.version);
  const taRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        save();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [save]);

  const inode = useMemo(() => {
    void version;
    if (!editor || editor.ino < 0 || !kernel) return null;
    return kernel.fs.tryInode(editor.ino);
  }, [editor, kernel, version]);

  if (!editor) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 text-muted-foreground">
        <FileWarning className="size-8 opacity-40" />
        <p className="text-sm">Düzenlemek için soldaki ağaçtan bir dosyaya tıklayın.</p>
      </div>
    );
  }

  const bytes = new TextEncoder().encode(editor.text).length;
  const bs = kernel?.fs.bs ?? 512;
  const policy = inode?.policy ?? "indexed";
  const payload = policy === "linked" ? bs - 4 : bs;
  const needed = Math.ceil(bytes / payload);
  const current = inode ? kernel!.fs.fileBlocks(inode).length : 0;
  const dirty = editor.text !== editor.original;
  const usesIndirect = policy === "indexed" && needed > DIRECT_POINTERS;
  const waste = needed * payload - bytes;

  const lines = editor.text.split("\n");

  return (
    <div className="flex h-full flex-col">
      {/* Başlık çubuğu */}
      <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
        <span className="mono truncate text-sm font-medium">{editor.path}</span>
        {dirty && (
          <Badge variant="secondary" className="text-[10px]">
            kaydedilmedi
          </Badge>
        )}
        {editor.readOnly && (
          <Badge variant="destructive" className="text-[10px]">
            <Lock className="size-3" /> salt okunur
          </Badge>
        )}
        <Badge variant="secondary" className="mono text-[10px]">
          {langOf(editor.path)}
        </Badge>
        {inode && (
          <Badge variant="secondary" className="mono text-[10px]">
            ino {inode.ino} · {modeToRwx(inode.mode, inode.type)}
          </Badge>
        )}

        <div className="ml-auto flex items-center gap-1">
          <Button size="xs" variant="outline" onClick={close}>
            <X /> Kapat
          </Button>
          <Button size="xs" onClick={save} disabled={editor.readOnly || !dirty}>
            <Save /> Kaydet (Ctrl+S)
          </Button>
        </div>
      </div>

      {editor.readOnly && (
        <div className="px-3 pt-3">
          <Alert variant="destructive">
            <Lock />
            <AlertTitle>Yazma izniniz yok</AlertTitle>
            <AlertDescription>
              Bu dosyanın izin bitleri size yazma (w) hakkı vermiyor. İzinleri
              değiştirmek için dosyanın sahibi veya root olmalısınız —
              sağ tık → &quot;İzinler (chmod)&quot;.
            </AlertDescription>
          </Alert>
        </div>
      )}

      {/* Metin alanı */}
      <div className="relative min-h-0 flex-1">
        <div className="flex h-full">
          <div
            aria-hidden
            className="thin-scroll mono w-12 shrink-0 overflow-hidden border-r bg-muted/30 py-3 text-right text-xs leading-6 text-muted-foreground select-none"
          >
            {lines.map((_, i) => (
              <div key={i} className="px-2">
                {i + 1}
              </div>
            ))}
          </div>
          <textarea
            ref={taRef}
            value={editor.text}
            readOnly={editor.readOnly}
            spellCheck={false}
            onChange={(e) => setText(e.target.value)}
            className="mono thin-scroll h-full flex-1 resize-none bg-transparent p-3 text-sm leading-6 outline-none"
            placeholder="Bu dosya boş. Yazmaya başlayın; kaydettiğinizde blok tahsisi canlı olarak sağ panelde görünecek."
          />
        </div>
      </div>

      {/* Blok tahmini */}
      <div className="grid gap-2 border-t bg-muted/20 px-3 py-2 text-xs sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="İçerik" value={`${bytes} B (${humanSize(bytes)})`} />
        <Stat
          label="Gerekecek blok"
          value={`${needed} × ${payload} B`}
          hint={current !== needed ? `şu an ${current}` : "değişiklik yok"}
          warn={needed !== current}
        />
        <Stat
          label="İç parçalanma"
          value={`${waste} B boşa`}
          hint="son blokta kullanılmayan alan"
        />
        <Stat
          label="Dolaylı blok"
          value={usesIndirect ? "GEREKLİ" : "gerekmiyor"}
          hint={`12 doğrudan işaretçi = ${DIRECT_POINTERS * payload} B'a kadar`}
          warn={usesIndirect}
        />
      </div>
    </div>
  );
}

function Stat({
  label,
  value,
  hint,
  warn,
}: {
  label: string;
  value: string;
  hint?: string;
  warn?: boolean;
}) {
  return (
    <div className="flex flex-col">
      <span className="text-[10px] tracking-wide text-muted-foreground uppercase">
        {label}
      </span>
      <span className={cn("mono", warn && "font-semibold text-amber-500")}>{value}</span>
      {hint && <span className="text-[10px] text-muted-foreground">{hint}</span>}
    </div>
  );
}
