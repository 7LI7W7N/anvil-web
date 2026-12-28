// App-wide toasts. Anyone calls `toast(...)`; one <ToastHost/> (src/shell/ToastHost.tsx, SwipeToast) renders them.
import { useSyncExternalStore } from "react";
import { haptic } from "./haptics";

export type Toast = {
  id: number;
  title: string;
  description?: string;
  tone?: "info" | "success" | "error";
  action?: { label: string; run: () => void };
  /** ms before it closes itself; 0 = stays until dismissed. Default 6000. */
  duration?: number;
};

let toasts: readonly Toast[] = [];
let nextId = 0;
const subs = new Set<() => void>();
const emit = () => subs.forEach(f => f());

/** Shows a toast and returns its id. Newest last; the host decides how many to show at once. */
export function toast(t: Omit<Toast, "id">): number {
  const id = ++nextId;
  if (t.tone === "error" || t.tone === "success") haptic(t.tone);
  toasts = [...toasts, { ...t, id }];
  emit();
  return id;
}

export function dismissToast(id: number): void {
  toasts = toasts.filter(t => t.id !== id);
  emit();
}

export function useToasts(): readonly Toast[] {
  return useSyncExternalStore(
    cb => (subs.add(cb), () => subs.delete(cb)),
    () => toasts,
  );
}
