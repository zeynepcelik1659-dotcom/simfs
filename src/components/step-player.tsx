"use client";

import { FastForward, Pause, Play, SkipForward, Square, Zap } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { microTime } from "@/lib/fs/format";
import { useSim } from "@/store/sim";

const SPEEDS = [0.5, 1, 2, 4];

export function StepPlayer() {
  const mode = useSim((s) => s.mode);
  const setMode = useSim((s) => s.setMode);
  const stepper = useSim((s) => s.stepper);
  const steps = useSim((s) => s.steps);
  const label = useSim((s) => s.stepperLabel);
  const playing = useSim((s) => s.playing);
  const speed = useSim((s) => s.speed);
  const setSpeed = useSim((s) => s.setSpeed);
  const stepNext = useSim((s) => s.stepNext);
  const stepAll = useSim((s) => s.stepAll);
  const play = useSim((s) => s.play);
  const pause = useSim((s) => s.pause);
  const cancel = useSim((s) => s.cancelStepper);

  const active = stepper !== null && !stepper.finished;
  const last = steps[steps.length - 1];
  const totalUs = steps.reduce((a, s) => a + s.us, 0);

  return (
    <div className="flex flex-wrap items-center gap-2 border-t bg-muted/30 px-3 py-1.5 text-xs">
      {/* Mod anahtarı */}
      <div className="flex overflow-hidden rounded-md border">
        <button
          onClick={() => setMode("instant")}
          className={cn(
            "px-2 py-1 transition-colors",
            mode === "instant" ? "bg-primary text-primary-foreground" : "hover:bg-muted",
          )}
        >
          <Zap className="mr-1 inline size-3" />
          Anında
        </button>
        <button
          onClick={() => setMode("step")}
          className={cn(
            "px-2 py-1 transition-colors",
            mode === "step" ? "bg-primary text-primary-foreground" : "hover:bg-muted",
          )}
        >
          <SkipForward className="mr-1 inline size-3" />
          Adım adım
        </button>
      </div>

      {mode === "step" && (
        <>
          <div className="flex items-center gap-1">
            <Button
              size="icon-xs"
              variant="outline"
              disabled={!active}
              onClick={playing ? pause : play}
              title={playing ? "Duraklat" : "Otomatik oynat"}
            >
              {playing ? <Pause /> : <Play />}
            </Button>
            <Button
              size="icon-xs"
              variant="outline"
              disabled={!active}
              onClick={stepNext}
              title="Tek adım ilerlet"
            >
              <SkipForward />
            </Button>
            <Button
              size="icon-xs"
              variant="outline"
              disabled={!active}
              onClick={stepAll}
              title="Sonuna kadar çalıştır"
            >
              <FastForward />
            </Button>
            <Button
              size="icon-xs"
              variant="outline"
              disabled={!stepper}
              onClick={cancel}
              title="İşlemi bitir ve temizle"
            >
              <Square />
            </Button>
          </div>

          <div className="flex items-center gap-1">
            <span className="text-muted-foreground">hız</span>
            {SPEEDS.map((s) => (
              <button
                key={s}
                onClick={() => setSpeed(s)}
                className={cn(
                  "mono rounded px-1.5 py-0.5",
                  speed === s ? "bg-primary text-primary-foreground" : "hover:bg-muted",
                )}
              >
                {s}×
              </button>
            ))}
          </div>
        </>
      )}

      <div className="mx-1 h-4 w-px bg-border" />

      <div className="flex min-w-0 flex-1 items-center gap-2">
        {label ? (
          <>
            <Badge variant="secondary" className="mono shrink-0 text-[10px]">
              {label}
            </Badge>
            <span className="mono shrink-0 text-muted-foreground">
              adım {steps.length}
              {active ? " (devam ediyor)" : ""} · {microTime(totalUs)}
            </span>
            {last && (
              <span className="truncate text-muted-foreground" title={last.title}>
                {last.title}
              </span>
            )}
          </>
        ) : (
          <span className="text-muted-foreground">
            {mode === "step"
              ? "Adım adım mod açık: bir işlem başlatın, sonra ⏭ ile çekirdeği tek tek ilerletin."
              : "Anında mod: işlemler tek seferde uygulanır, tüm adımlar günlüğe yazılır."}
          </span>
        )}
      </div>
    </div>
  );
}
