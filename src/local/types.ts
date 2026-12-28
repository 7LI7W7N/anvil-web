// Shared by server/local.ts and src/local/*.

/** One row of the `$models` table in ~/llama.cpp/start-local.ps1. `exists`: the GGUF is in ~/models. */
export type LocalModel = { key: string; alias: string; file: string; note: string; exists: boolean };

export type LocalState = {
  /** Launcher found; when false, nothing else is meaningful. */
  available: boolean;
  models: LocalModel[];
  /** loading = process up, weights still loading (llama-server answers /health 503). */
  server: "stopped" | "loading" | "ready";
  /** Alias the running server reports (`llama.cpp/<alias>` in omp). */
  running: string | null;
  vram: { usedMb: number; totalMb: number } | null;
  /** Last launcher/server output lines. */
  log: string[];
};
