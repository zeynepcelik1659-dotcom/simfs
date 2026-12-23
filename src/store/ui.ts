"use client";

/** SimFS — Arayüz diyalogları için küçük yardımcı mağaza. */

import { create } from "zustand";

interface PromptConfig {
  title: string;
  description?: string;
  label?: string;
  defaultValue?: string;
  placeholder?: string;
  confirmText?: string;
  onSubmit: (value: string) => void;
}

interface ConfirmConfig {
  title: string;
  description?: string;
  confirmText?: string;
  destructive?: boolean;
  onConfirm: () => void;
}

interface UiState {
  prompt: PromptConfig | null;
  confirm: ConfirmConfig | null;
  permissionsPath: string | null;
  propertiesPath: string | null;
  settingsOpen: boolean;
  snapshotsOpen: boolean;
  tourOpen: boolean;
  helpOpen: boolean;

  askPrompt: (cfg: PromptConfig) => void;
  closePrompt: () => void;
  askConfirm: (cfg: ConfirmConfig) => void;
  closeConfirm: () => void;
  openPermissions: (path: string | null) => void;
  openProperties: (path: string | null) => void;
  setSettingsOpen: (v: boolean) => void;
  setSnapshotsOpen: (v: boolean) => void;
  setTourOpen: (v: boolean) => void;
  setHelpOpen: (v: boolean) => void;
}

export const useUi = create<UiState>((set) => ({
  prompt: null,
  confirm: null,
  permissionsPath: null,
  propertiesPath: null,
  settingsOpen: false,
  snapshotsOpen: false,
  tourOpen: false,
  helpOpen: false,

  askPrompt: (cfg) => set({ prompt: cfg }),
  closePrompt: () => set({ prompt: null }),
  askConfirm: (cfg) => set({ confirm: cfg }),
  closeConfirm: () => set({ confirm: null }),
  openPermissions: (path) => set({ permissionsPath: path }),
  openProperties: (path) => set({ propertiesPath: path }),
  setSettingsOpen: (v) => set({ settingsOpen: v }),
  setSnapshotsOpen: (v) => set({ snapshotsOpen: v }),
  setTourOpen: (v) => set({ tourOpen: v }),
  setHelpOpen: (v) => set({ helpOpen: v }),
}));
