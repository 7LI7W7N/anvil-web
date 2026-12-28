// Narrowing helpers for JSON from omp frames, session files and API bodies. Shared by server/ and src/.

export type Rec = Record<string, unknown>;

/** A plain JSON object (not an array, not null). */
export const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);

export const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

export const num = (v: unknown): number | undefined => (typeof v === "number" ? v : undefined);

/** Message of a caught value, for toasts and inline errors. */
export const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Request body as a JSON object; anything else (bad JSON, null, array) is {}. Never throws. */
export const readJson = async (req: Request): Promise<Rec> => {
  const b: unknown = await req.json().catch(() => undefined);
  return isRec(b) ? b : {};
};
