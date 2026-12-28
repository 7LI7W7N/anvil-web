// MCP page: what GET /api/mcp returns (server/mcp.ts keeps it in memory).

export type McpTool = { name: string; description: string; readOnly: boolean };

/** One handled JSON-RPC message from an MCP client. `args` is a short preview (values trimmed), never the full prompt text. */
export type McpCall = { at: number; method: string; tool?: string; args?: string; ok: boolean; ms: number; error?: string; client?: string };

export type McpStatus = {
  /** Endpoint omp is configured with. */
  url: string;
  /** `~/.omp/agent/mcp.json` has an `anvil` server pointing at `url`. */
  registered: boolean;
  /** Client name and time of the last `initialize`, if any since the server started. */
  lastClient: { name: string; at: number } | null;
  tools: McpTool[];
  /** Newest first, at most 200, since the server started. */
  calls: McpCall[];
  /** Ready-to-paste mcp.json; only filled for requests on the loopback listener (it contains the token). */
  config: string | null;
};
