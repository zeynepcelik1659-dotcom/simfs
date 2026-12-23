"use client";

import type { TreeNode } from "@/lib/fs/filesystem";
import { dirname } from "@/lib/fs/path";
import { useSim } from "@/store/sim";

export function findNode(root: TreeNode | null, path: string): TreeNode | null {
  if (!root) return null;
  if (root.path === path) return root;
  for (const c of root.children ?? []) {
    const hit = findNode(c, path);
    if (hit) return hit;
  }
  return null;
}

/** Seçili öğe bir dizinse kendisi, dosyaysa üst dizini. */
export function selectedDirPath(): string {
  const s = useSim.getState();
  if (!s.selectedPath) return "/";
  const node = findNode(s.tree, s.selectedPath);
  if (!node) return "/";
  return node.type === "dir" ? node.path : dirname(node.path);
}

export function flatten(root: TreeNode | null): TreeNode[] {
  if (!root) return [];
  return [root, ...(root.children ?? []).flatMap(flatten)];
}
