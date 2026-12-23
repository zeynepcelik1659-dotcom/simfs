"use client";

import { useEffect } from "react";
import { HardDrive, Loader2 } from "lucide-react";

import { AuthScreen } from "@/components/auth/auth-screen";
import { Dashboard } from "@/components/dashboard";
import { useSim } from "@/store/sim";

export default function Home() {
  const booted = useSim((s) => s.booted);
  const user = useSim((s) => s.user);
  const boot = useSim((s) => s.boot);

  useEffect(() => {
    if (!useSim.getState().booted) void boot();
  }, [boot]);

  if (!booted) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-4 grid-bg">
        <div className="flex size-14 items-center justify-center rounded-2xl bg-primary text-primary-foreground">
          <HardDrive className="size-7" />
        </div>
        <div className="text-center">
          <h1 className="text-lg font-semibold">SimFS</h1>
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" />
            Disk imajı okunuyor ve bağlanıyor…
          </p>
        </div>
      </div>
    );
  }

  if (!user) return <AuthScreen />;
  return <Dashboard />;
}
