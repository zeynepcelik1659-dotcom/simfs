"use client";

import { useState } from "react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useUi } from "@/store/ui";

export function PromptDialog() {
  const prompt = useUi((s) => s.prompt);
  const close = useUi((s) => s.closePrompt);

  return (
    <Dialog open={prompt !== null} onOpenChange={(o) => !o && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{prompt?.title ?? ""}</DialogTitle>
          {prompt?.description && (
            <DialogDescription>{prompt.description}</DialogDescription>
          )}
        </DialogHeader>

        {prompt && (
          <PromptForm
            key={prompt.title + (prompt.defaultValue ?? "")}
            label={prompt.label ?? "Değer"}
            placeholder={prompt.placeholder}
            defaultValue={prompt.defaultValue ?? ""}
            confirmText={prompt.confirmText ?? "Tamam"}
            onSubmit={(v) => {
              prompt.onSubmit(v);
              close();
            }}
            onCancel={close}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function PromptForm({
  label,
  placeholder,
  defaultValue,
  confirmText,
  onSubmit,
  onCancel,
}: {
  label: string;
  placeholder?: string;
  defaultValue: string;
  confirmText: string;
  onSubmit: (v: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(defaultValue);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const v = value.trim();
        if (v) onSubmit(v);
      }}
      className="grid gap-2"
    >
      <Label htmlFor="prompt-value">{label}</Label>
      <Input
        id="prompt-value"
        autoFocus
        value={value}
        placeholder={placeholder}
        onChange={(e) => setValue(e.target.value)}
        className="mono"
      />
      <DialogFooter className="mt-2">
        <Button type="button" variant="outline" onClick={onCancel}>
          Vazgeç
        </Button>
        <Button type="submit" disabled={!value.trim()}>
          {confirmText}
        </Button>
      </DialogFooter>
    </form>
  );
}
