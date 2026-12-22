import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListResourceTemplatesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { PlaytestService } from "../runner/service.js";
import { TOOL_VERSION } from "../report/exporter.js";
import { TOOL_DEFINITIONS, callTool } from "./tools.js";
import { RESOURCE_TEMPLATES, listResources, readResource } from "./resources.js";

function logStderr(message: string): void {
  process.stderr.write(`[gameplay-qa mcp] ${message}\n`);
}

export interface McpServerOptions {
  dataDir?: string;
}

/**
 * Narrow stdio MCP server. stdout is reserved exclusively for JSON-RPC;
 * every application log goes to stderr. The worker lifecycle is independent
 * of this process.
 */
export async function startMcpServer(options: McpServerOptions = {}): Promise<void> {
  const service = new PlaytestService({ dataDir: options.dataDir });
  const server = new Server(
    { name: "gameplay-qa", version: TOOL_VERSION },
    { capabilities: { tools: {}, resources: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOL_DEFINITIONS }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    const result = await callTool(service, name, args ?? {});
    return result as unknown as Awaited<ReturnType<Parameters<typeof server.setRequestHandler>[1]>>;
  });

  server.setRequestHandler(ListResourceTemplatesRequestSchema, async () => ({
    resourceTemplates: RESOURCE_TEMPLATES,
  }));

  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: listResources(service),
  }));

  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    return readResource(service, request.params.uri) as unknown as Awaited<
      ReturnType<Parameters<typeof server.setRequestHandler>[1]>
    >;
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);
  logStderr("stdio server ready");

  const shutdown = async (): Promise<void> => {
    try {
      await server.close();
    } catch {
      /* ignore */
    }
    service.close();
  };
  const onSignal = (): void => {
    void shutdown().finally(() => process.exit(0));
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  if (process.platform === "win32") process.once("SIGBREAK", onSignal);
  transport.onclose = () => {
    void shutdown();
  };
}
