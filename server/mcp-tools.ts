// Shared shapes for Anvil's MCP endpoint (server/mcp.ts) and its tool groups.

/** In-process call into Anvil's own REST routes (`api()` in index.ts). Resolves parsed JSON; throws Error(body text) on non-2xx. */
export type Call = (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown) => Promise<unknown>;

/** One MCP tool. `readOnly` becomes the MCP `readOnlyHint` annotation. `run` returns JSON-serialisable data; throw to report an error. */
export type Tool = {
  name: string;
  description: string;
  inputSchema: { type: "object"; properties: Record<string, unknown>; required?: string[]; additionalProperties?: boolean };
  readOnly?: boolean;
  run: (args: Record<string, unknown>) => Promise<unknown>;
};
